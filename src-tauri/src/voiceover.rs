//! A voiceover recorded by the app itself, for web views that cannot do it: on Linux the web view
//! refuses the microphone without asking, and on a Mac it depends on the system's version. It is
//! the same capture as a recording. Windows keeps using its web view.
use crate::recording::ear::{Ear, Heard};
use std::{sync::Mutex, time::Duration};
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Manager,
};

/// Ten minutes, which the page also stops at, and a little for the countdown before it.
const LONGEST: Duration = Duration::from_secs(610);
const RATE: u32 = 48_000;

#[derive(Default)]
pub struct Voiceover(Mutex<Option<Ear>>);

impl Voiceover {
    fn held(&self) -> std::sync::MutexGuard<'_, Option<Ear>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Opens the microphone with this name, or the usual one, and says how loud it is.
#[tauri::command]
pub fn voiceover_open(app: AppHandle, microphone: Option<String>, events: Channel<Heard>) -> Result<(), String> {
    let ear = Ear::open_for(LONGEST, microphone, move |event| {
        let _ = events.send(event);
    })?;
    *app.state::<Voiceover>().held() = Some(ear);
    Ok(())
}

/// The countdown is over. What was heard during it is not part of the take.
#[tauri::command]
pub fn voiceover_start(app: AppHandle) {
    if let Some(ear) = &*app.state::<Voiceover>().held() {
        ear.restart();
    }
}

/// Ends the take and hands it over as a WAV. Empty when nothing was heard.
#[tauri::command]
pub async fn voiceover_finish(app: AppHandle) -> Result<Response, String> {
    let ear = app.state::<Voiceover>().held().take();
    crate::video::background(move || {
        let take = ear.map(Ear::finish).unwrap_or_default();
        Ok(Response::new(if take.is_empty() { Vec::new() } else { wav(&take) }))
    })
    .await
}

/// Lets go of the microphone and of what it heard.
#[tauri::command]
pub fn voiceover_cancel(app: AppHandle) {
    app.state::<Voiceover>().held().take();
}

/// One channel, 16 bits.
fn wav(take: &[f32]) -> Vec<u8> {
    let size = take.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + size as usize);
    out.extend(b"RIFF");
    out.extend((36 + size).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(RATE.to_le_bytes());
    out.extend((RATE * 2).to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(size.to_le_bytes());
    out.extend(take.iter().flat_map(|sample| ((sample.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()));
    out
}

#[test]
fn a_take_becomes_a_file_the_editor_keeps() {
    let tone: Vec<f32> = (0..RATE).map(|at| (at as f32 * 0.05).sin() * 0.5).collect();
    let dir = tempfile::tempdir().unwrap();
    let kept = crate::edit_assets::write_voice(dir.path().into(), &wav(&tone)).unwrap();
    let bytes = std::fs::read(kept).unwrap();
    let samples = (bytes.len() - 44) / 2;
    assert!((47_000..=49_000).contains(&samples), "{samples} samples of one second");
    assert!(bytes[44..].chunks_exact(2).any(|s| i16::from_le_bytes([s[0], s[1]]) > 15_000));
}
