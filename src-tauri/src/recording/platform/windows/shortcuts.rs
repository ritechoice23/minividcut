//! Stopping and marking a take from the keyboard while the recorded window has focus.
//!
//! The recorder's own window is usually out of the way, minimised or behind whatever is
//! being recorded, so these are system-wide keys rather than ones the app window hears.
use crate::recording::platform::Shortcut;
use windows::Win32::UI::{
    Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VK_F10, VK_F9},
    WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY},
};

const STOP: i32 = 1;
const MARK: i32 = 2;

/// Registered for as long as one take lasts, on the thread that made it: Windows delivers
/// these to the thread that asked, so this must not be moved between threads.
pub(in crate::recording) struct Shortcuts {
    stop: bool,
    mark: bool,
}

/// Nothing to ask for ahead of a take: Windows gives the keys when they are wanted.
pub(in crate::recording) fn prepare() {}

impl Shortcuts {
    pub fn register(_window: &tauri::WebviewWindow) -> Self {
        // SAFETY: the shortcut belongs to this thread, which registers, reads and releases it.
        let stop = unsafe { RegisterHotKey(None, STOP, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_F9.0.into()) }.is_ok();
        // SAFETY: as above.
        let mark = unsafe { RegisterHotKey(None, MARK, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_F10.0.into()) }.is_ok();
        Self { stop, mark }
    }

    /// Whether a take can be stopped from the keyboard. When it cannot, the window must stay
    /// where the person can reach it, because otherwise nothing could stop the recording.
    pub fn can_stop(&self) -> bool {
        self.stop
    }

    /// Everything pressed since the last call, in the order it arrived.
    pub fn pressed(&mut self) -> Vec<Shortcut> {
        let mut seen = Vec::new();
        let mut message = MSG::default();
        // SAFETY: `message` outlives the call.
        while unsafe { PeekMessageW(&mut message, None, 0, 0, PM_REMOVE) }.as_bool() {
            if message.message == WM_HOTKEY {
                seen.push(if message.wParam.0 == MARK as usize { Shortcut::Mark } else { Shortcut::Stop });
            }
        }
        seen
    }
}

impl Drop for Shortcuts {
    fn drop(&mut self) {
        if self.stop {
            // SAFETY: registered on this thread, released on this thread.
            let _ = unsafe { UnregisterHotKey(None, STOP) };
        }
        if self.mark {
            // SAFETY: as above.
            let _ = unsafe { UnregisterHotKey(None, MARK) };
        }
    }
}
