//! The one place that knows which computer this is.
//!
//! Above this directory the recorder is the same everywhere: the engine, the mixer, the
//! compositor, the echo canceller, the writer and the take on disk never learn which system
//! they are running on. Below it is one short list, answered once per system, and a stub
//! that refuses politely so a computer we have not reached yet still builds, still starts,
//! and still says what it cannot do instead of pretending the feature is missing.
//!
//! **No `cfg` above this directory.** CI greps for one and fails the build, because the
//! value of this seam is entirely in nobody reaching around it.
//!
//! ## What a backend owes
//!
//! | Module | Owes |
//! | --- | --- |
//! | `clock` | `now()`, one monotonic timeline in 100 ns units, on the same base the devices stamp their frames with |
//! | `devices` | the cameras, microphones and outputs this computer has, as keys and labels |
//! | `camera` | `open()` a webcam into a `VideoFeed` |
//! | `screen` | `pick()`, `displays()` and `open()` a window or display into a `VideoFeed`; for Windows mode, `shareable()` windows, a `window()` by key, and `follow()` the focused window |
//! | `audio` | `listen()` to a microphone, or to what an output played, into an `AudioFeed` |
//! | `monitor` | play a mix to headphones while recording |
//! | `machine` | processor time, bytes held, bytes fitted |
//! | `pipes` | a private channel to the encoder that no other user can open |
//! | `disk` | free space, a single-writer lock, and claiming a name without overwriting |
//! | `shortcuts` | start and stop from the keyboard while another window has focus |
//! | `decode` | H.264 from a phone into frames |
//!
//! A backend that cannot do one of these returns a `Failure` saying so in words a person can
//! act on. It never panics and it never silently does nothing: an unexplained dead control is
//! worse than an honest refusal.

#[cfg(windows)]
#[path = "windows/mod.rs"]
mod backend;

#[cfg(not(windows))]
#[path = "unix/mod.rs"]
mod backend;

pub(super) mod cutout;

pub(super) use backend::{audio, camera, clock, decode, devices, disk, machine, monitor, pipes, ready, screen, shortcuts};

/// A picture of our own window as a JPEG. It is drawn by the window itself, so no system asks for permission.
#[cfg(windows)]
pub(super) fn own_window(window: &tauri::WebviewWindow) -> Result<Vec<u8>, String> {
    let handle = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    backend::screen::own_window(handle).ok_or_else(|| "The window could not be drawn. It may be minimized.".into())
}

#[cfg(not(windows))]
pub(super) fn own_window(window: &tauri::WebviewWindow) -> Result<Vec<u8>, String> {
    let (send, picture) = std::sync::mpsc::channel();
    window
        .with_webview(move |view| backend::own_window(view, move |jpeg| drop(send.send(jpeg))))
        .map_err(|error| error.to_string())?;
    picture
        .recv_timeout(std::time::Duration::from_secs(10))
        .ok()
        .flatten()
        .ok_or_else(|| "The window could not be drawn. It may be minimized.".into())
}

/// One window or display this computer will let us capture.
///
/// Opaque on purpose. What is inside is the system's business: a `GraphicsCaptureItem` on
/// Windows, an `SCWindow` or `SCDisplay` on a Mac, a portal session on Linux. The engine
/// carries it, compares it and hands it back, and never looks in.
pub(super) use backend::screen::Target as ScreenTarget;

/// A device as the system names it. `key` identifies it to this computer and never leaves
/// the native side, because on some systems it also identifies the computer. `label` is what
/// the person calls it.
pub(super) struct Found {
    pub key: String,
    pub label: String,
}

/// A window the person could share in Windows mode. `key` names it to this computer for as
/// long as it stays open; `picture` is a small JPEG of what it shows now, and `icon` the app's
/// own icon as a PNG, for a window that is minimized or will not draw itself.
pub(super) struct WindowFound {
    pub key: String,
    pub title: String,
    pub app: String,
    pub minimized: bool,
    pub picture: Option<Vec<u8>>,
    pub icon: Option<Vec<u8>>,
}

/// Watches which window has the keyboard until dropped.
pub(super) struct Following(Option<Box<dyn FnOnce() + Send>>);

impl Following {
    pub fn new(stop: impl FnOnce() + Send + 'static) -> Self {
        Self(Some(Box::new(stop)))
    }
}

impl Drop for Following {
    fn drop(&mut self) {
        if let Some(stop) = self.0.take() {
            stop();
        }
    }
}

/// What a key pressed while another window has focus means here.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Shortcut {
    Stop,
    Mark,
}

/// Somewhere a take can be listened to while it records.
pub(super) struct SpeakerFound {
    pub key: String,
    pub label: String,
    /// Wireless outputs are far enough behind that monitoring through them needs saying.
    pub wireless: bool,
    pub default: bool,
}

pub(in crate::recording) mod ffmpeg;

mod listening;
#[cfg(not(target_os = "macos"))]
mod modes;

pub(super) fn description() -> &'static str {
    #[cfg(windows)]
    {
        "Media Foundation / WASAPI / Windows Graphics Capture"
    }
    #[cfg(target_os = "macos")]
    {
        "AVFoundation / Core Audio / ScreenCaptureKit"
    }
    #[cfg(target_os = "linux")]
    {
        match std::env::var("XDG_SESSION_TYPE").as_deref() {
            Ok("wayland") => "GStreamer / Wayland",
            Ok("x11") => "GStreamer / X11",
            _ => "GStreamer / unknown session",
        }
    }
}
