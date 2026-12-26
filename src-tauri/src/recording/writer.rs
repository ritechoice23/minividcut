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
    sync::{atomic::{AtomicUsize, Ordering}, mpsc as results, Arc, Mutex},
    time::{Duration, Instant},
};
use super::platform::pipes::{self,Channel,create as pipe};
use tokio::{
    io::AsyncReadExt,
    sync::mpsc,
};

/// Frames that may wait for the encoder: thirty seconds at 30 fps and at most 1.5 GB, used only
/// while the encoder is behind. A busy computer makes even a fast encoder stall now and then;
/// it catches up afterwards, so the recording waits for it instead of ending. Whatever is still
/// queued when the recording stops is encoded then, with the progress shown.
const BACKLOG: usize = 900;
const BACKLOG_BYTES: usize = 1_500_000_000;
/// How long a completely full backlog may last before the take is ended.
const PATIENCE: Duration = Duration::from_secs(3);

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

pub(super) const SOFTWARE: usize = 5;
const ENCODERS: [(&str, &[&str]); 10] = [
    ("h264_nvenc", &["-preset", "p4", "-rc", "vbr", "-no-scenecut", "1", "-forced-idr", "1"]),
    ("h264_qsv", &["-preset", "fast", "-forced_idr", "1"]),
    ("h264_amf", &["-quality", "balanced", "-rc", "vbr_peak", "-forced_idr", "1"]),
    // Every Mac has it. Without it a Mac could not record 8K at all, which needs a hardware encoder.
    ("h264_videotoolbox", &["-realtime", "1", "-allow_sw", "0"]),
    ("libx264", &["-preset", "veryfast", "-tune", "zerolatency", "-sc_threshold", "0"]),
    ("libx264", &["-preset", "ultrafast", "-tune", "zerolatency", "-sc_threshold", "0"]),
    ("hevc_nvenc", &["-preset", "p4", "-rc", "vbr", "-forced-idr", "1"]),
    ("hevc_qsv", &["-preset", "fast", "-forced_idr", "1"]),
    ("hevc_amf", &["-quality", "balanced", "-rc", "vbr_peak", "-forced_idr", "1"]),
    ("hevc_videotoolbox", &["-realtime", "1", "-allow_sw", "0"]),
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

/// The same encoders at a constant rate, for a live stream. Services want the rate steady and
/// a keyframe every two seconds; the second they already get here.
pub(super) fn stream_args(index: usize, profile: &Profile) -> Vec<String> {
    let mut args = encoder_args(index, profile);
    let megabits = profile.megabits.max(1);
    for at in 1..args.len() {
        let key = args[at - 1].clone();
        let value = &mut args[at];
        match key.as_str() {
            "-rc" if value.starts_with("vbr") => *value = "cbr".into(),
            "-maxrate" => *value = format!("{megabits}M"),
            "-bufsize" => *value = format!("{}M", megabits * 2),
            _ => {}
        }
    }
    if ENCODERS[index].0 == "libx264" {
        // Pads a still picture up to the rate, so the service sees the steady stream it expects.
        args.extend(["-x264-params".into(), "nal-hrd=cbr".into()]);
    }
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

static KNOWN: Mutex<Option<HashMap<Profile, usize>>> = Mutex::new(None);

/// Measures again the next time, because an encoder that was fast enough has stopped working.
pub(super) fn forget() {
    *super::feed::lock(&KNOWN) = None;
}

/// An encoder that keeps up with `profile`, found once per profile while the app runs.
pub(super) fn choose(profile: &Profile) -> Result<usize, String> {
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

pub(super) async fn drain(mut pipe: Channel, mut queue: mpsc::Receiver<Arc<Vec<u8>>>, ready: Option<results::Sender<()>>, pending: Option<Arc<AtomicUsize>>) -> std::io::Result<()> {
    pipe.connect().await?;
    if let Some(ready) = ready { let _ = ready.send(()); }
    while let Some(block) = queue.recv().await {
        pipe.write_all(&block).await?;
        if let Some(pending) = &pending { pending.fetch_sub(1, Ordering::Relaxed); }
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
    /// Video frames queued or being written, which is what is left to encode.
    pending: Arc<AtomicUsize>,
}

pub(super) const PART: u32 = 4;

impl Writer {
    /// Starts encoding numbered parts into `folder`.
    pub fn start(folder: &Path, profile: &Profile, encoder: usize, tracks: &[Track]) -> Result<Self, String> {
        let id = getrandom::u64().map_err(|error| error.to_string())?;
        let dir = super::platform::disk::channel_dir(id).map_err(|e| e.to_string())?;
        let [video_pipe,audio_pipe]=["video","audio"].map(|kind|pipes::name(dir.as_ref().map(|dir|dir.path()),id,kind));
        let track_pipes:Vec<_>=(0..tracks.len()).map(|index|pipes::name(dir.as_ref().map(|dir|dir.path()),id,&format!("track{index}"))).collect();
        // Keep roughly the same memory ceiling even at 8K (about 48 MiB per NV12 frame).
        let backlog = (BACKLOG_BYTES / frame_bytes(profile.width, profile.height)).clamp(2, BACKLOG);
        let (video, frames) = mpsc::channel(backlog);
        let (audio, sounds) = mpsc::channel(backlog + 2);
        let (sender, result) = results::channel();
        let (connected, ready) = results::channel();
        let kill = Arc::new(tokio::sync::Notify::new());

        let mut encode = tokio::process::Command::from(command("ffmpeg"));
        let size = format!("{}x{}", profile.width, profile.height);
        // No console window, and ahead of exports and other background work: a take can’t be redone.
        pipes::configure(&mut encode);
        encode.current_dir(folder).kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        encode.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-n"]);
        pipes::input_queue(&mut encode, "4");
        encode.args(["-probesize", "32", "-analyzeduration", "1", "-f", "rawvideo", "-pixel_format", "nv12", "-video_size", &size]);
        encode.args(["-color_range", "tv", "-colorspace", "bt709", "-framerate", &profile.fps.to_string(), "-i", &video_pipe]);
        pipes::input_queue(&mut encode, "32");
        encode.args(["-probesize", "32", "-analyzeduration", "1", "-f", "s16le"]);
        encode.args(["-ar", &RATE.to_string(), "-ch_layout", "stereo", "-i", &audio_pipe]);
        for pipe in &track_pipes {
            pipes::input_queue(&mut encode, "32");
            encode.args(["-probesize", "32", "-analyzeduration", "1", "-f", "s16le"]);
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
        let pending = Arc::new(AtomicUsize::new(0));
        let counted = pending.clone();
        tauri::async_runtime::spawn(async move {
            let _directory = dir;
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
                        extra.into_iter().zip(track_queues).map(|(pipe, queue)| drain(pipe, queue, None, None)),
                    );
                    let _ = tokio::join!(drain(video, frames, Some(connected), Some(counted)), drain(audio, sounds, None, None), others);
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
        Ok(Self { video, audio, tracks: track_senders, result, kill, startup_deadline, pending })
    }

    /// Stops the encoder as if it had died, for a test.
    #[cfg(test)]
    pub fn crash(&self) {
        self.kill.notify_one();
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
        // Counted before it is sent, so the encoder can never take one that was not counted yet.
        self.pending.fetch_add(1, Ordering::Relaxed);
        if let Err(error) = send(&self.video, frame, late, || self.failure()) {
            self.pending.fetch_sub(1, Ordering::Relaxed);
            return Err(error);
        }
        send(&self.audio, Arc::new(sound), late, || self.failure())?;
        for (queue, block) in self.tracks.iter().zip(tracks) {
            send(queue, Arc::new(block), late, || self.failure())?;
        }
        Ok(())
    }

    /// Frames waiting for the encoder.
    pub fn waiting(&self) -> usize {
        self.pending.load(Ordering::Relaxed)
    }

    fn failure(&self) -> Option<String> {
        self.result.try_recv().ok().and_then(Result::err)
    }

    /// Ends both streams and waits for the last part to close.
    pub fn finish(self, limit: Duration) -> Result<(), String> {
        self.finish_with(limit, |_| {})
    }

    /// The same, reporting how many frames are still to encode about four times a second.
    /// `limit` is how long the encoder may go without finishing a single frame, so a long
    /// backlog is given all the time it needs while one that has stuck is still given up on.
    pub fn finish_with(self, limit: Duration, mut left: impl FnMut(usize)) -> Result<(), String> {
        let Self { video, audio, tracks, result, kill, pending, .. } = self;
        drop((video, audio, tracks));
        let (mut last, mut moved) = (pending.load(Ordering::Relaxed), Instant::now());
        loop {
            match result.recv_timeout(Duration::from_millis(250)) {
                Ok(done) => return done,
                Err(results::RecvTimeoutError::Timeout) => {
                    let now = pending.load(Ordering::Relaxed);
                    left(now);
                    if now < last {
                        (last, moved) = (now, Instant::now());
                    } else if moved.elapsed() >= limit {
                        kill.notify_one();
                        return Err("The encoder did not finish in time.".into());
                    }
                }
                Err(results::RecvTimeoutError::Disconnected) => {
                    kill.notify_one();
                    return Err("The encoder did not finish in time.".into());
                }
            }
        }
    }

    pub fn abort(self) {
        self.kill.notify_one();
        let _ = self.result.recv_timeout(Duration::from_secs(3));
    }
}

pub(super) const SLOW: &str = "This computer couldn’t encode fast enough.";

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
    #[cfg(test)]
    eprintln!("Recording encoder: {text}");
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

/// A take is saved in parts that must each play alone, so a key picture every two seconds is owed by
/// every encoder this computer can use. Which those are is printed.
#[test]
fn every_usable_encoder_starts_each_part_afresh() {
    let folder = tempfile::tempdir().unwrap();
    assert_eq!(ENCODERS[SOFTWARE].0, "libx264");
    for (index, (name, _)) in ENCODERS.iter().enumerate() {
        let profile = Profile { width: 1280, height: 720, fps: 30, megabits: 6 };
        let file = folder.path().join(format!("{index}.mp4"));
        let made = command("ffmpeg")
            .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30", "-frames:v", "150"])
            .args(encoder_args(index, &profile).into_iter().map(|arg| if arg == "high" && name.starts_with("hevc") { "main".into() } else { arg }))
            .arg(&file)
            .output()
            .unwrap();
        if !made.status.success() {
            assert_ne!(*name, "libx264", "{}", String::from_utf8_lossy(&made.stderr));
            continue;
        }
        let packets = command("ffprobe").args(["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0"]).arg(&file).output().unwrap();
        let text = String::from_utf8(packets.stdout).unwrap();
        let keys: Vec<f64> = text.lines().filter(|line| line.contains(",K")).filter_map(|line| line.split(',').next()?.parse().ok()).collect();
        eprintln!("{name}: usable, key pictures at {keys:?}");
        for at in [0.0, 2.0, 4.0] {
            assert!(keys.iter().any(|key| (key - at).abs() < 0.02), "{name} has no key picture at {at}: {keys:?}");
        }
    }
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
