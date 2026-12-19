//! Linux capture. GStreamer loads the installed source plugins on demand. The
//! portal owns the selection and grants access to just the chosen PipeWire node.
use super::*;
use crate::recording::{
    clock::{now, SECOND},
    compositor::Frame,
    feed::{lock, Line},
    platform::listening::Mix,
};
use gst::prelude::*;
use gst_video::prelude::*;
use std::{sync::Mutex, time::Duration};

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
            chosen_windows: false,
            privacy_settings: false,
            global_keys: false,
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
        mut give: impl FnMut(&gst::Sample, i64) -> Result<(), Failure>,
    ) -> Result<(), Failure> {
        let sink = self
            .element("frames")?
            .downcast::<gst_app::AppSink>()
            .map_err(|_| unavailable(what))?;
        self.play(what)?;
        while !line.stopping() {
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
    configure: impl FnOnce(gst::Element) -> Result<(), Failure>,
) -> Result<(), Failure> {
    let pipe=Pipeline::new(&format!("{source} name=input ! queue max-size-buffers=2 leaky=downstream ! videoconvert ! video/x-raw,format=NV12 ! appsink name=frames sync=false max-buffers=2 drop=true"))?;
    configure(pipe.element("input")?)?;
    let invalid = || failed("The selected source did not return a supported picture.");
    pipe.receive(what, &feed.line, |sample, time| {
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
            *lock(&feed.mode) = format!("{width} × {height}")
        }
        feed.push(Frame {
            width,
            height,
            data,
            time,
            bt709: height >= 720,
            full_range: false,
        });
        Ok(())
    })
}
pub(in crate::recording) mod camera {
    use super::*;
    pub(in crate::recording) fn open(path: String, _: u32, _: u32) -> Arc<VideoFeed> {
        let feed = VideoFeed::new(true);
        let f = feed.clone();
        std::thread::spawn(move || {
            f.line.close(video(&f, "v4l2src", "the camera", |el| {
                el.set_property("device", path);
                Ok(())
            }))
        });
        feed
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
            let device = if played { path.or_else(default_speaker) } else { path };
            *lock(&f.device) = device.clone().unwrap_or_default();
            let name = if played {
                Some(device.map_or_else(|| "@DEFAULT_MONITOR@".into(), |s| format!("{s}.monitor")))
            } else {
                device
            };
            f.line.close(capture(&f, name.as_deref(), played));
        });
        feed
    }
    fn capture(feed: &AudioFeed, device: Option<&str>, played: bool) -> Result<(), Failure> {
        let pipe=Pipeline::new("pulsesrc name=input buffer-time=40000 latency-time=10000 ! audioconvert ! audioresample ! audio/x-raw,rate=48000,format=F32LE,channels=2,layout=interleaved ! appsink name=frames sync=false max-buffers=8 drop=true")?;
        if let Some(device) = device {
            pipe.element("input")?.set_property("device", device)
        }
        let mut samples = Vec::new();
        pipe.receive(
            if played { "system audio" } else { "the microphone" },
            &feed.line,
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
    use std::os::fd::{AsRawFd, OwnedFd};
    pub(in crate::recording) struct Grant {
        session: Arc<Session<Screencast>>,
        proxy: Screencast,
        node: u32,
        display: bool,
    }
    impl Drop for Grant {
        fn drop(&mut self) {
            let session = self.session.clone();
            tauri::async_runtime::spawn(async move {
                let _ = session.close().await;
            });
        }
    }
    pub(in crate::recording) type Target = Arc<Grant>;
    pub(in crate::recording) fn is_display(item: &Target) -> bool {
        item.display
    }
    pub(in crate::recording) async fn select(
        _: tauri::AppHandle,
        _: &tauri::WebviewWindow,
    ) -> Result<Option<(Target, String)>, String> {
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
                    .set_multiple(false),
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
        let Some(stream) = response.streams().first() else {
            return Ok(None);
        };
        let display = matches!(stream.source_type(), Some(SourceType::Monitor));
        let name = if display { "Display" } else { "Window" };
        Ok(Some((
            Arc::new(Grant {
                session: Arc::new(session),
                proxy,
                node: stream.pipe_wire_node_id(),
                display,
            }),
            name.into(),
        )))
    }
    /// Windows mode comes to this system after Windows. Saying so beats a dead control.
    pub(in crate::recording) fn shareable() -> Result<Vec<crate::recording::platform::WindowFound>, String> {
        Err(LATER.into())
    }
    pub(in crate::recording) fn window(_: &str) -> Result<(Target, String), String> {
        Err(LATER.into())
    }
    pub(in crate::recording) fn minimized(_: &str) -> bool {
        false
    }
    pub(in crate::recording) fn follow(_: Box<dyn Fn(String, bool) + Send>) -> Result<crate::recording::platform::Following, String> {
        Err(LATER.into())
    }
    const LATER: &str = "Sharing several chosen windows is not available on this system yet. Share one window or a display instead.";
    pub(in crate::recording) fn open(item: Target, _: u32, _: bool, _: bool) -> Arc<VideoFeed> {
        let feed = VideoFeed::new(false);
        let f = feed.clone();
        std::thread::spawn(move || {
            let remote: Result<OwnedFd, _> =
                tauri::async_runtime::block_on(item.proxy.open_pipe_wire_remote(item.session.as_ref(), Default::default()));
            let result = remote
                .map_err(|_| failed("Choose the window or screen again to resume sharing."))
                .and_then(|fd| {
                    video(&f, "pipewiresrc", "screen sharing", |el| {
                        el.set_property("fd", fd.as_raw_fd());
                        el.set_property("path", item.node.to_string());
                        Ok(())
                    })
                });
            f.line.close(result);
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
#[test]
fn live_source_converts_strided_video_and_stops() {
    let feed = VideoFeed::new(true);
    let source = feed.clone();
    let thread = std::thread::spawn(move || video(&source, "videotestsrc is-live=true", "fixture", |_| Ok(())));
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
        clean: false,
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
