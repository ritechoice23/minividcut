//! Linux capture. GStreamer loads the installed source plugins on demand. The
//! portal owns the selection and grants access to just the chosen PipeWire node.
use super::{controls::Controls, v4l2::Driver, x11, *};
use crate::recording::{
    clock::{now, SECOND},
    compositor::Frame,
    feed::{lock, Line},
    platform::{listening::Mix, modes},
};
use gst::prelude::*;
use gst_video::prelude::*;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Mutex,
    },
    time::Duration,
};

fn has(name: &str) -> bool {
    gst::init().is_ok() && gst::ElementFactory::find(name).is_some()
}
fn failed(message: &str) -> Failure {
    Failure {
        reason: Reason::Failed,
        message: message.into(),
    }
}
fn device_failure(what: &str) -> Failure {
    failed(&format!(
        "Could not open {what}. Check permissions, close other capture apps and refresh devices."
    ))
}

pub(in crate::recording) mod devices {
    use super::*;
    pub(in crate::recording) fn privacy(_camera: bool) -> &'static str {
        ""
    }
    pub(in crate::recording) fn capabilities() -> crate::recording::devices::Capabilities {
        let pulse = has("pulsesrc");
        crate::recording::devices::Capabilities {
            camera: has("v4l2src"),
            microphone: pulse,
            screen: screen_supported(),
            system_audio: pulse,
            monitoring: has("pulsesink"),
            phone: true,
            screen_controls: false,
            chosen_windows: screen::windows_can_be_chosen(),
            privacy_settings: false,
            global_keys: super::shortcuts::available(),
        }
    }
    pub(in crate::recording) fn screen_supported() -> bool {
        has("pipewiresrc")
    }
    fn list(class: &str, factory: &str) -> Vec<SpeakerFound> {
        if !has(factory) {
            return vec![];
        }
        let probe = gst::DeviceMonitor::new();
        if probe.add_filter(Some(class), None).is_none() || probe.start().is_err() {
            return vec![];
        }
        let mut out = vec![];
        for device in probe.devices() {
            let Ok(element) = device.create_element(None) else { continue };
            if !element.factory().is_some_and(|f| f.name() == factory) {
                continue;
            }
            let Some(key) = element.property::<Option<String>>("device") else {
                continue;
            };
            if key.ends_with(".monitor") {
                continue;
            }
            let default = device
                .properties()
                .and_then(|p| p.get::<bool>("is-default").ok())
                .unwrap_or(false);
            out.push(SpeakerFound {
                wireless: key.starts_with("bluez"),
                key,
                label: device.display_name().to_string(),
                default,
            });
        }
        probe.stop();
        out
    }
    fn inputs(class: &str, factory: &str) -> Result<Vec<Found>, String> {
        Ok(list(class, factory)
            .into_iter()
            .map(|d| Found {
                key: d.key,
                label: d.label,
            })
            .collect())
    }
    pub(in crate::recording) fn cameras() -> Result<Vec<Found>, String> {
        inputs("Video/Source", "v4l2src")
    }
    pub(in crate::recording) fn microphones() -> Result<Vec<Found>, String> {
        inputs("Audio/Source", "pulsesrc")
    }
    pub(in crate::recording) fn speakers() -> Result<Vec<SpeakerFound>, String> {
        Ok(list("Audio/Sink", "pulsesink"))
    }
}

struct Pipeline(gst::Pipeline);
impl Drop for Pipeline {
    fn drop(&mut self) {
        let _ = self.0.set_state(gst::State::Null);
    }
}
impl Pipeline {
    fn new(description: &str) -> Result<Self, Failure> {
        let missing = || failed("Install GStreamer base and good plugins, then reopen MiniVidCut.");
        gst::init().map_err(|_| missing())?;
        Ok(Self(
            gst::parse::launch(description)
                .map_err(|_| missing())?
                .downcast()
                .map_err(|_| missing())?,
        ))
    }
    fn element(&self, name: &str) -> Result<gst::Element, Failure> {
        self.0.by_name(name).ok_or_else(|| unavailable(name))
    }
    fn play(&self, what: &str) -> Result<(), Failure> {
        self.0
            .set_state(gst::State::Playing)
            .map(|_| ())
            .map_err(|_| device_failure(what))
    }
    fn check(&self, what: &str) -> Result<(), Failure> {
        if let Some(bus) = self.0.bus() {
            if let Some(msg) = bus.pop_filtered(&[gst::MessageType::Error, gst::MessageType::Eos]) {
                if let gst::MessageView::Error(e) = msg.view() {
                    let message = e.error().to_string().to_lowercase();
                    if message.contains("busy") {
                        return Err(Failure {
                            reason: Reason::Busy,
                            message: format!("Another app is using {what}."),
                        });
                    }
                    if message.contains("permission") || message.contains("denied") {
                        return Err(Failure {
                            reason: Reason::Denied,
                            message: format!("Allow MiniVidCut to access {what}, then reconnect."),
                        });
                    }
                }
                return Err(device_failure(what));
            }
        }
        Ok(())
    }
    fn receive(
        &self,
        what: &str,
        line: &Line,
        until: &AtomicBool,
        mut give: impl FnMut(&gst::Sample, i64) -> Result<(), Failure>,
    ) -> Result<(), Failure> {
        let sink = self
            .element("frames")?
            .downcast::<gst_app::AppSink>()
            .map_err(|_| unavailable(what))?;
        self.play(what)?;
        while !line.stopping() && !until.load(Relaxed) {
            if let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_mseconds(60)) {
                let lag = self
                    .0
                    .current_running_time()
                    .zip(sample.buffer().and_then(|b| b.pts()))
                    .map(|(running, pts)| running.nseconds().saturating_sub(pts.nseconds()) / 100)
                    .unwrap_or(0);
                give(&sample, now() - lag.min(5 * SECOND as u64) as i64)?;
            } else {
                self.check(what)?;
            }
        }
        Ok(())
    }
}

fn video(
    feed: &VideoFeed,
    source: &str,
    what: &str,
    rate: Option<f64>,
    controls: Option<&Controls<Driver>>,
    configure: impl FnOnce(gst::Element) -> Result<(), Failure>,
) -> Result<(), Failure> {
    let pipe=Pipeline::new(&format!("{source} ! queue max-size-buffers=2 leaky=downstream ! videoconvert ! video/x-raw,format=NV12 ! appsink name=frames sync=false max-buffers=2 drop=true"))?;
    configure(pipe.element("input")?)?;
    let invalid = || failed("The selected source did not return a supported picture.");
    pipe.receive(what, &feed.line, &AtomicBool::new(false), |sample, time| {
        if let Some(controls) = controls {
            controls.tend(feed);
        }
        let info = gst_video::VideoInfo::from_caps(sample.caps().ok_or_else(invalid)?).map_err(|_| invalid())?;
        let image = gst_video::VideoFrameRef::from_buffer_ref_readable(sample.buffer().ok_or_else(invalid)?, &info)
            .map_err(|_| invalid())?;
        let (width, height) = (info.width() as usize & !1, info.height() as usize & !1);
        if width == 0 || height == 0 || width.max(height) > 8192 {
            return Err(invalid());
        }
        let mut data = feed.buffer();
        data.clear();
        for (plane, rows) in [(0, height), (1, height / 2)] {
            let stride = image.plane_stride()[plane] as usize;
            let bytes = image.plane_data(plane as u32).map_err(|_| invalid())?;
            if stride < width || bytes.len() / stride < rows {
                return Err(invalid());
            }
            for row in bytes.chunks_exact(stride).take(rows) {
                data.extend_from_slice(&row[..width]);
            }
        }
        if feed.frame(None).is_none_or(|f| (f.width, f.height) != (width, height)) {
            *lock(&feed.mode) = match rate {
                Some(rate) => format!("{width} × {height} · {rate:.0} fps"),
                None => format!("{width} × {height}"),
            }
        }
        feed.push(Frame {
            width,
            height,
            data,
            time,
            // What the picture says it is. Webcams mostly use the older colours whatever their size, and
            // compressed ones the full range of levels.
            bt709: info.colorimetry().matrix() == gst_video::VideoColorMatrix::Bt709,
            full_range: info.colorimetry().range() == gst_video::VideoColorRange::Range0_255,
        });
        Ok(())
    })
}
pub(in crate::recording) mod camera {
    use super::*;
    /// Pictures no taller than `target` are preferred, at `fps` when the camera can.
    pub(in crate::recording) fn open(path: String, target: u32, fps: u32) -> Arc<VideoFeed> {
        let feed = VideoFeed::new(true);
        let f = feed.clone();
        std::thread::spawn(move || {
            let chosen = offered(&path).and_then(|caps| choose(&caps, target, fps));
            // A camera that will not say what it offers is opened the way it likes.
            let (source, rate) = chosen.map_or(("v4l2src name=input".to_string(), None), |(source, rate)| (source, Some(rate)));
            let controls = Driver::open(&path).map(Controls::new);
            *lock(&f.controls) = controls.as_ref().map(Controls::list).unwrap_or_default();
            f.line.close(video(&f, &source, "the camera", rate, controls.as_ref(), |el| {
                el.set_property("device", path);
                Ok(())
            }))
        });
        feed
    }

    /// Everything the camera offers. It is let go again before it is opened for real.
    fn offered(path: &str) -> Option<gst::Caps> {
        gst::init().ok()?;
        let camera = gst::ElementFactory::make("v4l2src").property("device", path).build().ok()?;
        let caps = camera.set_state(gst::State::Ready).ok().and_then(|_| Some(camera.static_pad("src")?.query_caps(None)));
        let _ = camera.set_state(gst::State::Null);
        caps
    }

    /// The frame rate nearest to `fps` out of one rate, a list or a range.
    fn nearest(rates: &gst::glib::SendValue, fps: u32) -> Option<gst::Fraction> {
        let speed = |rate: &gst::Fraction| f64::from(rate.numer()) / f64::from(rate.denom());
        if let Ok(rate) = rates.get::<gst::Fraction>() {
            return Some(rate);
        }
        if let Ok(range) = rates.get::<gst::FractionRange>() {
            let wanted = gst::Fraction::new(fps as i32, 1);
            return Some(if wanted < range.min() { range.min() } else if wanted > range.max() { range.max() } else { wanted });
        }
        let list = rates.get::<gst::List>().ok()?;
        let near = |rate: &gst::Fraction| (speed(rate) - f64::from(fps)).abs();
        list.iter().filter_map(|rate| rate.get::<gst::Fraction>().ok()).min_by(|a, b| near(a).total_cmp(&near(b)))
    }

    /// The start of a pipeline that asks the camera for its best picture, and how fast that is.
    /// Left to itself it would send uncompressed pictures only, which most webcams manage five
    /// times a second at full size. The smooth ones are compressed.
    pub(super) fn choose(caps: &gst::Caps, target: u32, fps: u32) -> Option<(String, f64)> {
        let mut found = Vec::new();
        let mut asks = Vec::new();
        for offer in caps.iter() {
            let compressed = offer.name() == "image/jpeg";
            if !(offer.name() == "video/x-raw" || compressed && has("jpegdec")) {
                continue;
            }
            let (Ok(width), Ok(height), Ok(rates)) = (offer.get::<i32>("width"), offer.get::<i32>("height"), offer.value("framerate")) else { continue };
            let Some(rate) = nearest(rates, fps).filter(|rate| rate.numer() > 0) else { continue };
            // Infrared and depth sensors send grey pictures, which are never what someone wants to record.
            if width < 160 || height < 120 || offer.get::<&str>("format").is_ok_and(|format| format.starts_with("GRAY")) {
                continue;
            }
            found.push(modes::Mode {
                index: asks.len() as u32,
                width: width as u32,
                height: height as u32,
                rate: f64::from(rate.numer()) / f64::from(rate.denom()),
                compressed,
            });
            let kind = if compressed { "image/jpeg".to_string() } else { offer.get::<&str>("format").map_or("video/x-raw".into(), |format| format!("video/x-raw,format={format}")) };
            let decode = if compressed { " ! jpegdec" } else { "" };
            asks.push(format!("v4l2src name=input ! {kind},width={width},height={height},framerate={}/{}{decode}", rate.numer(), rate.denom()));
        }
        let mode = modes::best(&found, target, fps)?;
        Some((asks.swap_remove(mode.index as usize), mode.rate))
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
            if !played {
                *lock(&f.device) = path.clone().unwrap_or_default();
                return f.line.close(capture(&f, path.as_deref(), false, &AtomicBool::new(false)));
            }
            // System audio follows the desktop when headphones are plugged in or another output is chosen.
            let follows = path.is_none();
            loop {
                let device = path.clone().or_else(default_speaker);
                *lock(&f.device) = device.clone().unwrap_or_default();
                let name = device.as_ref().map_or_else(|| "@DEFAULT_MONITOR@".into(), |s| format!("{s}.monitor"));
                let (moved, ended) = (AtomicBool::new(false), AtomicBool::new(false));
                let result = std::thread::scope(|scope| {
                    let (ended, moved, feed) = (&ended, &moved, &f);
                    if follows {
                        // Asking takes a moment, so it is not done between two pieces of sound.
                        scope.spawn(move || {
                            while !ended.load(Relaxed) && !moved.load(Relaxed) {
                                for _ in 0..20 {
                                    if ended.load(Relaxed) { return }
                                    std::thread::sleep(Duration::from_millis(50));
                                }
                                if default_speaker().is_some_and(|now| Some(now) != device) {
                                    moved.store(true, Relaxed);
                                }
                            }
                        });
                    }
                    let result = capture(feed, Some(&name), true, moved);
                    ended.store(true, Relaxed);
                    result
                });
                // An output that was unplugged ends the capture before the desktop names the next one.
                let next = moved.load(Relaxed) || follows && result.is_err() && default_speaker().is_some_and(|now| now != *lock(&f.device));
                if f.line.stopping() || !next {
                    return f.line.close(result);
                }
            }
        });
        feed
    }
    fn capture(feed: &AudioFeed, device: Option<&str>, played: bool, until: &AtomicBool) -> Result<(), Failure> {
        let pipe=Pipeline::new("pulsesrc name=input buffer-time=40000 latency-time=10000 ! audioconvert ! audioresample ! audio/x-raw,rate=48000,format=F32LE,channels=2,layout=interleaved ! appsink name=frames sync=false max-buffers=8 drop=true")?;
        if let Some(device) = device {
            pipe.element("input")?.set_property("device", device)
        }
        let mut samples = Vec::new();
        pipe.receive(
            if played { "system audio" } else { "the microphone" },
            &feed.line,
            until,
            |sample, time| {
                let data = sample
                    .buffer()
                    .ok_or_else(|| unavailable("Audio"))?
                    .map_readable()
                    .map_err(|_| unavailable("Audio"))?;
                samples.clear();
                samples.extend(data.chunks_exact(8).map(|b| {
                    [
                        f32::from_le_bytes(b[..4].try_into().unwrap()),
                        f32::from_le_bytes(b[4..].try_into().unwrap()),
                    ]
                }));
                feed.push(time, &samples);
                Ok(())
            },
        )
    }
}
pub(in crate::recording) mod screen {
    use super::*;
    use ashpd::desktop::{
        screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType},
        Session,
    };
    use crate::recording::platform::{Following, WindowFound};
    use std::os::fd::{AsRawFd, OwnedFd};
    /// What the person allowed in the desktop's chooser. It ends when the last of its pictures goes.
    struct Grant {
        session: Arc<Session<Screencast>>,
        proxy: Screencast,
    }
    impl Drop for Grant {
        fn drop(&mut self) {
            let session = self.session.clone();
            tauri::async_runtime::spawn(async move {
                let _ = session.close().await;
            });
        }
    }
    #[derive(Clone)]
    pub(in crate::recording) struct Target(What);
    #[derive(Clone)]
    enum What {
        Portal { grant: Arc<Grant>, node: u32, display: bool },
        Window(u32),
    }
    pub(in crate::recording) fn is_display(item: &Target) -> bool {
        matches!(item.0, What::Portal { display: true, .. })
    }
    /// The desktop's own chooser. With `many` it lets several windows be ticked at once, on desktops that can.
    pub(in crate::recording) async fn select(
        _: tauri::AppHandle,
        _: &tauri::WebviewWindow,
        many: bool,
    ) -> Result<Vec<(Target, String)>, String> {
        if !devices::screen_supported() {
            return Err("Install the GStreamer PipeWire plugin to share a screen.".into());
        }
        let missing = |_| "Start PipeWire and the desktop screen-sharing portal, then try again.".to_string();
        let proxy = Screencast::new().await.map_err(missing)?;
        let session = proxy.create_session(Default::default()).await.map_err(missing)?;
        proxy
            .select_sources(
                &session,
                SelectSourcesOptions::default()
                    .set_cursor_mode(CursorMode::Embedded)
                    .set_sources(SourceType::Monitor | SourceType::Window)
                    .set_multiple(many),
            )
            .await
            .map_err(missing)?
            .response()
            .map_err(missing)?;
        let response = proxy
            .start(&session, None, Default::default())
            .await
            .map_err(missing)?
            .response()
            .map_err(|_| "Screen sharing was cancelled or denied.".to_string())?;
        let grant = Arc::new(Grant { session: Arc::new(session), proxy });
        Ok(response
            .streams()
            .iter()
            .map(|stream| {
                let display = matches!(stream.source_type(), Some(SourceType::Monitor));
                let what = What::Portal { grant: grant.clone(), node: stream.pipe_wire_node_id(), display };
                (Target(what), if display { "Display" } else { "Window" }.into())
            })
            .collect())
    }
    /// Only an X11 desktop lets an app list windows and see which is in front. On Wayland several
    /// are ticked in the desktop's chooser.
    pub(super) fn windows_can_be_chosen() -> bool {
        super::super::shortcuts::x11() && has("appsrc") && x11::Desktop::open().is_some()
    }
    fn desktop() -> Result<x11::Desktop, String> {
        x11::Desktop::open().filter(|_| super::super::shortcuts::x11()).ok_or_else(|| "Choosing windows here needs an X11 desktop. Use Screen or window instead, where several can be ticked.".into())
    }
    const CLOSED: &str = "That window was closed or can no longer be shared. Refresh the list and tick it again.";
    pub(in crate::recording) fn shareable() -> Result<Vec<WindowFound>, String> {
        Ok(desktop()?.windows(true).into_iter().map(|(_, window)| window).collect())
    }
    pub(in crate::recording) fn window(key: &str) -> Result<(Target, String), String> {
        let id = x11::number(key).ok_or(CLOSED)?;
        let (_, found) = desktop()?.windows(false).into_iter().find(|(window, _)| *window == id).ok_or(CLOSED)?;
        Ok((Target(What::Window(id)), found.title))
    }
    pub(in crate::recording) fn minimized(key: &str) -> bool {
        x11::number(key).is_some_and(|id| desktop().is_ok_and(|desktop| desktop.minimized(id)))
    }
    /// Reports each window that comes to the front, as `(key, ours)`, until dropped.
    pub(in crate::recording) fn follow(changed: Box<dyn Fn(String, bool) + Send>) -> Result<Following, String> {
        let desktop = desktop()?;
        let stop = Arc::new(AtomicBool::new(false));
        let watching = stop.clone();
        let worker = std::thread::Builder::new()
            .name("recording-focus".into())
            .spawn(move || {
                let mut last = None;
                while !watching.load(Relaxed) {
                    let front = desktop.front();
                    if let Some((window, ours)) = front.filter(|_| front != last) {
                        changed(x11::key(window), ours);
                        last = front;
                    }
                    std::thread::sleep(Duration::from_millis(150));
                }
            })
            .map_err(|_| "MiniVidCut could not watch which window is in front, so the picture cannot follow it.".to_string())?;
        Ok(Following::new(move || {
            stop.store(true, Relaxed);
            let _ = worker.join();
        }))
    }
    pub(in crate::recording) fn open(item: Target, fps: u32, cursor: bool, _: bool) -> Arc<VideoFeed> {
        let feed = VideoFeed::new(false);
        feed.cursor.store(cursor, Relaxed);
        let f = feed.clone();
        std::thread::spawn(move || {
            let result = match item.0 {
                What::Portal { grant, node, .. } => {
                    let remote: Result<OwnedFd, _> = tauri::async_runtime::block_on(grant.proxy.open_pipe_wire_remote(grant.session.as_ref(), Default::default()));
                    remote.map_err(|_| failed("Choose the window or screen again to resume sharing.")).and_then(|fd| {
                        video(&f, "pipewiresrc name=input", "screen sharing", None, None, |el| {
                            el.set_property("fd", fd.as_raw_fd());
                            el.set_property("path", node.to_string());
                            Ok(())
                        })
                    })
                }
                What::Window(id) => watch(&f, id, fps),
            };
            f.line.close(result);
        });
        feed
    }

    /// Reads one window as often as the recording wants a picture. While it is minimized its last one stays.
    fn watch(feed: &VideoFeed, id: u32, fps: u32) -> Result<(), Failure> {
        let gone = || Failure { reason: Reason::Lost, message: "That window was closed.".into() };
        let mut window = x11::Capture::new(id).map_err(|_| gone())?;
        let ended = AtomicBool::new(false);
        let result = std::thread::scope(|scope| {
            let result = video(feed, "appsrc name=input is-live=true format=time do-timestamp=true", "that window", None, None, |el| {
                let input = el.downcast::<gst_app::AppSrc>().map_err(|_| unavailable("Window sharing"))?;
                let ended = &ended;
                scope.spawn(move || {
                    let step = Duration::from_secs(1) / fps.max(1);
                    let (mut size, mut due) = ((0, 0), std::time::Instant::now());
                    while !feed.line.stopping() && !ended.load(Relaxed) {
                        let mut pixels = Vec::new();
                        match window.next(feed.cursor.load(Relaxed), &mut pixels) {
                            Ok(Some(now)) if now.0 > 1 && now.1 > 1 => {
                                if now != size {
                                    size = now;
                                    let caps = gst::Caps::builder("video/x-raw").field("format", "BGRx").field("width", now.0 as i32).field("height", now.1 as i32).field("framerate", gst::Fraction::new(0, 1)).build();
                                    input.set_caps(Some(&caps));
                                }
                                if input.push_buffer(gst::Buffer::from_mut_slice(pixels)).is_err() { return }
                            }
                            Ok(_) => {}
                            Err(_) => {
                                let _ = input.end_of_stream();
                                return;
                            }
                        }
                        due += step;
                        match due.checked_duration_since(std::time::Instant::now()) {
                            Some(wait) => std::thread::sleep(wait),
                            None => due = std::time::Instant::now(),
                        }
                    }
                });
                Ok(())
            });
            ended.store(true, Relaxed);
            result
        });
        result.map_err(|_| gone())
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
        let pipe=Pipeline::new("appsrc name=input is-live=true format=time do-timestamp=true ! audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved ! audioconvert ! audioresample ! pulsesink name=output sync=false buffer-time=40000")?;
        let sink = pipe.element("output")?;
        if let Some(name) = path.as_ref() {
            sink.set_property("device", name);
        }
        *lock(&shared.playing) = path.or_else(audio::default_speaker).unwrap_or_default();
        let src = pipe
            .element("input")?
            .downcast::<gst_app::AppSrc>()
            .map_err(|_| unavailable("Monitoring"))?;
        pipe.play("headphones")?;
        let mut mix = Mix::default();
        let mut block = [[0.0; 2]; 480];
        while !shared.line.stopping() {
            pipe.check("headphones")?;
            if src.current_level_bytes() < 7680 {
                mix.fill(&lock(&shared.channels), now(), &mut block);
                let data: Vec<u8> = block.iter().flatten().flat_map(|v| v.clamp(-1., 1.).to_le_bytes()).collect();
                src.push_buffer(gst::Buffer::from_mut_slice(data))
                    .map_err(|_| device_failure("headphones"))?;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Ok(())
    }
}
/// The window as its own web view draws it, so nothing else on the screen is in it.
pub(in crate::recording) fn own_window(view: tauri::webview::PlatformWebview, done: impl FnOnce(Option<Vec<u8>>) + 'static) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    view.inner().snapshot(SnapshotRegion::Visible, SnapshotOptions::empty(), None::<&webkit2gtk::gio::Cancellable>, move |picture| {
        done(picture.ok().and_then(jpeg))
    });
}

/// At most 1600 wide, which is enough to read.
fn jpeg(picture: cairo::Surface) -> Option<Vec<u8>> {
    let picture = cairo::ImageSurface::try_from(picture).ok()?;
    let (width, height) = (picture.width(), picture.height());
    if width < 8 || height < 8 {
        return None;
    }
    let scale = (1600.0 / f64::from(width)).min(1.0);
    let (small_w, small_h) = ((f64::from(width) * scale) as i32, ((f64::from(height) * scale) as i32).max(2));
    let mut small = cairo::ImageSurface::create(cairo::Format::Rgb24, small_w, small_h).ok()?;
    let ink = cairo::Context::new(&small).ok()?;
    ink.scale(scale, scale);
    ink.set_source_surface(&picture, 0.0, 0.0).ok()?;
    ink.paint().ok()?;
    drop(ink);
    // Each row of 32-bit pixels is exactly as long as the picture is wide.
    let pixels = small.data().ok()?;
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, 80).encode(&pixels, small_w as u16, small_h as u16, jpeg_encoder::ColorType::Bgra).ok()?;
    Some(out)
}

#[test]
fn live_source_converts_strided_video_and_stops() {
    let feed = VideoFeed::new(true);
    let source = feed.clone();
    let thread = std::thread::spawn(move || video(&source, "videotestsrc name=input is-live=true", "fixture", None, None, |_| Ok(())));
    let start = std::time::Instant::now();
    while feed.frame(None).is_none() && !thread.is_finished() && start.elapsed().as_secs() < 5 {
        std::thread::sleep(Duration::from_millis(10))
    }
    feed.line.stop();
    thread.join().unwrap().unwrap();
    let frame = feed.frame(None).unwrap();
    assert_eq!(frame.data.len(), frame.width * frame.height * 3 / 2);
}

#[test]
fn webcams_are_asked_for_smooth_pictures() {
    use std::str::FromStr;
    gst::init().unwrap();
    // What a common USB webcam offers: full size is only smooth when compressed.
    let caps = gst::Caps::from_str(
        "video/x-raw,format=YUY2,width=1920,height=1080,framerate=5/1; \
         video/x-raw,format=YUY2,width=640,height=480,framerate={(fraction)30/1,(fraction)15/1}; \
         image/jpeg,width=1920,height=1080,framerate={(fraction)60/1,(fraction)30/1,(fraction)5/1}; \
         image/jpeg,width=1280,height=720,framerate=[1/1,120/1]; \
         video/x-raw,format=GRAY8,width=1920,height=1080,framerate=30/1",
    )
    .unwrap();
    let ask = |target, fps| camera::choose(&caps, target, fps).unwrap();
    assert_eq!(ask(1080, 30), ("v4l2src name=input ! image/jpeg,width=1920,height=1080,framerate=30/1 ! jpegdec".into(), 30.0));
    assert_eq!(ask(1080, 60).1, 60.0);
    assert_eq!(ask(720, 30).0, "v4l2src name=input ! image/jpeg,width=1280,height=720,framerate=30/1 ! jpegdec");
    assert_eq!(ask(480, 30).0, "v4l2src name=input ! video/x-raw,format=YUY2,width=640,height=480,framerate=30/1");
    assert!(camera::choose(&gst::Caps::new_empty(), 1080, 30).is_none());
}

/// Compressed webcams use every level from 0 to 255. Read as video levels, they came out too harsh.
#[test]
fn compressed_pictures_keep_their_levels_and_colours() {
    let shown = |source: &'static str| {
        let feed = VideoFeed::new(true);
        let ours = feed.clone();
        let thread = std::thread::spawn(move || video(&ours, source, "fixture", Some(30.0), None, |_| Ok(())));
        let start = std::time::Instant::now();
        while feed.frame(None).is_none() && !thread.is_finished() && start.elapsed().as_secs() < 5 {
            std::thread::sleep(Duration::from_millis(10))
        }
        feed.line.stop();
        thread.join().unwrap().unwrap();
        assert!(lock(&feed.mode).ends_with("30 fps"));
        feed.frame(None).unwrap()
    };
    let webcam = shown("videotestsrc name=input is-live=true pattern=white ! video/x-raw,format=I420,width=1280,height=720 ! jpegenc ! jpegdec");
    assert!(webcam.full_range && !webcam.bt709, "a JPEG is full range in the older colours at any size");
    let screen = shown("videotestsrc name=input is-live=true pattern=white ! video/x-raw,format=BGRx,width=1280,height=720");
    assert!(screen.bt709 && !screen.full_range);
}

#[test]
#[ignore = "needs the mvc_ci and mvc_ci2 PulseAudio null sinks, and changes the default one"]
fn system_audio_follows_the_default_output() {
    let choose = |sink: &str| assert!(std::process::Command::new("pactl").args(["set-default-sink", sink]).status().unwrap().success());
    choose("mvc_ci");
    let feed = audio::listen(None, true);
    let reaches = |sink: &str| (0..100).any(|_| { std::thread::sleep(Duration::from_millis(100)); *lock(&feed.device) == sink });
    assert!(reaches("mvc_ci"));
    std::thread::sleep(Duration::from_millis(500));
    choose("mvc_ci2");
    let followed = reaches("mvc_ci2");
    std::thread::sleep(Duration::from_millis(500));
    let failure = feed.line.failure();
    feed.line.stop();
    choose("mvc_ci");
    assert!(followed && failure.is_none(), "{failure:?}");
}

#[test]
#[ignore = "CI creates the mvc_ci PulseAudio null sink"]
fn virtual_output_round_trip() {
    let feed = audio::listen(Some("mvc_ci".into()), true);
    let output = monitor::Monitor::start(Some("mvc_ci".into()));
    let mic = Arc::new(AudioFeed {
        steady: true,
        ..Default::default()
    });
    output.set(vec![monitor::Channel {
        id: "test".into(),
        feed: mic.clone(),
        gain: 1.0,
        delay: 0,
    }]);
    let mut samples = [[0.0; 2]; 480];
    let mut heard = false;
    for _ in 0..800 {
        mic.push(now(), &[[0.25; 2]; 480]);
        std::thread::sleep(Duration::from_millis(10));
        let mut ring = lock(&feed.ring);
        if let Some(end) = ring.end() {
            ring.read(end - SECOND / 100, &mut samples);
            if samples.iter().any(|v| v[0].abs() > 0.01) {
                heard = true;
                break;
            }
        }
        if feed.line.failure().is_some() || output.failure().is_some() {
            break;
        }
    }
    feed.line.stop();
    assert!(heard, "capture {:?}, output {:?}", feed.line.failure(), output.failure());
}

#[test]
#[ignore = "requires the Linux vivid virtual camera"]
fn virtual_camera_frames() {
    let path = std::env::var("MVC_VIVID").unwrap();
    assert!(devices::cameras().unwrap().iter().any(|c| c.key == path));
    let feed = camera::open(path, 720, 30);
    let start = std::time::Instant::now();
    while feed.frame(None).is_none() && feed.line.failure().is_none() && start.elapsed().as_secs() < 8 {
        std::thread::sleep(Duration::from_millis(20));
    }
    let frame = feed.frame(None);
    feed.line.stop();
    assert!(frame.is_some(), "{:?}", feed.line.failure());
    assert!(feed.line.wait(Duration::from_secs(3)));
}

#[test]
#[ignore = "needs an X11 desktop with a window manager and xterm"]
fn a_chosen_window_becomes_a_source_until_it_closes() {
    let mut term = std::process::Command::new("xterm").args(["-bg", "#ff0000", "-T", "MVC source", "-e", "sleep 60"]).spawn().unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    let key = screen::shareable().unwrap().into_iter().find(|found| found.title == "MVC source").unwrap().key;
    let feed = screen::open(screen::window(&key).unwrap().0, 30, true, false);
    let start = std::time::Instant::now();
    while feed.frame(None).is_none() && feed.line.failure().is_none() && start.elapsed().as_secs() < 5 {
        std::thread::sleep(Duration::from_millis(10));
    }
    let frame = feed.frame(None).expect("a picture");
    // Red in the middle: its brightness is 63 in HD colour and 82 in the older one.
    let middle = frame.data[frame.height / 2 * frame.width + frame.width / 2];
    assert!((55..=90).contains(&middle), "{middle}");
    term.kill().unwrap();
    term.wait().unwrap();
    std::thread::sleep(Duration::from_millis(1000));
    assert_eq!(feed.line.failure().map(|failure| failure.message), Some("That window was closed.".to_string()));
}
