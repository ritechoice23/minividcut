//! Native AVFoundation and ScreenCaptureKit feeds. The bridge retains samples on
//! the capture queues and borrows Rust state only during a synchronous poll.
use super::{
    controls::{Controls, Knob, Knobs, Range},
    *,
};
use crate::recording::{
    clock::now,
    compositor::Frame,
    feed::{lock, Line},
    platform::listening::Mix,
};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    sync::{atomic::Ordering::Relaxed, Mutex},
    time::Duration,
};

type Picture = unsafe extern "C" fn(*mut c_void, usize, usize, *const u8, usize, *const u8, usize, i64);
type WindowCallback = unsafe extern "C" fn(*mut c_void, i64, *const c_char, *const c_char, bool, *const u8, usize, *const u8, usize);
type Sound = unsafe extern "C" fn(*mut c_void, *const f32, *const f32, usize, i64);
extern "C" {
    fn mvc_level() -> i32;
    fn mvc_devices(
        kind: i32,
        context: *mut c_void,
        found: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char, bool, bool),
    );
    fn mvc_pick() -> i64;
    fn mvc_windows(context: *mut c_void, found: WindowCallback, pictures: bool, only: i64);
    fn mvc_front(ours: *mut bool) -> i64;
    fn mvc_open(
        kind: i32,
        key: *const c_char,
        screen: i64,
        resolution: i32,
        fps: i32,
        cursor: bool,
        shield: bool,
    ) -> *mut c_void;
    fn mvc_next(handle: *mut c_void, context: *mut c_void, picture: Option<Picture>, sound: Option<Sound>) -> bool;
    fn mvc_close(handle: *mut c_void);
    fn mvc_dials(key: *const c_char) -> *mut c_void;
    fn mvc_dial(dials: *mut c_void, knob: i32, request: i32, value: *mut i32) -> bool;
    fn mvc_dials_close(dials: *mut c_void);
    fn mvc_output(key: *const c_char) -> *mut c_void;
    fn mvc_write(output: *mut c_void, samples: *const f32) -> i32;
    fn mvc_dispose(output: *mut c_void);
    fn mvc_snapshot(view: *mut c_void, context: *mut c_void, done: unsafe extern "C" fn(*mut c_void, *const u8, usize));
}

pub(in crate::recording) mod devices {
    use super::*;
    unsafe extern "C" fn found(ctx: *mut c_void, key: *const c_char, name: *const c_char, default: bool, wireless: bool) {
        // SAFETY: mvc_devices passes valid UTF-8 C strings and the exclusive list from list().
        let items = &mut *ctx.cast::<Vec<SpeakerFound>>();
        let key = CStr::from_ptr(key).to_string_lossy().into_owned();
        let label = CStr::from_ptr(name).to_string_lossy().into_owned();
        items.push(SpeakerFound {
            wireless,
            key,
            label,
            default,
        });
    }
    fn list(kind: i32) -> Vec<SpeakerFound> {
        let mut items = Vec::new();
        // SAFETY: enumeration is synchronous and never retains the output pointer.
        unsafe { mvc_devices(kind, (&mut items as *mut Vec<SpeakerFound>).cast(), found) }
        items
    }
    fn inputs(kind: i32) -> Result<Vec<Found>, String> {
        Ok(list(kind)
            .into_iter()
            .map(|d| Found {
                key: d.key,
                label: d.label,
            })
            .collect())
    }
    pub(in crate::recording) fn cameras() -> Result<Vec<Found>, String> {
        inputs(0)
    }
    pub(in crate::recording) fn microphones() -> Result<Vec<Found>, String> {
        inputs(1)
    }
    pub(in crate::recording) fn speakers() -> Result<Vec<SpeakerFound>, String> {
        Ok(list(2))
    }
    pub(in crate::recording) fn screen_supported() -> bool {
        unsafe { mvc_level() >= 2 }
    }
    pub(in crate::recording) fn privacy(camera: bool) -> &'static str {
        if camera {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"
        } else {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
        }
    }
    pub(in crate::recording) fn capabilities() -> crate::recording::devices::Capabilities {
        crate::recording::devices::Capabilities {
            camera: true,
            microphone: true,
            screen: screen_supported(),
            system_audio: unsafe { mvc_level() >= 3 },
            monitoring: true,
            phone: true,
            screen_controls: screen_supported(),
            chosen_windows: screen_supported(),
            privacy_settings: true,
            global_keys: super::shortcuts::available(),
        }
    }
}
unsafe extern "C" fn picture(
    ctx: *mut c_void,
    w: usize,
    h: usize,
    y: *const u8,
    ys: usize,
    uv: *const u8,
    uvs: usize,
    lag: i64,
) {
    // SAFETY: mvc_next holds the two NV12 planes locked for the entire callback.
    let feed = &*ctx.cast::<VideoFeed>();
    if w == 0 || h == 0 || w.max(h) > 8192 || ys < w || uvs < w || y.is_null() || uv.is_null() {
        return;
    }
    let (width, height) = (w & !1, h & !1);
    let mut data = feed.buffer();
    data.clear();
    for (base, stride, rows) in [(y, ys, height), (uv, uvs, height / 2)] {
        for row in 0..rows {
            data.extend_from_slice(std::slice::from_raw_parts(base.add(row * stride), width))
        }
    }
    if feed.frame(None).is_none_or(|f| (f.width, f.height) != (width, height)) {
        *lock(&feed.mode) = format!("{width} × {height}")
    }
    feed.push(Frame {
        width,
        height,
        data,
        time: now() - lag,
        bt709: height >= 720,
        full_range: false,
    });
}
unsafe extern "C" fn sound(ctx: *mut c_void, left: *const f32, right: *const f32, n: usize, lag: i64) {
    // SAFETY: the bridge checks format and byte lengths before invoking us.
    let feed = &*ctx.cast::<AudioFeed>();
    if left.is_null() || n == 0 || n > 480000 {
        return;
    }
    let time = now() - lag;
    if right.is_null() {
        feed.push(time, std::slice::from_raw_parts(left.cast::<[f32; 2]>(), n))
    } else {
        let samples: Vec<_> = (0..n).map(|i| [*left.add(i), *right.add(i)]).collect();
        feed.push(time, &samples)
    }
}
struct Input(*mut c_void);
impl Drop for Input {
    fn drop(&mut self) {
        unsafe { mvc_close(self.0) }
    }
}
/// A USB camera's knobs, for as long as the camera is open here.
struct Dials(*mut c_void);
impl Dials {
    fn open(key: &CStr) -> Option<Self> {
        // SAFETY: the key lives through the call, and the result is released once, in drop.
        Some(unsafe { mvc_dials(key.as_ptr()) }).filter(|dials| !dials.is_null()).map(Self)
    }
    fn ask(&self, knob: Knob, request: i32) -> Option<i32> {
        let mut value = 0;
        // SAFETY: the handle is live and the bridge only writes the local integer.
        unsafe { mvc_dial(self.0, knob as i32, request, &mut value) }.then_some(value)
    }
}
impl Drop for Dials {
    fn drop(&mut self) {
        // SAFETY: made by mvc_dials and released only here.
        unsafe { mvc_dials_close(self.0) }
    }
}
impl Knobs for Dials {
    /// Aperture priority, which is what nearly every webcam means by automatic, then fully automatic.
    const AUTOMATIC: [i32; 2] = [8, 2];
    fn range(&self, knob: Knob) -> Option<Range> {
        Some(Range { min: self.ask(knob, 0x82)?, max: self.ask(knob, 0x83)?, step: self.ask(knob, 0x84).unwrap_or(1) })
    }
    fn get(&self, knob: Knob) -> Option<i32> {
        self.ask(knob, 0x81)
    }
    fn put(&self, knob: Knob, value: i32) -> bool {
        let mut value = value;
        // SAFETY: as in `ask`; setting only reads the integer.
        unsafe { mvc_dial(self.0, knob as i32, 0x01, &mut value) }
    }
}

const PERMISSION: &str =
    "Allow Screen & System Audio Recording for MiniVidCut in Privacy & Security, then quit and reopen MiniVidCut.";
fn denied(message: &str) -> Failure {
    Failure {
        reason: Reason::Denied,
        message: message.into(),
    }
}
fn lost() -> Failure {
    Failure {
        reason: Reason::Lost,
        message: "Capture ended. Check the device or choose the source again.".into(),
    }
}
fn video(path: String, id: i64, resolution: u32, fps: u32, cursor: bool, shield: bool) -> Arc<VideoFeed> {
    let feed = VideoFeed::new(id == 0);
    feed.cursor.store(cursor, Relaxed);
    feed.shield.store(shield, Relaxed);
    let f = feed.clone();
    std::thread::spawn(move || {
        let key = CString::new(path).unwrap_or_default();
        while !f.line.stopping() {
            let flags = (f.cursor.load(Relaxed), f.shield.load(Relaxed));
            // SAFETY: the key lives through the call. Input owns the returned handle on this thread.
            let handle = unsafe {
                mvc_open(
                    if id == 0 { 0 } else { 2 },
                    key.as_ptr(),
                    id,
                    resolution as i32,
                    fps as i32,
                    flags.0,
                    flags.1,
                )
            };
            if handle.is_null() {
                f.line.close(Err(denied(if id == 0 {
                    "Allow camera access in Privacy & Security, close other camera apps and reconnect."
                } else {
                    PERMISSION
                })));
                return;
            }
            let input = Input(handle);
            let controls = (id == 0).then(|| Dials::open(&key)).flatten().map(Controls::new);
            *lock(&f.controls) = controls.as_ref().map(Controls::list).unwrap_or_default();
            while !f.line.stopping() && (id == 0 || flags == (f.cursor.load(Relaxed), f.shield.load(Relaxed))) {
                if !unsafe { mvc_next(input.0, Arc::as_ptr(&f) as *mut c_void, Some(picture), None) } {
                    f.line.close(Err(lost()));
                    return;
                }
                if let Some(controls) = &controls {
                    controls.tend(&f);
                }
                std::thread::sleep(Duration::from_millis(3));
            }
        }
        f.line.close(Ok(()));
    });
    feed
}
pub(in crate::recording) mod camera {
    use super::*;
    pub(in crate::recording) fn open(path: String, res: u32, fps: u32) -> Arc<VideoFeed> {
        video(path, 0, res, fps, false, false)
    }
}
pub(in crate::recording) mod screen {
    use super::*;
    pub(in crate::recording) type Target = i64;
    pub(in crate::recording) fn is_display(id: &Target) -> bool {
        *id > 0
    }
    pub(in crate::recording) async fn select(
        _: tauri::AppHandle,
        _: &tauri::WebviewWindow,
        _: bool,
    ) -> Result<Vec<(Target, String)>, String> {
        if !devices::screen_supported() {
            return Err("Screen capture requires macOS 12.3 or later.".into());
        }
        let id = tauri::async_runtime::spawn_blocking(|| unsafe { mvc_pick() })
            .await
            .map_err(|e| e.to_string())?;
        match id {
            i64::MIN => Err(PERMISSION.into()),
            0 => Ok(Vec::new()),
            _ => Ok(vec![(id, if id > 0 { "Display" } else { "Window" }.into())]),
        }
    }
    use crate::recording::platform::WindowFound;
    const PREFIX: &str = "window:";
    fn key(id: i64) -> String {
        format!("{PREFIX}{id}")
    }
    fn number(key: &str) -> Option<i64> {
        key.strip_prefix(PREFIX)?.parse().ok().filter(|id: &i64| *id > 0)
    }
    unsafe extern "C" fn listed(
        ctx: *mut c_void,
        id: i64,
        title: *const c_char,
        app: *const c_char,
        minimized: bool,
        picture: *const u8,
        picture_len: usize,
        icon: *const u8,
        icon_len: usize,
    ) {
        // SAFETY: mvc_windows passes valid UTF-8 strings and byte ranges for this call only, and
        // `ctx` is the list `windows` is filling.
        let items = &mut *ctx.cast::<Vec<(i64, WindowFound)>>();
        let text = |p: *const c_char| CStr::from_ptr(p).to_string_lossy().into_owned();
        let bytes = |p: *const u8, n: usize| (!p.is_null() && n > 0).then(|| std::slice::from_raw_parts(p, n).to_vec());
        items.push((
            id,
            WindowFound { key: key(id), title: text(title), app: text(app), minimized, picture: bytes(picture, picture_len), icon: bytes(icon, icon_len) },
        ));
    }
    fn windows(pictures: bool, only: i64) -> Vec<(i64, WindowFound)> {
        let mut items = Vec::new();
        // SAFETY: the call is synchronous and the callback never keeps a pointer.
        unsafe { mvc_windows((&mut items as *mut Vec<(i64, WindowFound)>).cast(), listed, pictures, only) }
        items
    }
    /// The open windows, with a small picture of each. Needs Screen Recording permission, which
    /// is also what the system asks for the first time a window is shared.
    pub(in crate::recording) fn shareable() -> Result<Vec<WindowFound>, String> {
        if !devices::screen_supported() {
            return Err("Sharing windows requires macOS 12.3 or later.".into());
        }
        let found = windows(true, 0);
        if found.is_empty() {
            return Err(format!("{PERMISSION} If it is already allowed, open a window to share and refresh."));
        }
        Ok(found.into_iter().map(|(_, window)| window).collect())
    }
    /// One window, by the key `shareable` gave it, ready to be opened like any screen. The
    /// number is negative to tell a window from a display.
    pub(in crate::recording) fn window(key: &str) -> Result<(Target, String), String> {
        let id = number(key).ok_or("That window cannot be shared any more. Refresh the list and tick it again.")?;
        let (_, found) = windows(false, id).into_iter().next().ok_or("That window was closed or can no longer be shared. Refresh the list and tick it again.")?;
        let title = if found.title.is_empty() { found.app } else { found.title };
        Ok((-id, title))
    }
    /// Whether a window chosen in Windows mode is minimized now. It then holds its last picture.
    pub(in crate::recording) fn minimized(key: &str) -> bool {
        number(key).is_some_and(|id| windows(false, id).into_iter().next().is_some_and(|(_, window)| window.minimized))
    }
    /// Reports each window that comes to the front, as `(key, ours)`, until dropped. The system
    /// has no call that says so for a window, so this asks a few times a second, which costs a
    /// list of window numbers and nothing else.
    pub(in crate::recording) fn follow(changed: Box<dyn Fn(String, bool) + Send>) -> Result<crate::recording::platform::Following, String> {
        use std::sync::{atomic::AtomicBool, Arc};
        let stop = Arc::new(AtomicBool::new(false));
        let watching = stop.clone();
        let worker = std::thread::Builder::new()
            .name("recording-focus".into())
            .spawn(move || {
                let mut last = (0, false);
                while !watching.load(Relaxed) {
                    let mut ours = false;
                    // SAFETY: `ours` outlives the call, which only writes it.
                    let id = unsafe { mvc_front(&mut ours) };
                    if (id, ours) != last && (id != 0 || ours) {
                        changed(key(id), ours);
                    }
                    if id != 0 || ours {
                        last = (id, ours);
                    }
                    std::thread::sleep(Duration::from_millis(150));
                }
            })
            .map_err(|_| "MiniVidCut could not watch which window is in front, so the picture cannot follow it.".to_string())?;
        Ok(crate::recording::platform::Following::new(move || {
            stop.store(true, Relaxed);
            let _ = worker.join();
        }))
    }
    pub(in crate::recording) fn open(id: Target, fps: u32, cursor: bool, shield: bool) -> Arc<VideoFeed> {
        video(String::new(), id, 0, fps, cursor, shield)
    }
}
pub(in crate::recording) mod audio {
    use super::*;
    pub(in crate::recording) fn default_speaker() -> Option<String> {
        devices::speakers().ok()?.into_iter().find(|s| s.default).map(|s| s.key)
    }
    pub(in crate::recording) fn listen(path: Option<String>, played: bool) -> Arc<AudioFeed> {
        let feed = Arc::new(AudioFeed {
            steady: !played,
            ..Default::default()
        });
        let f = feed.clone();
        std::thread::spawn(move || {
            let key = CString::new(path.unwrap_or_default()).unwrap_or_default();
            if played {
                *lock(&f.device) = default_speaker().unwrap_or_default();
            }
            let handle = unsafe { mvc_open(if played { 3 } else { 1 }, key.as_ptr(), 0, 0, 0, false, true) };
            if handle.is_null() {
                f.line.close(Err(denied(if played {
                    PERMISSION
                } else {
                    "Allow microphone access in Privacy & Security and reconnect."
                })));
                return;
            }
            let input = Input(handle);
            while !f.line.stopping() {
                if !unsafe { mvc_next(input.0, Arc::as_ptr(&f) as *mut c_void, None, Some(sound)) } {
                    f.line.close(Err(lost()));
                    return;
                }
                std::thread::sleep(Duration::from_millis(3));
            }
            f.line.close(Ok(()));
        });
        feed
    }
}
pub(in crate::recording) mod monitor {
    use super::*;
    pub(in crate::recording) use crate::recording::platform::listening::Channel;
    #[derive(Default)]
    struct Shared {
        line: Line,
        channels: Mutex<Vec<Channel>>,
        playing: Mutex<String>,
    }
    pub(in crate::recording) struct Monitor(Arc<Shared>);
    impl Drop for Monitor {
        fn drop(&mut self) {
            self.0.line.stop()
        }
    }
    impl Monitor {
        pub fn start(path: Option<String>) -> Self {
            let inner = Arc::new(Shared::default());
            let shared = inner.clone();
            std::thread::spawn(move || shared.line.close(play(&shared, path)));
            Self(inner)
        }
        pub fn playing(&self) -> String {
            lock(&self.0.playing).clone()
        }
        pub fn set(&self, channels: Vec<Channel>) {
            *lock(&self.0.channels) = channels
        }
        pub fn failure(&self) -> Option<Failure> {
            self.0.line.failure()
        }
    }
    fn play(shared: &Shared, path: Option<String>) -> Result<(), Failure> {
        // Without a chosen output it moves along when headphones are plugged in or taken out.
        loop {
            let result = stream(shared, path.clone());
            let playing = lock(&shared.playing).clone();
            if path.is_some() || shared.line.stopping() || audio::default_speaker().is_none_or(|now| now == playing) {
                return result;
            }
        }
    }
    fn stream(shared: &Shared, path: Option<String>) -> Result<(), Failure> {
        let follows = path.is_none();
        let device = path.or_else(audio::default_speaker);
        *lock(&shared.playing) = device.clone().unwrap_or_default();
        let key = device.and_then(|s| CString::new(s).ok());
        let output = unsafe { mvc_output(key.as_ref().map_or(std::ptr::null(), |k| k.as_ptr())) };
        if output.is_null() {
            return Err(unavailable("Audio output"));
        }
        let mut mix = Mix::default();
        let mut block = [[0.0; 2]; 480];
        let mut pending = false;
        let mut result = Ok(());
        let mut checked = std::time::Instant::now();
        while !shared.line.stopping() {
            if follows && checked.elapsed() > Duration::from_secs(1) {
                checked = std::time::Instant::now();
                if audio::default_speaker().is_some_and(|now| now != *lock(&shared.playing)) {
                    break;
                }
            }
            if !pending {
                mix.fill(&lock(&shared.channels), now(), &mut block)
            }
            // SAFETY: each call copies exactly 480 stereo frames to an available AudioQueue buffer.
            match unsafe { mvc_write(output, block.as_ptr().cast()) } {
                0 => {
                    pending = true;
                    std::thread::sleep(Duration::from_millis(2))
                }
                1 => pending = false,
                _ => {
                    result = Err(lost());
                    break;
                }
            }
        }
        unsafe { mvc_dispose(output) }
        result
    }
}

type Done = Box<dyn FnOnce(Option<Vec<u8>>)>;
/// The window as its own web view draws it, so nothing else on the screen is in it.
pub(in crate::recording) fn own_window(view: tauri::webview::PlatformWebview, done: impl FnOnce(Option<Vec<u8>>) + 'static) {
    unsafe extern "C" fn drawn(context: *mut c_void, bytes: *const u8, length: usize) {
        // SAFETY: the context is the box made below, and the bridge calls this exactly once.
        let done = Box::from_raw(context.cast::<Done>());
        // SAFETY: the bytes are the finished picture, which lives until this returns.
        done((!bytes.is_null() && length > 0).then(|| std::slice::from_raw_parts(bytes, length).to_vec()));
    }
    let context = Box::into_raw(Box::new(Box::new(done) as Done));
    // SAFETY: runs on the main thread with a live web view.
    unsafe { mvc_snapshot(view.inner().cast(), context.cast(), drawn) }
}
