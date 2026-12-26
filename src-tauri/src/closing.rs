//! Closing the app while a video is still being made. A half-made file is worth
//! nothing, so the person is asked first, and a canceled one is cleaned up.
use crate::{edit_render::EditRender, recording, video::Exports};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::{Manager, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// How long the encoders get to stop and remove their temporary files.
const STOPPING: Duration = Duration::from_secs(5);

fn exporting(app: &tauri::AppHandle) -> bool {
    app.state::<Exports>().running() || app.state::<EditRender>().running()
}

/// What would be lost if the app ended now, so an update never ends it.
#[tauri::command]
pub fn app_busy(app: tauri::AppHandle) -> Option<&'static str> {
    if recording::commands::busy(&app) {
        Some("recording")
    } else {
        exporting(&app).then_some("export")
    }
}

/// Command-Q, Quit in the Dock and logging out would end the app on a Mac without closing its window,
/// and so without the questions below. This turns them into closing the window.
#[cfg(target_os = "macos")]
pub(crate) fn guard_quit(app: &tauri::AppHandle) {
    static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
    extern "C" {
        fn mvc_guard_quit(asked: extern "C" fn() -> bool) -> bool;
    }
    extern "C" fn asked() -> bool {
        let Some(window) = APP.get().and_then(|app| app.get_webview_window("main")) else { return false };
        // Not from in here: the system is still waiting for the answer.
        std::thread::spawn(move || window.close());
        true
    }
    let _ = APP.set(app.clone());
    // SAFETY: setup runs on the main thread, and the callback lives as long as the app.
    unsafe { mvc_guard_quit(asked) };
}

/// Asks before a close that would end an export. A recording has its own question.
pub(crate) fn guard(window: &tauri::Window, event: &WindowEvent) {
    static ASKING: AtomicBool = AtomicBool::new(false);
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    let app = window.app_handle().clone();
    if window.label() != "main" || recording::commands::busy(&app) || !exporting(&app) {
        return;
    }
    api.prevent_close();
    if ASKING.swap(true, Ordering::Relaxed) {
        return;
    }
    let window = window.clone();
    app.dialog()
        .message("A video is still being exported. Closing now cancels it.")
        .title("Close MiniVidCut?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Cancel export and close".into(), "Keep exporting".into()))
        .parent(&window)
        .show(move |close| {
            ASKING.store(false, Ordering::Relaxed);
            if !close {
                return;
            }
            std::thread::spawn(move || {
                let app = window.app_handle();
                app.state::<Exports>().stop();
                app.state::<EditRender>().stop();
                let started = Instant::now();
                while exporting(app) && started.elapsed() < STOPPING {
                    std::thread::sleep(Duration::from_millis(50));
                }
                let _ = window.destroy();
            });
        });
}
