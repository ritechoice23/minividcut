//! Stopping and marking a take from the keyboard on Mac and Linux while another app has focus.
//!
//! Control-Shift-F9 stops and Control-Shift-F10 marks, the same keys as on Windows. The Mac
//! only lets the main thread register them, so the registering is handed to it and the keys
//! that arrive are read back through the library's channel.
//!
//! On Linux this is for an X11 desktop. Wayland lets no app listen for keys meant for another, and a
//! key registered through its X11 layer would only work while an older app has focus. There the
//! desktop itself is asked, through `portal_keys`.
use crate::recording::platform::Shortcut;
use global_hotkey::{
    hotkey::{Code, HotKey, Modifiers},
    GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
};
use std::{cell::RefCell, sync::mpsc, time::Duration};

thread_local! {
    /// Lives on the main thread, because it must be dropped where it was made.
    static MANAGER: RefCell<Option<GlobalHotKeyManager>> = const { RefCell::new(None) };
}

/// Whether keys pressed in other apps can reach this one.
pub(super) fn available() -> bool {
    #[cfg(target_os = "linux")]
    {
        x11() || super::portal_keys::available()
    }
    #[cfg(not(target_os = "linux"))]
    true
}

/// Asks a Wayland desktop for the keys, which may show the person a question. That has to be
/// answered before a take, not in the middle of one.
pub(in crate::recording) fn prepare() {
    #[cfg(target_os = "linux")]
    if !x11() {
        super::portal_keys::prepare();
    }
}

#[cfg(target_os = "linux")]
pub(super) fn x11() -> bool {
    reaches(|name| std::env::var(name).ok().filter(|value| !value.is_empty()))
}

/// The packaged app runs through the X11 layer on Wayland too, so having a display is not enough.
#[cfg(target_os = "linux")]
fn reaches(setting: impl Fn(&str) -> Option<String>) -> bool {
    setting("DISPLAY").is_some() && setting("WAYLAND_DISPLAY").is_none() && setting("XDG_SESSION_TYPE").is_none_or(|kind| kind != "wayland")
}

fn keys() -> (HotKey, HotKey) {
    let held = Some(Modifiers::CONTROL | Modifiers::SHIFT);
    (HotKey::new(held, Code::F9), HotKey::new(held, Code::F10))
}

pub(in crate::recording) struct Shortcuts {
    window: tauri::WebviewWindow,
    stop: Option<u32>,
    mark: Option<u32>,
}

impl Shortcuts {
    pub fn register(window: &tauri::WebviewWindow) -> Self {
        #[cfg(target_os = "linux")]
        if !x11() {
            // Keys pressed before this take are not about it.
            super::portal_keys::pressed();
            return Self { window: window.clone(), stop: None, mark: None };
        }
        let (reply, answer) = mpsc::channel();
        let asked = window.run_on_main_thread(move || {
            let result = GlobalHotKeyManager::new().ok().map(|manager| {
                let (stop, mark) = keys();
                let stop_id = manager.register(stop).ok().map(|_| stop.id());
                let mark_id = manager.register(mark).ok().map(|_| mark.id());
                MANAGER.with(|slot| *slot.borrow_mut() = Some(manager));
                (stop_id, mark_id)
            });
            let _ = reply.send(result.unwrap_or((None, None)));
        });
        let (stop, mark) = if asked.is_ok() { answer.recv_timeout(Duration::from_secs(2)).unwrap_or((None, None)) } else { (None, None) };
        Self { window: window.clone(), stop, mark }
    }

    /// Whether a take can be stopped from the keyboard. When it cannot, the window must stay
    /// where the person can reach it.
    pub fn can_stop(&self) -> bool {
        #[cfg(target_os = "linux")]
        if !x11() {
            return super::portal_keys::can_stop();
        }
        self.stop.is_some()
    }

    pub fn pressed(&mut self) -> Vec<Shortcut> {
        #[cfg(target_os = "linux")]
        if !x11() {
            return super::portal_keys::pressed();
        }
        let mut seen = Vec::new();
        while let Ok(event) = GlobalHotKeyEvent::receiver().try_recv() {
            if event.state != HotKeyState::Pressed {
                continue;
            }
            if Some(event.id) == self.mark {
                seen.push(Shortcut::Mark);
            } else if Some(event.id) == self.stop {
                seen.push(Shortcut::Stop);
            }
        }
        seen
    }
}

impl Drop for Shortcuts {
    fn drop(&mut self) {
        if self.stop.is_some() || self.mark.is_some() {
            let _ = self.window.run_on_main_thread(|| MANAGER.with(|slot| drop(slot.borrow_mut().take())));
        }
    }
}

#[cfg(target_os = "linux")]
#[test]
fn keys_are_only_claimed_where_they_reach_us() {
    let on = |all: &'static [(&str, &str)]| reaches(|name| all.iter().find(|(key, _)| *key == name).map(|(_, value)| value.to_string()));
    assert!(on(&[("DISPLAY", ":0"), ("XDG_SESSION_TYPE", "x11")]));
    assert!(on(&[("DISPLAY", ":0")]));
    assert!(!on(&[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-0")]));
    assert!(!on(&[("DISPLAY", ":0"), ("XDG_SESSION_TYPE", "wayland")]));
    assert!(!on(&[]));
}
