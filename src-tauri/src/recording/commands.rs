//! What the Record tab may ask for. Device paths and file paths stay on this side: the
//! window only names things it was given.
use super::{
    devices::{output, scan},
    engine::{Engine, Event, Kind, Origin, Output, Phase, Snapshot},
    scene::{Look, Scene},
    screen,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Arc,
    },
    time::Duration,
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Emitter, Manager, State, WebviewWindow,
};
use tauri_plugin_opener::OpenerExt;

type Shared<'a> = State<'a, Arc<Engine>>;
type Reply = Result<Snapshot, String>;

pub(crate) fn install(app: &AppHandle) {
    let folder = app.path().video_dir().or_else(|_| app.path().home_dir()).unwrap_or_default().join("MiniVidCut");
    let index = app.path().app_data_dir().unwrap_or_default().join("recordings.json");
    let window = app.clone();
    let shielded = AtomicBool::new(false);
    let notify = move |event| {
        if let Event::State(state) = &event {
            let wanted = state.shielded();
            if shielded.swap(wanted, Relaxed) != wanted {
                if let Some(window) = window.get_webview_window("main") {
                    let _ = window.set_content_protected(wanted);
                }
            }
        }
        let _ = match event {
            Event::State(state) => window.emit("recording-state", state),
            Event::Levels(levels) => window.emit("recording-levels", levels),
        };
    };
    app.manage(Engine::new(folder, index, Box::new(notify)));
}

/// Keeps the window open while a take is running. The Record tab then asks what to do.
pub(crate) fn guard(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if window.state::<Arc<Engine>>().busy() {
            api.prevent_close();
            let _ = window.emit("recording-close", ());
        }
    }
}

/// Opening devices, files and encoders can take a while, so none of it runs on the window's thread.
async fn off_thread<T: Send + 'static>(engine: Shared<'_>, work: impl FnOnce(Arc<Engine>) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(engine)).await.map_err(|error| error.to_string())?
}

fn find(id: &str) -> Result<(Origin, String, String), String> {
    let inputs = scan().map_err(|_| "Could not list recording devices.")?.inputs;
    let input = inputs.into_iter().find(|input| input.id == id).ok_or("That device is no longer connected.")?;
    let origin = if input.kind == "camera" { Origin::Camera(input.path) } else { Origin::Microphone(input.path) };
    Ok((origin, input.name, input.id))
}

#[tauri::command]
pub(crate) async fn recording_snapshot(engine: Shared<'_>) -> Reply {
    off_thread(engine, |engine| engine.refresh_unfinished()).await
}

#[derive(serde::Serialize)]
pub(crate) struct Pairing {
    session: Snapshot,
    url: String,
    room: String,
    firewall: bool,
}

#[tauri::command]
pub(crate) async fn recording_pair_phone(engine: Shared<'_>, replace: Option<String>) -> Result<Pairing, String> {
    off_thread(engine, move |engine| {
        let view = engine.snapshot();
        // Several phones are a multi-camera shoot, and the engine's own limit on pictures is
        // what bounds them. Only a reconnect has to name a phone that is still here.
        if replace.as_ref().is_some_and(|id| !view.sources.iter().any(|s| s.kind == Kind::Phone && &s.id == id)) {
            return Err("That phone is no longer in the scene.".into());
        }
        let link = super::phone::Link::prepare(&view.output)?;
        let session = match replace {
            Some(id) => engine.replace_phone(&id, link.clone()),
            None => engine.add(Origin::Phone(link.clone()), "Phone camera".into(), link.room().into(), "Phone camera".into()),
        }.inspect_err(|_| link.feed.line.stop())?;
        Ok(Pairing { session, firewall: super::phone::firewall_ready(), url: link.url(), room: link.room().into() })
    }).await
}

#[tauri::command]
pub(crate) async fn recording_phone_code(engine: Shared<'_>, room: String) -> Result<String, String> {
    off_thread(engine, move |engine| Ok(engine.phone(&room)?.code()?)).await
}

#[tauri::command]
pub(crate) async fn recording_cancel_pairing(engine: Shared<'_>, room: String) -> Reply {
    off_thread(engine, move |engine| engine.cancel_pairing(&room)).await
}

#[tauri::command]
pub(crate) async fn recording_add(engine: Shared<'_>, device: String, label: String) -> Reply {
    off_thread(engine, move |engine| {
        let (origin, name, id) = if device == "system" {
            (Origin::System, "Everything this computer plays".into(), device)
        } else {
            find(&device)?
        };
        engine.add(origin, name, id, label)
    })
    .await
}

/// Shows the Windows picker. Nothing but the chosen window or display can be captured.
#[tauri::command]
pub(crate) async fn recording_pick_screen(app: AppHandle, window: WebviewWindow, engine: Shared<'_>, replace: Option<String>) -> Reply {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    app.run_on_main_thread(move || {
        let _ = sender.send(screen::pick(windows::Win32::Foundation::HWND(owner as _)));
    })
    .map_err(|error| error.to_string())?;
    let picking = receiver.await.map_err(|error| error.to_string())?.map_err(|_| "Windows could not open its screen picker.")?;
    let own = window.title().unwrap_or_default();
    off_thread(engine, move |engine| {
        // Closing the picker gives no item, which Windows reports as an empty error.
        let Ok(item) = picking.get() else { return Ok(engine.snapshot()) };
        let name = item.DisplayName().map(|name| name.to_string()).unwrap_or_default();
        let (kind, label) = match screen::is_display(&item) {
            true => (Kind::Display, "Display".into()),
            false => (Kind::Window, name.clone()),
        };
        if kind == Kind::Window && name == own && engine.snapshot().shield {
            return Err("MiniVidCut is kept out of recordings. Turn that off in Recording settings to share this window.".into());
        }
        let origin = Origin::Screen(item, kind);
        match replace {
            Some(id) => engine.reopen(&id, Some((origin, name, String::new()))),
            None => engine.add(origin, name, String::new(), label),
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn recording_remove(engine: Shared<'_>, id: String) -> Reply {
    off_thread(engine, move |engine| engine.remove(&id)).await
}

#[tauri::command]
pub(crate) async fn recording_reconnect(engine: Shared<'_>, id: String, device: Option<String>) -> Reply {
    off_thread(engine, move |engine| {
        let device = device.map(|device| find(&device)).transpose()?;
        engine.reopen(&id, device)
    })
    .await
}

#[tauri::command]
pub(crate) async fn recording_rename(engine: Shared<'_>, id: String, label: String) -> Reply {
    engine.rename(&id, &label)
}

#[tauri::command]
pub(crate) async fn recording_scene(engine: Shared<'_>, scene: Scene) -> Reply {
    engine.set_scene(scene)
}

#[tauri::command]
pub(crate) async fn recording_look(engine: Shared<'_>, id: String, look: Look) -> Reply {
    engine.set_look(&id, look)
}

#[tauri::command]
pub(crate) async fn recording_mix(engine: Shared<'_>, id: String, gain: f64, muted: bool) -> Reply {
    engine.set_mix(&id, gain, muted)
}

/// `value` is empty for automatic.
#[tauri::command]
pub(crate) async fn recording_control(engine: Shared<'_>, id: String, control: String, value: Option<i32>) -> Reply {
    engine.set_control(&id, control, value)
}

#[tauri::command]
pub(crate) async fn recording_cursor(engine: Shared<'_>, id: String, shown: bool) -> Reply {
    engine.set_cursor(&id, shown)
}

#[tauri::command]
pub(crate) async fn recording_master(engine: Shared<'_>, gain: f64) -> Reply {
    engine.set_master(gain)
}

#[tauri::command]
pub(crate) async fn recording_monitor_level(engine: Shared<'_>, gain: f64) -> Reply {
    engine.set_monitor_level(gain)
}

#[tauri::command]
pub(crate) async fn recording_clean(engine: Shared<'_>, id: String, on: bool) -> Reply {
    engine.set_clean(&id, on)
}

#[tauri::command]
pub(crate) async fn recording_cancel(engine: Shared<'_>, id: String, on: bool) -> Reply {
    engine.set_cancel(&id, on)
}

#[tauri::command]
pub(crate) async fn recording_shield(engine: Shared<'_>, on: bool) -> Reply {
    engine.set_shield(on)
}

#[tauri::command]
pub(crate) async fn recording_focus(engine: Shared<'_>, id: Option<String>) -> Reply {
    engine.focus(id)
}

#[tauri::command]
pub(crate) async fn recording_balance(engine: Shared<'_>, id: String) -> Reply {
    off_thread(engine, move |engine| engine.balance(&id)).await
}

#[tauri::command]
pub(crate) async fn recording_mark(engine: Shared<'_>, undo: bool) -> Reply {
    off_thread(engine, move |engine| engine.mark(undo)).await
}

#[tauri::command]
pub(crate) async fn recording_monitor(engine: Shared<'_>, on: bool, device: Option<String>) -> Reply {
    off_thread(engine, move |engine| {
        let path = device.filter(|_| on).map(|device| output(&device)).transpose()?;
        engine.set_monitor(on, path)
    })
    .await
}

#[tauri::command]
pub(crate) async fn recording_hear(engine: Shared<'_>, id: String, on: bool) -> Reply {
    off_thread(engine, move |engine| engine.set_heard(&id, on)).await
}

#[tauri::command]
pub(crate) async fn recording_output(engine: Shared<'_>, output: Output) -> Reply {
    off_thread(engine, move |engine| engine.set_output(output)).await
}

#[tauri::command]
pub(crate) async fn recording_show(engine: Shared<'_>, visible: bool) -> Reply {
    off_thread(engine, move |engine| engine.show(visible)).await
}

#[tauri::command]
pub(crate) async fn recording_start(window: WebviewWindow, engine: Shared<'_>, countdown: u32, silent: bool, minimize: bool, continue_from: Option<String>) -> Reply {
    let view = off_thread(engine.clone(), move |engine| engine.start_take(countdown, silent, continue_from)).await?;
    if view.phase != Phase::Setup {
        let engine = engine.inner().clone();
        let minimize = minimize && view.shows_display();
        let _ = std::thread::Builder::new().name("recording-shortcut".into()).spawn(move || accompany(window, engine, minimize));
    }
    Ok(view)
}

/// Listens for the shortcuts for as long as one take lasts, and gets the window out of the way
/// of a recorded display when asked to.
fn accompany(window: WebviewWindow, engine: Arc<Engine>, minimize: bool) {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VK_F10, VK_F9},
        WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY},
    };
    // SAFETY: the shortcut belongs to this thread, which registers, reads and releases it.
    let ready = unsafe { RegisterHotKey(None, 1, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_F9.0.into()) }.is_ok();
    // SAFETY: as above.
    let marking = unsafe { RegisterHotKey(None, 2, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_F10.0.into()) }.is_ok();
    // Without the shortcut the window stays, so the take can always be stopped.
    let minimize = minimize && ready;
    if minimize {
        let _ = window.minimize();
    }
    let mut message = MSG::default();
    while engine.busy() {
        // SAFETY: `message` outlives the call.
        while unsafe { PeekMessageW(&mut message, None, 0, 0, PM_REMOVE) }.as_bool() {
            if message.message == WM_HOTKEY {
                let _ = if message.wParam.0 == 2 { engine.mark(false) } else { engine.stop() };
            }
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    if ready {
        // SAFETY: as above.
        let _ = unsafe { UnregisterHotKey(None, 1) };
    }
    if marking {
        // SAFETY: as above.
        let _ = unsafe { UnregisterHotKey(None, 2) };
    }
    if minimize && window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
}

#[tauri::command]
pub(crate) async fn recording_pause(engine: Shared<'_>, paused: bool) -> Reply {
    engine.pause(paused)
}

#[tauri::command]
pub(crate) async fn recording_stop(engine: Shared<'_>) -> Reply {
    off_thread(engine, |engine| engine.stop()).await
}

#[tauri::command]
pub(crate) async fn recording_dismiss(engine: Shared<'_>) -> Reply {
    engine.dismiss()
}

#[tauri::command]
pub(crate) async fn recording_recover(engine: Shared<'_>, id: String) -> Reply {
    off_thread(engine, move |engine| engine.recover(&id)).await
}

#[tauri::command]
pub(crate) async fn recording_discard(engine: Shared<'_>, id: String) -> Reply {
    off_thread(engine, move |engine| engine.discard(&id)).await
}

/// Shows the saved take in its folder, or just the folder before there is one.
#[tauri::command]
pub(crate) async fn recording_reveal(app: AppHandle, engine: Shared<'_>) -> Result<(), String> {
    let view = engine.snapshot();
    let shown = match &view.saved {
        Some(saved) => app.opener().reveal_item_in_dir(&saved.path),
        None => app.opener().open_path(view.output.folder.to_string_lossy(), None::<&str>),
    };
    shown.map_err(|_| "Could not open that folder.".into())
}

#[tauri::command]
pub(crate) async fn recording_privacy(app: AppHandle, camera: bool) -> Result<(), String> {
    let page = if camera { "ms-settings:privacy-webcam" } else { "ms-settings:privacy-microphone" };
    app.opener().open_url(page, None::<&str>).map_err(|_| "Could not open Windows Settings.".into())
}

#[tauri::command]
pub(crate) async fn recording_preview(engine: Shared<'_>, channel: Channel<InvokeResponseBody>) -> Result<(), String> {
    engine.preview.connect(Some(Arc::new(move |picture| {
        let _ = channel.send(InvokeResponseBody::Raw(picture));
    })));
    Ok(())
}

#[tauri::command]
pub(crate) async fn recording_preview_shown(engine: Shared<'_>) -> Result<(), String> {
    engine.preview.confirm();
    Ok(())
}
