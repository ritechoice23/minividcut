//! Enumeration never opens a camera or microphone. Keep Windows endpoint paths native.
use super::platform::{devices as native, SpeakerFound};
use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Serialize)]
pub(crate) struct Input {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    /// The Windows device path. It identifies this computer, so it never leaves the app's native side.
    #[serde(skip)]
    pub path: String,
}

/// Somewhere to listen while recording.
#[derive(Serialize)]
pub(crate) struct Speaker {
    id: String,
    name: String,
    wireless: bool,
    default: bool,
    #[serde(skip)]
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Inventory {
    outputs: Vec<Speaker>,
    pub inputs: Vec<Input>,
    screen_supported: bool,
}

fn describe(mut endpoints: Vec<(String, String)>, kind: &'static str) -> Vec<Input> {
    endpoints.sort_by(|a, b| a.0.cmp(&b.0));
    endpoints.dedup_by(|a, b| a.0 == b.0);
    endpoints
        .iter()
        .enumerate()
        .map(|(i, (key, label))| {
            let duplicate = endpoints.iter().filter(|(_, n)| n == label).count() > 1;
            let name = if duplicate {
                let number = endpoints[..=i].iter().filter(|(_, n)| n == label).count();
                format!("{label} {number}")
            } else {
                label.clone()
            };
            Input {
                id: format!("{:x}", Sha256::digest(format!("{kind}:{key}"))),
                name,
                kind,
                path: key.clone(),
            }
        })
        .collect()
}

fn outputs() -> Result<Vec<Speaker>, String> {
    let found = native::speakers().map_err(|e| e.to_string())?;
    let named = describe(
        found.iter().map(|speaker| (speaker.key.clone(), speaker.label.clone())).collect(),
        "speaker",
    );
    Ok(named
        .into_iter()
        .map(|Input { id, name, path, .. }| {
            let is = |fact: fn(&SpeakerFound) -> bool| found.iter().any(|speaker| speaker.key == path && fact(speaker));
            Speaker {
                id,
                name,
                wireless: is(|speaker| speaker.wireless),
                default: is(|speaker| speaker.default),
                path,
            }
        })
        .collect())
}

/// Turns the name the window knows an output by into the device.
pub(super) fn output(id: &str) -> Result<String, String> {
    let found = outputs().map_err(|_| "Could not list outputs.")?;
    found
        .into_iter()
        .find(|speaker| speaker.id == id)
        .map(|speaker| speaker.path)
        .ok_or("That output is no longer connected.".into())
}

pub(super) fn scan() -> Result<Inventory, String> {
    super::platform::ready();
    let mut inputs = describe(
        native::cameras()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|d| (d.key, d.label))
            .collect(),
        "camera",
    );
    inputs.extend(describe(
        native::microphones()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|d| (d.key, d.label))
            .collect(),
        "microphone",
    ));
    Ok(Inventory {
        // Recording works without anything to listen on.
        outputs: outputs().unwrap_or_default(),
        inputs,
        screen_supported: native::screen_supported(),
    })
}

#[tauri::command]
pub(crate) async fn recording_inputs() -> Result<Inventory, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name("recording-inputs".into())
        .spawn(move || {
            let _ = sender.send(scan().map_err(|e| format!("Could not list recording devices ({:?})", e)));
        })
        .map_err(|e| e.to_string())?;
    receiver.await.map_err(|_| "Device scan interrupted".to_string())?
}

#[test]
#[ignore = "requires Windows device services, only enumerates endpoints"]
fn windows_inventory() {
    let inventory = scan().unwrap();
    for kind in ["camera", "microphone"] {
        eprintln!("{kind} count: {}", inventory.inputs.iter().filter(|d| d.kind == kind).count());
    }
    eprintln!("Screen capture supported: {}", inventory.screen_supported);
}

#[test]
fn duplicates_are_numbered_by_device_identity() {
    let devices = describe(
        vec![
            ("b".into(), "USB".into()),
            ("a".into(), "USB".into()),
            ("a".into(), "USB".into()),
            ("c".into(), "Built-in".into()),
        ],
        "camera",
    );
    assert_eq!(devices.len(), 3);
    assert_eq!(
        devices.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(),
        ["USB 1", "USB 2", "Built-in"]
    );
    assert_ne!(devices[0].id, devices[1].id);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Capabilities {
    pub camera: bool,
    pub microphone: bool,
    pub screen: bool,
    pub system_audio: bool,
    pub monitoring: bool,
    pub phone: bool,
    pub global_keys: bool,
    pub screen_controls: bool,
    /// Windows mode: several ticked windows as their own pictures, following focus.
    pub chosen_windows: bool,
    pub privacy_settings: bool,
}

#[tauri::command]
pub(crate) fn recording_capabilities() -> Capabilities {
    native::capabilities()
}
