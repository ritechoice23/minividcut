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
