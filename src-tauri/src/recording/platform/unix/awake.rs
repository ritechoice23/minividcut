//! Keeps a Linux desktop awake while a take is recorded, as Windows and a Mac do. The desktop is
//! asked not to dim or lock, and the system not to sleep. One that has neither is left alone.
use ashpd::zbus::{zvariant::OwnedFd, Connection, Proxy};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

const SAVER: (&str, &str) = ("org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver");
const LOGIN: (&str, &str) = ("org.freedesktop.login1", "/org/freedesktop/login1");

/// What is held until the take ends. Both also let go by themselves if the app does.
struct Held {
    saver: Option<(Connection, u32)>,
    /// Sleep is held off for as long as this stays open.
    _sleep: Option<OwnedFd>,
}

static WANTED: AtomicBool = AtomicBool::new(false);
static HELD: tokio::sync::Mutex<Option<Held>> = tokio::sync::Mutex::const_new(None);

/// Returns at once, because the recording worker calls it and the desktop may be slow to answer.
pub(in crate::recording) fn awake(on: bool) {
    WANTED.store(on, SeqCst);
    tauri::async_runtime::spawn(settle());
}

/// Whatever order these run in, the last one leaves things the way they were last wanted.
async fn settle() {
    let mut held = HELD.lock().await;
    match (WANTED.load(SeqCst), held.is_some()) {
        (true, false) => *held = Some(Held { saver: saver().await.ok(), _sleep: sleep().await.ok() }),
        (false, true) => {
            if let Some((desktop, cookie)) = held.take().and_then(|held| held.saver) {
                if let Ok(proxy) = Proxy::new(&desktop, SAVER.0, SAVER.1, SAVER.0).await {
                    let _ = proxy.call_method("UnInhibit", &(cookie,)).await;
                }
            }
        }
        _ => {}
    }
}

async fn saver() -> ashpd::zbus::Result<(Connection, u32)> {
    let desktop = Connection::session().await?;
    let cookie = Proxy::new(&desktop, SAVER.0, SAVER.1, SAVER.0).await?.call("Inhibit", &("MiniVidCut", "Recording")).await?;
    Ok((desktop, cookie))
}

async fn sleep() -> ashpd::zbus::Result<OwnedFd> {
    let system = Connection::system().await?;
    let proxy = Proxy::new(&system, LOGIN.0, LOGIN.1, "org.freedesktop.login1.Manager").await?;
    proxy.call("Inhibit", &("sleep:idle", "MiniVidCut", "Recording", "block")).await
}

/// Watch it with: dbus-monitor "interface='org.freedesktop.ScreenSaver'"
#[test]
#[ignore = "needs a desktop that answers org.freedesktop.ScreenSaver"]
fn the_desktop_is_held_awake_and_let_go() {
    let holding = || tauri::async_runtime::block_on(async { HELD.lock().await.as_ref().is_some_and(|held| held.saver.is_some()) });
    let becomes = |on: bool| (0..100).any(|_| { std::thread::sleep(std::time::Duration::from_millis(20)); holding() == on });
    awake(true);
    assert!(becomes(true));
    awake(false);
    assert!(becomes(false));
}
