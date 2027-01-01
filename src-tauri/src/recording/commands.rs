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
            Event::Focus(focused) => window.emit("recording-focus", focused),
        };
    };
    let engine = Engine::new(folder, index, Box::new(notify));
    // Models are large, so they live in the folder that does not travel with the account.
    let root = app.path().app_local_data_dir().unwrap_or_default().join("cutout");
    let hub = super::cutout::Hub::new(root);
    engine.attach_cutout(hub.clone());
    app.manage(hub);
    app.manage(engine);
}

pub(crate) fn attach_youtube(app: &AppHandle, youtube: Arc<dyn super::live::Broadcaster>) {
    app.state::<Arc<Engine>>().live.attach_youtube(youtube);
}

/// True while a connected channel is live, or about to be.
pub(crate) fn live_on(app: &AppHandle, channel: &str) -> bool {
    app.state::<Arc<Engine>>().live.uses_channel(channel)
}

pub(crate) fn busy(app: &tauri::AppHandle) -> bool {
    app.state::<Arc<Engine>>().busy()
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
    firewall: Option<bool>,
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
            if !super::devices::recording_capabilities().system_audio {return Err("System audio is unavailable on this system.".into())}
            (Origin::System, "Everything this computer plays".into(), device)
        } else {
            find(&device)?
        };
        engine.add(origin, name, id, label)
    })
    .await
}

/// Shows the system's picker. Nothing but what is chosen there can be captured. Some systems let
/// several be chosen at once, unless the choice replaces a source or an area of it is wanted.
#[tauri::command]
pub(crate) async fn recording_pick_screen(app: AppHandle, window: WebviewWindow, engine: Shared<'_>, replace: Option<String>, single: bool) -> Reply {
    let chosen = screen::select(app, &window, replace.is_none() && !single).await?;
    if chosen.is_empty() {
        return Ok(engine.snapshot());
    }
    let own = window.title().unwrap_or_default();
    off_thread(engine, move |engine| {
        let room = engine.picture_room();
        if replace.is_none() && chosen.len() > 1 && chosen.len() > room {
            return Err(format!("{} were chosen, and only {room} more fit. Remove a camera or a screen, or choose fewer.", chosen.len()));
        }
        let mut view = engine.snapshot();
        for (item, name) in chosen {
            let (kind, label) = match screen::is_display(&item) {
                true => (Kind::Display, "Display".into()),
                false => (Kind::Window, name.clone()),
            };
            if kind == Kind::Window && name == own && engine.snapshot().shield {
                return Err("MiniVidCut is kept out of recordings. Turn that off in Recording settings to share this window.".into());
            }
            let origin = Origin::Screen(item, kind);
            view = match &replace {
                Some(id) => engine.reopen(id, Some((origin, name, String::new())))?,
                None => engine.add(origin, name, String::new(), label)?,
            };
            if replace.is_some() {
                break;
            }
        }
        Ok(view)
    })
    .await
}

/// A window that could be shared in Windows mode, as the window list shows it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ShareableWindow {
    key: String,
    title: String,
    app: String,
    minimized: bool,
    /// A small JPEG as a data URL, or `None` when the window would not draw itself.
    picture: Option<String>,
    /// The app's icon as a PNG data URL, shown when there is no picture.
    icon: Option<String>,
    /// Already in this session.
    added: bool,
}

/// Lists the open windows for Windows mode. Nothing is captured until one is ticked.
#[tauri::command]
pub(crate) async fn recording_windows(engine: Shared<'_>) -> Result<Vec<ShareableWindow>, String> {
    use base64::Engine as _;
    off_thread(engine, |engine| {
        let present: Vec<String> = engine.snapshot().sources.iter().filter(|source| source.kind == Kind::Window).map(|source| source.device_id.clone()).collect();
        Ok(screen::shareable()?
            .into_iter()
            .map(|found| ShareableWindow {
                added: present.contains(&found.key),
                picture: found.picture.map(|jpeg| format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg))),
                icon: found.icon.map(|png| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))),
                key: found.key,
                title: found.title,
                app: found.app,
                minimized: found.minimized,
            })
            .collect())
    })
    .await
}

/// Adds the windows ticked in Windows mode, each as its own source, in the order given.
#[tauri::command]
pub(crate) async fn recording_add_windows(engine: Shared<'_>, keys: Vec<String>) -> Reply {
    off_thread(engine, move |engine| {
        let present: Vec<String> = engine.snapshot().sources.iter().map(|source| source.device_id.clone()).collect();
        let fresh: Vec<String> = keys.into_iter().filter(|key| !present.contains(key)).collect();
        let room = engine.picture_room();
        if fresh.len() > room {
            let over = fresh.len() - room;
            return Err(match room {
                0 => "There is no room for another picture. Remove a camera or a screen first.".into(),
                _ => format!("Only {room} more picture{} fit{}. Untick {over} window{}, or remove a camera.", if room == 1 { "" } else { "s" }, if room == 1 { "s" } else { "" }, if over == 1 { "" } else { "s" }),
            });
        }
        // Every window is checked before any is added, so one that has just closed leaves the
        // session as it was instead of half of what was ticked.
        let found = fresh.into_iter().map(|key| screen::window(&key).map(|(item, title)| (key, item, title))).collect::<Result<Vec<_>, _>>()?;
        let mut view = engine.snapshot();
        for (key, item, title) in found {
            view = engine.add(Origin::Screen(item, Kind::Window), title.clone(), key, title)?;
        }
        Ok(view)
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
pub(crate) async fn recording_turn(engine: Shared<'_>, id: String, turn: u32) -> Reply {
    off_thread(engine, move |engine| engine.set_turn(&id, turn)).await
}

#[tauri::command]
pub(crate) async fn recording_look(engine: Shared<'_>, id: String, look: Look) -> Reply {
    engine.set_look(&id, look)
}

#[tauri::command]
pub(crate) async fn recording_cutout(engine: Shared<'_>, id: String, cutout: super::cutout::Cutout) -> Reply {
    engine.set_cutout(&id, cutout)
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
pub(crate) async fn recording_monitor_delay(engine: Shared<'_>, milliseconds: f64) -> Reply {
    engine.set_monitor_delay(milliseconds)
}

#[tauri::command]
pub(crate) async fn recording_clean(engine: Shared<'_>, id: String, on: bool) -> Reply {
    engine.set_clean(&id, on)
}

#[tauri::command]
pub(crate) async fn recording_boost(engine: Shared<'_>, id: String, boost: f64) -> Reply {
    engine.set_boost(&id, boost)
}

#[tauri::command]
pub(crate) async fn recording_level(engine: Shared<'_>, id: String, on: bool) -> Reply {
    engine.set_leveling(&id, on)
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
        if on && !super::devices::recording_capabilities().monitoring {return Err("Audio monitoring is unavailable on this system.".into())}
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
    if visible {
        super::platform::shortcuts::prepare();
    }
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
    use super::platform::{shortcuts::Shortcuts,Shortcut};
    let mut shortcuts=Shortcuts::register(&window);
    let minimize=minimize && shortcuts.can_stop();
    if minimize {
        let _ = window.minimize();
    }
    // Only as long as the take: a live stream that goes on after it needs neither.
    while engine.taking() {
        for key in shortcuts.pressed() {
            let _ = match key { Shortcut::Mark => engine.mark(false), Shortcut::Stop => engine.stop() };
        }
        std::thread::sleep(Duration::from_millis(40));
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

/// Ends the take without saving it. Its files are deleted.
#[tauri::command]
pub(crate) async fn recording_cancel_take(engine: Shared<'_>) -> Reply {
    off_thread(engine, |engine| engine.cancel_take()).await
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
    let page = super::platform::devices::privacy(camera);
    if page.is_empty() { return Err("Check camera and microphone access in your desktop settings.".into()); }
    app.opener().open_url(page, None::<&str>).map_err(|_| "Could not open privacy settings.".into())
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

#[tauri::command]
pub(crate) async fn recording_check(engine: Shared<'_>, devices: bool) -> Result<String,String> {
    off_thread(engine, move |engine| {
        static CHECK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = CHECK.try_lock().map_err(|_| "A recording check is already running.")?;
        if engine.taking() {return Err("Finish the recording before running a check.".into())}
        Ok(super::check::report(devices))
    }).await
}

/// Adds a pasted streaming link to the Live list. The link goes to the keyring, never back.
#[tauri::command]
pub(crate) async fn recording_live_add(engine: Shared<'_>, link: String) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.add(&link))).await
}

/// Adds connected YouTube channels to the Live list. There is no link to keep: each stream gets its own.
#[tauri::command]
pub(crate) async fn recording_live_add_youtube(app: AppHandle, engine: Shared<'_>, channels: Vec<String>, details: super::live::Details) -> Reply {
    let channels = crate::youtube::live_channels(&app, &channels)?;
    off_thread(engine, move |engine| engine.with_live(|live| live.add_channels(&channels, details))).await
}

#[tauri::command]
pub(crate) async fn recording_live_details(engine: Shared<'_>, id: String, details: super::live::Details) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.set_details(&id, details))).await
}

#[tauri::command]
pub(crate) async fn recording_live_remove(engine: Shared<'_>, id: String) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.remove(&id))).await
}

#[tauri::command]
pub(crate) async fn recording_live_rename(engine: Shared<'_>, id: String, name: String) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.rename(&id, &name))).await
}

#[tauri::command]
pub(crate) async fn recording_live_toggle(engine: Shared<'_>, id: String, on: bool) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.toggle(&id, on))).await
}

#[tauri::command]
pub(crate) async fn recording_live_quality(engine: Shared<'_>, quality: super::live::Quality) -> Reply {
    off_thread(engine, move |engine| engine.with_live(|live| live.set_quality(quality))).await
}

#[tauri::command]
pub(crate) async fn recording_live_start(engine: Shared<'_>) -> Reply {
    off_thread(engine, |engine| engine.go_live()).await
}

#[tauri::command]
pub(crate) async fn recording_live_end(engine: Shared<'_>) -> Reply {
    off_thread(engine, |engine| engine.end_live()).await
}
