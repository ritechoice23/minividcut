//! Feeds composed frames and mixed sound to one FFmpeg encoder through private pipes.
//! All of them carry a constant rate, so FFmpeg derives timing from what it counts.
//!
//! The first audio pipe is the mix, and it is always there. Any others are single sounds
//! kept beside it on their own tracks, which is why every push must carry a block for each
//! one, silence included: the streams would otherwise drift apart.
use super::{clock::RATE, compositor::frame_bytes};
use crate::video::command;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Write,
    path::Path,
    process::Stdio,
    sync::{mpsc as results, Arc, Mutex},
    time::{Duration, Instant},
};
use windows::Win32::System::Threading::{ABOVE_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
    sync::mpsc,
};

/// Frames that may wait for the encoder: four seconds at 30 fps and at most 375 MB, used only
/// during a stall. Hardware encoders can take seconds to open on a busy computer, and one that
/// keeps up stalls now and then without falling behind for good.
const BACKLOG: usize = 120;
/// How long a full backlog may last before the take is ended.
const PATIENCE: Duration = Duration::from_millis(750);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Container {
    Mp4,
    Mkv,
}

impl Container {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
        }
    }
}

/// The exact picture format of a take. Nothing here changes once it has started.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub(crate) struct Profile {
    pub width: usize,
    pub height: usize,
    pub fps: u32,
    /// Video megabits per second.
    pub megabits: u32,
}

pub(super) const AUDIO_KILOBITS: u32 = 192;
/// Extra tracks are for working with, not for listening to, so they are given less.
const SPARE_KILOBITS: u32 = 128;

impl Profile {
    /// Checks a request against the combinations this version has been tested with.
    pub fn new(resolution: u32, portrait: bool, fps: u32, quality: &str) -> Result<Self, String> {
        let base = match quality {
            "standard" => 6.0,
            "high" => 12.0,
            "best" => 20.0,
            _ => return Err("Choose one of the listed qualities.".into()),
        };
        let (long, short, scale) = match resolution {
            720 => (1280, 720, 0.5),
            1080 => (1920, 1080, 1.0),
            2160 => (3840, 2160, 4.0),
            4320 => (7680, 4320, 12.0),
            _ => return Err("Choose one of the listed resolutions.".into()),
        };
        let rate = match fps {
            30 => 1.0,
            60 => 1.5,
            _ => return Err("Choose one of the listed frame rates.".into()),
        };
        let (width, height) = if portrait { (short, long) } else { (long, short) };
        Ok(Self { width, height, fps, megabits: (base * scale * rate) as u32 })
    }

    pub fn hevc(&self) -> bool {
        self.width.max(self.height) > 4096
    }

    pub fn bytes_per_second(&self) -> u64 {
        (u64::from(self.megabits) * 1_000_000 + u64::from(AUDIO_KILOBITS) * 1000) / 8
    }
}

const ENCODERS: [(&str, &[&str]); 8] = [
    ("h264_nvenc", &["-preset", "p4", "-rc", "vbr", "-no-scenecut", "1", "-forced-idr", "1"]),
    ("h264_qsv", &["-preset", "fast", "-forced_idr", "1"]),
    ("h264_amf", &["-quality", "balanced", "-rc", "vbr_peak", "-forced_idr", "1"]),
    ("libx264", &["-preset", "veryfast", "-tune", "zerolatency", "-sc_threshold", "0"]),
    ("libx264", &["-preset", "ultrafast", "-tune", "zerolatency", "-sc_threshold", "0"]),
    ("hevc_nvenc", &["-preset", "p4", "-rc", "vbr", "-forced-idr", "1"]),
    ("hevc_qsv", &["-preset", "fast", "-forced_idr", "1"]),
    ("hevc_amf", &["-quality", "balanced", "-rc", "vbr_peak", "-forced_idr", "1"]),
];

/// Arguments shared by the speed test and the real take, so both run the same encode.
fn encoder_args(index: usize, profile: &Profile) -> Vec<String> {
    let (name, options) = ENCODERS[index];
    let megabits = profile.megabits;
    let mut args: Vec<String> = ["-c:v", name].iter().chain(options).map(ToString::to_string).collect();
    let rate = [
        ("-b:v", format!("{megabits}M")),
        ("-maxrate", format!("{}M", megabits * 3 / 2)),
        ("-bufsize", format!("{}M", megabits * 2)),
        // Closed groups of two seconds without B-frames: each part can be read alone.
        ("-g", (profile.fps * 2).to_string()),
        ("-bf", "0".into()),
        ("-force_key_frames", "expr:gte(t,n_forced*2)".into()),
        ("-profile:v", if profile.hevc() { "main" } else { "high" }.into()),
        ("-pix_fmt", if name == "libx264" { "yuv420p" } else { "nv12" }.into()),
        ("-color_primaries", "bt709".into()),
        ("-color_trc", "bt709".into()),
        ("-colorspace", "bt709".into()),
        ("-color_range", "tv".into()),
    ];
    args.extend(rate.into_iter().flat_map(|(key, value)| [key.to_string(), value]));
    args
}

/// Times a short real encode of moving pictures. Returns how many times faster than
/// real time it ran, or `None` when this computer cannot use the encoder.
fn speed(index: usize, profile: &Profile) -> Option<f64> {
    let source = format!("testsrc2=s={}x{}:r={}", profile.width, profile.height, profile.fps);
    let time = |frames: u32| {
        let start = Instant::now();
        let output = command("ffmpeg")
            .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i", &source, "-frames:v", &frames.to_string()])
            .args(encoder_args(index, profile))
            .args(["-f", "null", "-"])
            .output()
            .ok()?;
        output.status.success().then(|| start.elapsed().as_secs_f64())
    };
    // Graphics encoders take a second or more to open the first time. A take waits for that
    // separately, so it must not count against how fast they run. The first run only wakes them.
    time(1)?;
    let opening = time(1)?;
    Some(2.0 / (time(profile.fps * 2 + 1)? - opening).max(0.01))
}

/// An encoder that keeps up with `profile`, found once per profile while the app runs.
pub(super) fn choose(profile: &Profile) -> Result<usize, String> {
    static KNOWN: Mutex<Option<HashMap<Profile, usize>>> = Mutex::new(None);
    let mut known = super::feed::lock(&KNOWN);
    let known = known.get_or_insert_default();
    if let Some(&index) = known.get(profile) {
        return Ok(index);
    }
    // Software encoding shares the processor with compositing, so it needs more room.
    let fits = |index: &usize| {
        if ENCODERS[*index].0.starts_with("hevc") != profile.hevc() { return false; }
        let needed = if ENCODERS[*index].0 == "libx264" { 2.0 } else { 1.2 };
        speed(*index, profile).is_some_and(|speed| speed >= needed)
    };
    let index = (0..ENCODERS.len()).find(fits).ok_or_else(|| {
        if profile.hevc() { return "8K requires a hardware HEVC encoder fast enough for this frame rate. Try 4K or 1080p.".to_string(); }
        format!("This computer can’t keep up with {}p at {} fps. Choose a lower setting.", profile.width.min(profile.height), profile.fps)
    })?;
    known.insert(*profile, index);
    Ok(index)
}

pub(super) fn encoder_name(index: usize) -> &'static str {
    ENCODERS[index].0
}

/// A sound kept on its own track beside the mix: a microphone as it arrived, or what was
/// played out, so a take can be re-mixed or its echo measured afterwards.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Track {
    /// What the track is called in the file.
    pub title: String,
}

/// Mix first, then the extra tracks in order, at a kinder rate: they are working copies.
fn audio_args(tracks: usize) -> Vec<String> {
    let mut args: Vec<String> = ["-c:a", "aac", "-b:a:0", &format!("{AUDIO_KILOBITS}k"), "-metadata:s:a:0", "title=Mix"]
        .iter()
        .map(ToString::to_string)
        .collect();
    for index in 1..=tracks {
        args.extend([format!("-b:a:{index}"), format!("{SPARE_KILOBITS}k")]);
    }
    args
}

/// Lets only the current user open the pipe.
fn pipe(name: &str, buffer: usize) -> std::io::Result<NamedPipeServer> {
    use windows::{
        core::w,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::{
                Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1},
                PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
            },
        },
    };
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: the descriptor is valid for the whole call that uses it and freed once after.
    unsafe {
        // Full access for the owner of the pipe, inherited by nobody else.
        let rule = w!("D:P(A;;GA;;;OW)");
        ConvertStringSecurityDescriptorToSecurityDescriptorW(rule, SDDL_REVISION_1, &mut descriptor, None)?;
        let mut attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .max_instances(1)
            .access_inbound(false)
            .reject_remote_clients(true)
            .out_buffer_size(buffer as u32)
            .create_with_security_attributes_raw(name, (&raw mut attributes).cast());
        LocalFree(Some(HLOCAL(descriptor.0)));
        server
    }
}

async fn drain(mut pipe: NamedPipeServer, mut queue: mpsc::Receiver<Arc<Vec<u8>>>, ready: Option<results::Sender<()>>) -> std::io::Result<()> {
    pipe.connect().await?;
    if let Some(ready) = ready { let _ = ready.send(()); }
    while let Some(block) = queue.recv().await {
        pipe.write_all(&block).await?;
    }
    Ok(())
}

pub(super) struct Writer {
    video: mpsc::Sender<Arc<Vec<u8>>>,
    audio: mpsc::Sender<Arc<Vec<u8>>>,
    /// One per extra track, in the order they were opened. Each needs a block every push.
    tracks: Vec<mpsc::Sender<Arc<Vec<u8>>>>,
    result: results::Receiver<Result<(), String>>,
    kill: Arc<tokio::sync::Notify>,
    startup_deadline: Instant,
}

pub(super) const PART: u32 = 4;

impl Writer {
    /// Starts encoding numbered parts into `folder`.
    pub fn start(folder: &Path, profile: &Profile, encoder: usize, tracks: &[Track]) -> Result<Self, String> {
        let id = getrandom::u64().map_err(|error| error.to_string())?;
        let [video_pipe, audio_pipe] = ["video", "audio"].map(|kind| format!(r"\\.\pipe\minividcut-{kind}-{id:016x}"));
        let track_pipes: Vec<String> =
            (0..tracks.len()).map(|index| format!(r"\\.\pipe\minividcut-track{index}-{id:016x}")).collect();
        // Keep roughly the same memory ceiling even at 8K (about 48 MiB per NV12 frame).
        let backlog = (375_000_000 / frame_bytes(profile.width, profile.height)).clamp(2, BACKLOG);
        let (video, frames) = mpsc::channel(backlog);
        let (audio, sounds) = mpsc::channel(backlog + 2);
        let (sender, result) = results::channel();
        let (connected, ready) = results::channel();
        let kill = Arc::new(tokio::sync::Notify::new());

        let mut encode = tokio::process::Command::from(command("ffmpeg"));
        let size = format!("{}x{}", profile.width, profile.height);
        // No console window, and ahead of exports and other background work: a take can’t be redone.
        encode.creation_flags((CREATE_NO_WINDOW | ABOVE_NORMAL_PRIORITY_CLASS).0);
        encode.current_dir(folder).kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        encode.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-n"]);
        encode.args(["-thread_queue_size", "4", "-probesize", "32", "-analyzeduration", "1", "-f", "rawvideo", "-pixel_format", "nv12", "-video_size", &size]);
        encode.args(["-color_range", "tv", "-colorspace", "bt709", "-framerate", &profile.fps.to_string(), "-i", &video_pipe]);
        encode.args(["-thread_queue_size", "32", "-probesize", "32", "-analyzeduration", "1", "-f", "s16le"]);
        encode.args(["-ar", &RATE.to_string(), "-ch_layout", "stereo", "-i", &audio_pipe]);
        for pipe in &track_pipes {
            encode.args(["-thread_queue_size", "32", "-probesize", "32", "-analyzeduration", "1", "-f", "s16le"]);
            encode.args(["-ar", &RATE.to_string(), "-ch_layout", "stereo", "-i", pipe]);
        }
        encode.args(["-map", "0:v", "-map", "1:a"]);
        for index in 0..tracks.len() {
            encode.args(["-map", &format!("{}:a", index + 2)]);
        }
        encode.args(encoder_args(encoder, profile));
        encode.args(audio_args(tracks.len()));
        for (index, track) in tracks.iter().enumerate() {
            encode.args([format!("-metadata:s:a:{}", index + 1), format!("title={}", track.title)]);
        }
        // Parts keep the take's own clock, so joining them never guesses a duration.
        encode.args(["-f", "segment", "-segment_time", &PART.to_string(), "-segment_format", "matroska"]);
        encode.args(["-segment_format_options", "cluster_time_limit=1000:flush_packets=1"]);
        encode.args(["-segment_list", "closed.csv", "-segment_list_type", "csv", "part-%05d.mkv"]);

        let bytes = frame_bytes(profile.width, profile.height);
        let stop = kill.clone();
        let (track_senders, track_queues): (Vec<_>, Vec<_>) = track_pipes.iter().map(|_| mpsc::channel(backlog + 2)).unzip();
        tauri::async_runtime::spawn(async move {
            let work = async {
                let pipes = pipe(&video_pipe, bytes).and_then(|video| {
                    let audio = pipe(&audio_pipe, 65_536)?;
                    let extra = track_pipes.iter().map(|name| pipe(name, 65_536)).collect::<std::io::Result<Vec<_>>>()?;
                    Ok((video, audio, extra))
                });
                let (video, audio, extra) = pipes.map_err(|error| format!("Could not reach the video encoder: {error}"))?;
                let mut child = encode.spawn().map_err(|error| crate::video::launch_error("ffmpeg", error))?;
                let mut log = child.stderr.take();
                let messages = async {
                    let mut text = Vec::new();
                    if let Some(log) = &mut log {
                        let _ = log.take(65_536).read_to_end(&mut text).await;
                    }
                    text
                };
                let feeds = async {
                    let others = futures_util::future::join_all(
                        extra.into_iter().zip(track_queues).map(|(pipe, queue)| drain(pipe, queue, None)),
                    );
                    let _ = tokio::join!(drain(video, frames, Some(connected)), drain(audio, sounds, None), others);
                    // Whatever made a pipe fail is in the encoder's own message.
                    std::future::pending::<()>().await
                };
                let finish = async { tokio::join!(child.wait(), messages) };
                let done = tokio::select! {
                    done = finish => Some(done),
                    () = feeds => unreachable!(),
                    () = stop.notified() => None,
                };
                match done {
                    Some((Ok(status), _)) if status.success() => Ok(()),
                    Some((_, text)) => Err(explain(&String::from_utf8_lossy(&text))),
                    None => {
                        // Wait until it is gone, so its files can be read or removed.
                        let _ = child.kill().await;
                        Err("The encoder was stopped.".into())
                    }
                }
            };
            let _ = sender.send(work.await);
        });
        // Do not start the recording clock while Windows is still launching FFmpeg.
        // It opens the audio pipe only after reading the first video frame.
        if ready.recv_timeout(Duration::from_secs(12)).is_err() {
            kill.notify_one();
            return Err(result.recv_timeout(Duration::from_secs(3)).ok().and_then(Result::err)
                .unwrap_or_else(|| "The video encoder did not open in time.".into()));
        }
        // UHD queues hold fewer frames. Give the hardware driver time to initialize
        // on the first frame without raising the memory limit during a stall.
        let startup_deadline = Instant::now() + Duration::from_secs(3);
        Ok(Self { video, audio, tracks: track_senders, result, kill, startup_deadline })
    }

    /// How many extra tracks every push has to carry.
    #[cfg(test)]
    pub fn tracks(&self) -> usize {
        self.tracks.len()
    }

    /// Queues one frame and its sound together. Fails once the encoder stays `BACKLOG`
    /// behind. `tracks` holds one block per extra track, silence included, or the streams
    /// drift apart.
    pub fn push(&self, frame: Arc<Vec<u8>>, sound: Vec<u8>, tracks: Vec<Vec<u8>>) -> Result<(), String> {
        debug_assert_eq!(tracks.len(), self.tracks.len(), "every track needs a block");
        let end = (Instant::now() + PATIENCE).max(self.startup_deadline);
        let late = || Instant::now() >= end;
        send(&self.video, frame, late, || self.failure())?;
        send(&self.audio, Arc::new(sound), late, || self.failure())?;
        for (queue, block) in self.tracks.iter().zip(tracks) {
            send(queue, Arc::new(block), late, || self.failure())?;
        }
        Ok(())
    }

    /// Frames waiting for the encoder.
    pub fn waiting(&self) -> usize {
        self.video.max_capacity() - self.video.capacity()
    }

    fn failure(&self) -> Option<String> {
        self.result.try_recv().ok().and_then(Result::err)
    }

    /// Ends both streams and waits for the last part to close.
    pub fn finish(self, limit: Duration) -> Result<(), String> {
        let Self { video, audio, tracks, result, kill, .. } = self;
        drop((video, audio, tracks));
        result.recv_timeout(limit).unwrap_or_else(|_| {
            kill.notify_one();
            Err("The encoder did not finish in time.".into())
        })
    }

    pub fn abort(self) {
        self.kill.notify_one();
        let _ = self.result.recv_timeout(Duration::from_secs(3));
    }
}

const SLOW: &str = "This computer couldn’t encode fast enough.";

fn send<T>(queue: &mpsc::Sender<T>, mut item: T, late: impl Fn() -> bool, failure: impl Fn() -> Option<String>) -> Result<(), String> {
    use mpsc::error::TrySendError::{Closed, Full};
    loop {
        match queue.try_send(item) {
            Ok(()) => return Ok(()),
            Err(Full(back)) if !late() => item = back,
            Err(Full(_)) => return Err(SLOW.into()),
            Err(Closed(_)) => return Err(failure().unwrap_or_else(|| "The video encoder stopped.".into())),
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn explain(text: &str) -> String {
    let lower = text.to_lowercase();
    if lower.contains("no space left") || lower.contains("error code: -28") {
        return "The disk is full.".into();
    }
    let line = text.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("unknown error");
    format!("The video encoder stopped: {}", line.chars().take(200).collect::<String>())
}

/// Saves `text` so a crash leaves either the old or the new file, never half of one.
pub(super) fn replace(path: &Path, text: &[u8]) -> std::io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(text)?;
    file.as_file().sync_all()?;
    file.persist(path).map(drop).map_err(|error| error.error)
}

#[test]
fn only_tested_profiles_are_accepted() {
    let high = Profile::new(1080, false, 30, "high").unwrap();
    assert_eq!((high.width, high.height, high.megabits), (1920, 1080, 12));
    // The mockup promises 5.5 GB an hour at this setting.
    assert_eq!((high.bytes_per_second() * 3600 + 50_000_000) / 100_000_000, 55);
    assert_eq!(Profile::new(720, true, 60, "standard").unwrap().width, 720);
    let four = Profile::new(2160, false, 30, "high").unwrap();
    assert_eq!((four.width, four.height, four.megabits), (3840, 2160, 48));
    let eight = Profile::new(4320, true, 30, "high").unwrap();
    assert_eq!((eight.width, eight.height, eight.megabits), (4320, 7680, 144));
    assert!(eight.hevc() && !four.hevc());
    assert!(Profile::new(8640, false, 30, "high").is_err());
    assert!(Profile::new(1080, false, 25, "high").is_err());
    assert!(Profile::new(1080, false, 30, "ultra").is_err());
}

#[test]
#[ignore = "times every encoder on this computer"]
fn encoder_speeds() {
    for fps in [30, 60] {
        let profile = Profile::new(1080, false, fps, "high").unwrap();
        for index in 0..ENCODERS.len() {
            eprintln!("{fps} fps {:?}: {:?}× real time", ENCODERS[index].0, speed(index, &profile));
        }
        eprintln!("chosen: {:?}", choose(&profile).map(encoder_name));
    }
}
