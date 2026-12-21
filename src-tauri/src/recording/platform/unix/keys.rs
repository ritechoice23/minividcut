//! Stopping and marking a take from the keyboard on a Mac while another app has focus.
//!
//! Control-Shift-F9 stops and Control-Shift-F10 marks, the same keys as on Windows. The Mac
//! only lets the main thread register them, so the registering is handed to it and the keys
//! that arrive are read back through the library's channel.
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
        self.stop.is_some()
    }

    pub fn pressed(&mut self) -> Vec<Shortcut> {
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
