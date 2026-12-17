//! Enumeration never opens a camera or microphone. Keep Windows endpoint paths native.
use serde::Serialize;
use sha2::{Digest, Sha256};
use windows::{
    Devices::Enumeration::{DeviceClass, DeviceInformation},
    Graphics::Capture::GraphicsCaptureSession,
};

#[derive(Serialize)]
pub(crate) struct Input {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    /// The Windows device path. It identifies this computer, so it never leaves the app's native side.
    #[serde(skip)]
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Inventory {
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

fn endpoints(class: DeviceClass) -> windows::core::Result<Vec<(String, String)>> {
    let list = DeviceInformation::FindAllAsyncDeviceClass(class)?.get()?;
    let mut rows = Vec::new();
    for i in 0..list.Size()? {
        let device = list.GetAt(i)?;
        if device.IsEnabled()? {
            rows.push((device.Id()?.to_string(), device.Name()?.to_string()));
        }
    }
    Ok(rows)
}

pub(super) fn scan() -> windows::core::Result<Inventory> {
    super::feed::apartment();
    let mut inputs = describe(endpoints(DeviceClass::VideoCapture)?, "camera");
    inputs.extend(describe(
        endpoints(DeviceClass::AudioCapture)?,
        "microphone",
    ));
    Ok(Inventory {
        inputs,
        screen_supported: GraphicsCaptureSession::IsSupported().unwrap_or(false),
    })
}

#[tauri::command]
pub(crate) async fn recording_inputs() -> Result<Inventory, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name("recording-inputs".into())
        .spawn(move || {
            let _ = sender.send(
                scan().map_err(|e| format!("Could not list recording devices ({:?})", e.code())),
            );
        })
        .map_err(|e| e.to_string())?;
    receiver
        .await
        .map_err(|_| "Device scan interrupted".to_string())?
}

#[test]
#[ignore = "requires Windows device services, only enumerates endpoints"]
fn windows_inventory() {
    let inventory = scan().unwrap();
    for kind in ["camera", "microphone"] {
        eprintln!(
            "{kind} count: {}",
            inventory.inputs.iter().filter(|d| d.kind == kind).count()
        );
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
