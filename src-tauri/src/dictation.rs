//! A request said out loud instead of typed. The sound stays in memory, the words are found on
//! this computer by the model that writes captions, and a take is only let go once it is words:
//! whatever goes wrong before that, the person can try again without saying it twice.
use crate::{
    captions::{self, CaptionEngine},
    recording::ear::{for_speech, Ear, Heard},
    video::background,
};
use serde::Serialize;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tauri::{ipc::Channel, AppHandle, Manager};
use transcribe_cpp::CancelToken;

type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct Dictation {
    ear: Mutex<Option<Ear>>,
    take: Mutex<Option<Arc<Vec<f32>>>>,
    writing: Mutex<Option<CancelToken>>,
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Writing {
    /// Captions are being made with the same model. This goes next.
    Waiting,
    Loading,
    Listening,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Written {
    words: String,
    /// No sound at all, which is a microphone problem and not an unclear voice.
    silent: bool,
}

/// Opens the microphone and, meanwhile, gets the speech model ready.
#[tauri::command]
pub fn dictation_start(app: AppHandle, microphone: Option<String>, events: Channel<Heard>) -> Result<()> {
    let state = app.state::<Dictation>();
    state.cancel();
    let ear = Ear::open(microphone, move |event| {
        let _ = events.send(event);
    })?;
    *lock(&state.ear) = Some(ear);
    let model = captions::model_path(&app)?;
    let handle = app.clone();
    std::thread::spawn(move || captions::warm(&handle.state::<CaptionEngine>(), &model));
    Ok(())
}

/// Ends the take and writes it down. Called again after a failure, it uses the same take.
#[tauri::command]
pub async fn dictation_finish(app: AppHandle, progress: Channel<Writing>) -> Result<Written> {
    let model = captions::model_path(&app)?;
    background(move || {
        let cancel = CancelToken::new();
        app.state::<Dictation>().write(&cancel, |sound| {
            captions::spoken_words(&app.state::<CaptionEngine>(), &model, sound, &cancel, &|stage| {
                let _ = progress.send(stage);
            })
        })
    })
    .await
}

/// Lets go of the microphone and of whatever was said.
#[tauri::command]
pub fn dictation_cancel(app: AppHandle) {
    app.state::<Dictation>().cancel();
}

impl Dictation {
    fn cancel(&self) {
        if let Some(cancel) = lock(&self.writing).take() {
            cancel.cancel();
        }
        *lock(&self.ear) = None;
        *lock(&self.take) = None;
    }

    fn write(&self, cancel: &CancelToken, words: impl FnOnce(&[f32]) -> Result<String>) -> Result<Written> {
        *lock(&self.writing) = Some(cancel.clone());
        // Taken out first, so canceling never waits for the microphone to close.
        let ear = lock(&self.ear).take();
        if let Some(ear) = ear {
            *lock(&self.take) = Some(Arc::new(ear.finish()));
        }
        let take = lock(&self.take).clone().ok_or("There is nothing to write down. Press the microphone and speak.")?;
        let Some(sound) = for_speech(&take) else {
            *lock(&self.take) = None;
            return Ok(Written { words: String::new(), silent: true });
        };
        let words = words(&sound)?;
        *lock(&self.take) = None;
        Ok(Written { words: words.trim().into(), silent: false })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_take_is_kept_until_it_is_words() {
        let state = Dictation::default();
        let cancel = CancelToken::new();
        assert!(state.write(&cancel, |_| Ok("x".into())).unwrap_err().contains("nothing to write down"));
        let voice: Vec<f32> = (0..48_000).map(|at| (at as f32 * 0.05).sin() * 0.2).collect();
        *lock(&state.take) = Some(Arc::new(voice));
        assert_eq!(state.write(&cancel, |_| Err("The model failed.".into())), Err("The model failed.".into()));
        assert_eq!(state.write(&cancel, |sound| Ok(format!(" {} ", sound.len()))), Ok(Written { words: "16000".into(), silent: false }));
        assert!(lock(&state.take).is_none(), "let go once it is words");
    }

    #[test]
    fn silence_is_told_apart_from_unclear_words_and_canceling_forgets_it() {
        let state = Dictation::default();
        *lock(&state.take) = Some(Arc::new(vec![0.0; 48_000]));
        assert_eq!(state.write(&CancelToken::new(), |_| unreachable!()), Ok(Written { words: String::new(), silent: true }));
        *lock(&state.take) = Some(Arc::new(vec![0.5; 48_000]));
        let running = CancelToken::new();
        *lock(&state.writing) = Some(running.clone());
        state.cancel();
        assert!(running.is_cancelled() && lock(&state.take).is_none());
    }
}
