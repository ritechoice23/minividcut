//! The stop and mark keys on a Wayland desktop, which only the desktop itself can listen for.
//!
//! It is asked once, when the recorder is first shown, because it may ask the person in turn. The
//! keys then stay ours until the app closes, and count only during a take. The person can
//! choose others in the desktop's settings.
use crate::recording::{feed::lock, platform::Shortcut};
use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
use futures_util::StreamExt;
use std::{
    sync::{mpsc, Mutex, Once, OnceLock},
    time::Duration,
};

const STOP: &str = "stop-recording";
const MARK: &str = "mark-moment";

#[derive(Default)]
struct Keys {
    /// The desktop said no, or the person did.
    refused: bool,
    stop: bool,
    pressed: Vec<Shortcut>,
}
static KEYS: Mutex<Keys> = Mutex::new(Keys { refused: false, stop: false, pressed: Vec::new() });

/// Whether this desktop has such keys and nobody has said no to them.
pub(super) fn available() -> bool {
    static OFFERED: OnceLock<bool> = OnceLock::new();
    *OFFERED.get_or_init(|| {
        let (reply, answer) = mpsc::channel();
        tauri::async_runtime::spawn(async move {
            let _ = reply.send(match GlobalShortcuts::new().await {
                Ok(portal) => portal.get_property::<u32>("version").await.is_ok(),
                Err(_) => false,
            });
        });
        answer.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
    }) && !lock(&KEYS).refused
}

pub(super) fn prepare() {
    static ASKED: Once = Once::new();
    ASKED.call_once(|| {
        tauri::async_runtime::spawn(async {
            let _ = listen().await;
            let mut keys = lock(&KEYS);
            (keys.refused, keys.stop) = (true, false);
        });
    });
}

/// Runs for as long as the desktop keeps the keys for us.
async fn listen() -> ashpd::Result<()> {
    let portal = GlobalShortcuts::new().await?;
    let session = portal.create_session(Default::default()).await?;
    let mut pressed = Box::pin(portal.receive_activated().await?);
    let mut changed = Box::pin(portal.receive_shortcuts_changed().await?);
    let wanted = [
        NewShortcut::new(STOP, "Stop the recording").preferred_trigger("CTRL+SHIFT+F9"),
        NewShortcut::new(MARK, "Mark this moment of the recording").preferred_trigger("CTRL+SHIFT+F10"),
    ];
    let given = portal.bind_shortcuts(&session, &wanted, None, Default::default()).await?.response()?;
    let has_stop = |shortcuts: &[ashpd::desktop::global_shortcuts::Shortcut]| shortcuts.iter().any(|shortcut| shortcut.id() == STOP);
    if given.shortcuts().is_empty() {
        return Ok(());
    }
    lock(&KEYS).stop = has_stop(given.shortcuts());
    loop {
        tokio::select! {
            key = pressed.next() => {
                let Some(key) = key else { return Ok(()) };
                let meaning = match key.shortcut_id() { STOP => Shortcut::Stop, MARK => Shortcut::Mark, _ => continue };
                let mut keys = lock(&KEYS);
                // Outside a take nobody reads them, and holding a key repeats it on some desktops.
                if keys.pressed.len() < 8 { keys.pressed.push(meaning) }
            }
            now = changed.next() => {
                let Some(now) = now else { return Ok(()) };
                lock(&KEYS).stop = has_stop(now.shortcuts());
            }
        }
    }
}

pub(super) fn can_stop() -> bool {
    lock(&KEYS).stop
}

/// Everything pressed since the last call.
pub(super) fn pressed() -> Vec<Shortcut> {
    std::mem::take(&mut lock(&KEYS).pressed)
}

#[test]
#[ignore = "needs a desktop portal that gives both keys and presses mark, then stop"]
fn the_desktop_passes_the_keys_on() {
    assert!(available());
    prepare();
    let mut seen = Vec::new();
    for _ in 0..100 {
        seen.extend(pressed());
        if seen.len() == 2 { break }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(seen, [Shortcut::Mark, Shortcut::Stop]);
    assert!(can_stop());
}
