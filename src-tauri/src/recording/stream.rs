//! One live stream, encoded once and copied to every destination.
//!
//! The frame loop hands the same composed pictures and mixed sound it records to a second
//! encoder, at a constant rate with a keyframe every two seconds, because that is what the
//! services accept and a recording's settings rarely are. Its FLV output is read here tag by
//! tag and handed to one copy-only FFmpeg per destination. Each destination has its own small
//! queue: one that falls behind skips ahead to the next keyframe and the others never notice.
//! FFmpeg's `tee` muxer would do the copying too, but it cannot add or drop an output while it
//! runs, and a destination has to be able to come and go on its own.
use super::{
    clock::RATE,
    compositor::frame_bytes,
    feed::lock,
    live::{scrub, AUDIO_KILOBITS},
    platform::pipes::{self, create as pipe},
    writer::{choose, drain, encoder_name, stream_args, Profile},
};
use crate::video::command;
use std::{
    process::Stdio,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed},
        mpsc as results, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    sync::{mpsc, Notify},
};

/// Pictures that may wait for the stream encoder: one second. A stream that is further behind
/// than that is better off missing a frame than delaying every viewer more.
const BACKLOG: usize = 30;
/// About three seconds of tags for one destination. Past that it starts again at a keyframe.
const QUEUE: usize = 240;
/// How long a destination may go without sending a byte, while live, before it is reconnected.
const STALL: Duration = Duration::from_secs(10);
/// How long a destination keeps trying after its connection went, before it is turned off.
const PERSIST: Duration = Duration::from_secs(300);
/// A connection that lasted this long counts as working, so its next failure starts afresh.
const STEADY: Duration = Duration::from_secs(20);
/// How long a new connection may take to start sending: a server that takes the connection but
/// never finishes the handshake is given up on and tried again.
const CONNECT: Duration = Duration::from_secs(if cfg!(test) { 4 } else { 20 });

/// One FLV tag: a video frame, a block of sound, or the stream's description.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Tag {
    pub kind: u8,
    pub time: u32,
    pub data: Vec<u8>,
}

/// The start of every FLV stream: the signature, audio and video present, and an empty first size.
pub(super) const FLV_HEADER: [u8; 13] = [b'F', b'L', b'V', 1, 5, 0, 0, 0, 9, 0, 0, 0, 0];

impl Tag {
    pub fn video(&self) -> bool {
        self.kind == 9
    }

    /// A picture that can be shown without the ones before it.
    pub fn keyframe(&self) -> bool {
        self.video() && self.data.first().is_some_and(|byte| byte >> 4 == 1) && self.data.get(1) == Some(&1)
    }

    /// Where a tag that describes the stream rather than carrying it is kept: the metadata,
    /// then the picture's and the sound's decoder settings. Every new connection needs them first.
    fn slot(&self) -> Option<usize> {
        match self.kind {
            18 => Some(0),
            9 if self.data.get(1) == Some(&0) => Some(1),
            8 if self.data.first().is_some_and(|byte| byte >> 4 == 10) && self.data.get(1) == Some(&0) => Some(2),
            _ => None,
        }
    }

    pub fn write(&self, time: u32, out: &mut Vec<u8>) {
        let size = self.data.len() as u32;
        out.push(self.kind);
        out.extend_from_slice(&size.to_be_bytes()[1..]);
        out.extend_from_slice(&time.to_be_bytes()[1..]);
        out.push((time >> 24) as u8);
        out.extend_from_slice(&[0, 0, 0]);
        out.extend_from_slice(&self.data);
        out.extend_from_slice(&(11 + size).to_be_bytes());
    }
}

/// Takes an FLV byte stream apart into tags, however the bytes happen to arrive.
#[derive(Default)]
pub(super) struct Reader {
    buffer: Vec<u8>,
    started: bool,
}

impl Reader {
    pub fn feed(&mut self, bytes: &[u8], mut each: impl FnMut(Tag)) {
        self.buffer.extend_from_slice(bytes);
        let mut at = 0;
        if !self.started {
            if self.buffer.len() < 13 {
                return;
            }
            let offset = u32::from_be_bytes([self.buffer[5], self.buffer[6], self.buffer[7], self.buffer[8]]) as usize;
            at = offset.max(9) + 4;
            self.started = true;
        }
        while self.buffer.len() >= at + 11 {
            let size = u32::from_be_bytes([0, self.buffer[at + 1], self.buffer[at + 2], self.buffer[at + 3]]) as usize;
            if self.buffer.len() < at + 11 + size + 4 {
                break;
            }
            let time = u32::from_be_bytes([self.buffer[at + 7], self.buffer[at + 4], self.buffer[at + 5], self.buffer[at + 6]]);
            each(Tag { kind: self.buffer[at] & 0x1f, time, data: self.buffer[at + 11..at + 11 + size].to_vec() });
            at += 11 + size + 4;
        }
        self.buffer.drain(..at.min(self.buffer.len()));
    }
}

/// Where a destination stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Link {
    Connecting,
    /// Sending, since then.
    Live(Instant),
    /// Waiting to try again, and why.
    Retrying { at: Instant, reason: String },
    /// Given up, in words. Nothing more is tried until it is turned on again.
    Failed(String),
}

/// What the panel reads about one destination while it is being sent to.
pub(crate) struct Health {
    pub link: Mutex<Link>,
    /// What is actually leaving, in kilobits a second.
    pub kilobits: AtomicU64,
    /// Frames it missed because it could not keep up.
    pub dropped: AtomicU64,
}

struct Sink {
    id: String,
    queue: mpsc::Sender<Arc<Tag>>,
    /// Missed something, so waiting for a picture it can start from again.
    skipping: bool,
    health: Arc<Health>,
}

/// Hands every tag the encoder makes to each destination's queue, without ever waiting.
#[derive(Default)]
pub(super) struct Relay {
    headers: Mutex<[Option<Arc<Tag>>; 3]>,
    sinks: Mutex<Vec<Sink>>,
    /// The sending task of each destination, so one turned off and on again starts after the
    /// old connection has ended: a service may turn down a second connection on the same key.
    tasks: Mutex<std::collections::HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
}

impl Relay {
    pub fn publish(&self, tag: Tag) {
        if let Some(slot) = tag.slot() {
            lock(&self.headers)[slot] = Some(Arc::new(tag));
            return;
        }
        let tag = Arc::new(tag);
        lock(&self.sinks).retain_mut(|sink| {
            if sink.skipping && !tag.keyframe() {
                if tag.video() {
                    sink.health.dropped.fetch_add(1, Relaxed);
                }
                return true;
            }
            match sink.queue.try_send(tag.clone()) {
                Ok(()) => {
                    sink.skipping = false;
                    true
                }
                Err(mpsc::error::TrySendError::Full(_)) => {
                    sink.skipping = true;
                    if tag.video() {
                        sink.health.dropped.fetch_add(1, Relaxed);
                    }
                    true
                }
                // The destination gave up by itself. Its health says why.
                Err(mpsc::error::TrySendError::Closed(_)) => false,
            }
        });
    }

    /// What a new connection has to be sent before any picture.
    pub fn headers(&self) -> Vec<Arc<Tag>> {
        lock(&self.headers).iter().flatten().cloned().collect()
    }

    /// A queue for one destination. Dropping the receiver takes it out again.
    pub fn join(&self, id: &str, health: Arc<Health>) -> mpsc::Receiver<Arc<Tag>> {
        let (queue, receiver) = mpsc::channel(QUEUE);
        let mut sinks = lock(&self.sinks);
        sinks.retain(|sink| sink.id != id);
        sinks.push(Sink { id: id.into(), queue, skipping: false, health });
        receiver
    }

    pub fn leave(&self, id: &str) {
        lock(&self.sinks).retain(|sink| sink.id != id);
    }

    fn clear(&self) {
        lock(&self.sinks).clear();
        lock(&self.tasks).clear();
    }
}

/// The stream encoder, fed by the frame loop.
pub(crate) struct Stream {
    pub width: usize,
    pub height: usize,
    pub fps: u32,
    video: mpsc::Sender<Arc<Vec<u8>>>,
    audio: mpsc::Sender<Arc<Vec<u8>>>,
    relay: Arc<Relay>,
    kill: Arc<Notify>,
    failure: Arc<Mutex<Option<String>>>,
    /// Bytes of sound still to leave out, because the pictures they belonged to were.
    deficit: AtomicUsize,
    dropped: AtomicU64,
    encoder: &'static str,
}

impl Stream {
    /// Opens the encoder. Returns once it is ready for the first picture.
    pub fn start(width: usize, height: usize, fps: u32, kilobits: u32) -> Result<Arc<Self>, String> {
        let profile = Profile { width, height, fps, megabits: kilobits / 1000 };
        let encoder = choose(&profile)?;
        let id = getrandom::u64().map_err(|error| error.to_string())?;
        let dir = super::platform::disk::channel_dir(id).map_err(|e| e.to_string())?;
        let [video_pipe, audio_pipe] = ["streamvideo", "streamaudio"].map(|kind| pipes::name(dir.as_ref().map(|dir| dir.path()), id, kind));
        let (video, frames) = mpsc::channel(BACKLOG);
        let (audio, sounds) = mpsc::channel(BACKLOG * 8);
        let (connected, ready) = results::channel();
        let kill = Arc::new(Notify::new());
        let failure = Arc::new(Mutex::new(None));
        let relay = Arc::new(Relay::default());

        let mut encode = tokio::process::Command::from(command("ffmpeg"));
        let size = format!("{width}x{height}");
        pipes::configure(&mut encode);
        encode.kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        encode.args(["-nostdin", "-hide_banner", "-loglevel", "error"]);
        pipes::input_queue(&mut encode, "4");
        encode.args(["-probesize", "32", "-analyzeduration", "1", "-f", "rawvideo", "-pixel_format", "nv12", "-video_size", &size]);
        encode.args(["-color_range", "tv", "-colorspace", "bt709", "-framerate", &fps.to_string(), "-i", &video_pipe]);
        pipes::input_queue(&mut encode, "32");
        encode.args(["-probesize", "32", "-analyzeduration", "1", "-f", "s16le"]);
        encode.args(["-ar", &RATE.to_string(), "-ch_layout", "stereo", "-i", &audio_pipe]);
        encode.args(["-map", "0:v", "-map", "1:a"]);
        encode.args(stream_args(encoder, &profile));
        encode.args(["-c:a", "aac", "-b:a", &format!("{AUDIO_KILOBITS}k"), "-ar", &RATE.to_string(), "-ac", "2"]);
        encode.args(["-f", "flv", "-flvflags", "no_duration_filesize", "pipe:1"]);

        let bytes = frame_bytes(width, height);
        let (stop, failed, relayed) = (kill.clone(), failure.clone(), relay.clone());
        tauri::async_runtime::spawn(async move {
            let _directory = dir;
            let work = async {
                let video = pipe(&video_pipe, bytes).map_err(|error| format!("Could not reach the stream encoder: {error}"))?;
                let audio = pipe(&audio_pipe, 65_536).map_err(|error| format!("Could not reach the stream encoder: {error}"))?;
                let mut child = encode.spawn().map_err(|error| crate::video::launch_error("ffmpeg", error))?;
                let (mut out, mut log) = (child.stdout.take(), child.stderr.take());
                let messages = async {
                    let mut text = Vec::new();
                    if let Some(log) = &mut log {
                        let _ = (&mut *log).take(65_536).read_to_end(&mut text).await;
                        // Keep reading what follows, so an encoder with a lot to say never waits on it.
                        let _ = tokio::io::copy(log, &mut tokio::io::sink()).await;
                    }
                    text
                };
                let reading = async {
                    let Some(out) = &mut out else { return };
                    let (mut buffer, mut reader) = (vec![0; 65_536], Reader::default());
                    while let Ok(read) = out.read(&mut buffer).await {
                        if read == 0 {
                            break;
                        }
                        reader.feed(&buffer[..read], |tag| relayed.publish(tag));
                    }
                };
                let feeds = async {
                    let _ = tokio::join!(drain(video, frames, Some(connected), None), drain(audio, sounds, None, None));
                    std::future::pending::<()>().await
                };
                let finish = async { tokio::join!(child.wait(), messages, reading) };
                let done = tokio::select! {
                    done = finish => Some(done),
                    () = feeds => unreachable!(),
                    () = stop.notified() => None,
                };
                match done {
                    Some((Ok(status), _, ())) if status.success() => Err("The stream encoder stopped.".to_string()),
                    Some((_, text, ())) => {
                        let text = String::from_utf8_lossy(&text);
                        let line = text.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("unknown error");
                        Err(format!("The stream encoder stopped: {}", line.chars().take(200).collect::<String>()))
                    }
                    None => {
                        let _ = child.kill().await;
                        Ok(())
                    }
                }
            };
            if let Err(error) = work.await {
                *lock(&failed) = Some(scrub(&error));
            }
            relayed.clear();
        });
        if ready.recv_timeout(Duration::from_secs(12)).is_err() {
            kill.notify_one();
            relay.clear();
            std::thread::sleep(Duration::from_millis(100));
            return Err(lock(&failure).clone().unwrap_or_else(|| "The stream encoder did not open in time.".into()));
        }
        Ok(Arc::new(Self { width, height, fps, video, audio, relay, kill, failure, deficit: AtomicUsize::new(0), dropped: AtomicU64::new(0), encoder: encoder_name(encoder) }))
    }

    /// Hands over sound, and a picture when this frame has one for the stream. Never waits: a
    /// stream that is behind loses a picture and the sound that went with it, and the recording
    /// never feels it.
    pub fn push(&self, frame: Option<Arc<Vec<u8>>>, pcm: &[u8]) {
        if let Some(frame) = frame {
            match self.video.try_send(frame) {
                Ok(()) => {}
                Err(mpsc::error::TrySendError::Full(_)) => {
                    self.dropped.fetch_add(1, Relaxed);
                    self.deficit.fetch_add((RATE / self.fps) as usize * 4, Relaxed);
                }
                Err(mpsc::error::TrySendError::Closed(_)) => return,
            }
        }
        let owed = self.deficit.load(Relaxed);
        let skip = owed.min(pcm.len()) / 4 * 4;
        if skip > 0 {
            self.deficit.fetch_sub(skip, Relaxed);
        }
        if pcm.len() > skip {
            let _ = self.audio.try_send(Arc::new(pcm[skip..].to_vec()));
        }
    }

    /// Starts sending to one destination. The health it returns is how the panel follows it.
    pub fn send(&self, id: &str, link: String, host: String) -> Arc<Health> {
        let health = Arc::new(Health { link: Mutex::new(Link::Connecting), kilobits: AtomicU64::new(0), dropped: AtomicU64::new(0) });
        let queue = self.relay.join(id, health.clone());
        let (relay, kept) = (self.relay.clone(), health.clone());
        let mut tasks = lock(&self.relay.tasks);
        let before = tasks.remove(id);
        let task = tauri::async_runtime::spawn(async move {
            if let Some(before) = before {
                let _ = before.await;
            }
            deliver(link, host, queue, relay, kept).await;
        });
        tasks.insert(id.into(), task);
        health
    }

    /// Stops sending to one destination. Its copy process is told the stream has ended.
    pub fn unsend(&self, id: &str) {
        self.relay.leave(id);
    }

    pub fn stop(&self) {
        self.kill.notify_one();
        self.relay.clear();
    }

    pub fn failure(&self) -> Option<String> {
        lock(&self.failure).clone()
    }

    pub fn dropped(&self) -> u64 {
        self.dropped.load(Relaxed)
    }

    pub fn encoder(&self) -> &'static str {
        self.encoder
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.stop();
    }
}

/// How one attempt at a destination ended.
enum Outcome {
    /// It was turned off, or the stream ended.
    Closed,
    Failed { live_for: Option<Duration>, text: String },
}

/// What to do about a failure.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Verdict {
    Retry(String),
    GiveUp(String),
}

/// Says in words what went wrong, from what the copy process wrote and whether it ever got
/// through. A key the service turns down is said once; a connection that dropped is tried again.
pub(super) fn judge(text: &str, was_live: bool, host: &str) -> Verdict {
    let lower = text.to_lowercase();
    let any = |words: &[&str]| words.iter().any(|word| lower.contains(word));
    if lower.contains("stalled") && was_live {
        return Verdict::Retry(format!("The connection to {host} stopped moving. Reconnecting."));
    }
    if any(&["tls", "ssl", "certificate", "schannel", "handshake"]) && !was_live {
        return Verdict::GiveUp(format!("A secure connection to {host} could not be made. Check the link, or try its rtmp:// form."));
    }
    if any(&["unauthorized", "forbidden", "badname", "rejected", "authentication", "server error: 40", "invalid stream key"]) {
        return Verdict::GiveUp(format!("{host} turned the stream key down. Copy a fresh link from the service."));
    }
    if lower.contains("cannot open connection") && !was_live {
        // Refused and timed out are an address that is wrong. Anything else, such as a name that
        // could not be looked up, is more often a connection that is down for now.
        if any(&["refused", "timed out", "error number -138", "error number -107", "error number -111", "error number -61", "error number -110", "error number -10061", "error number -10060"]) {
            return Verdict::GiveUp(format!("Could not connect to {host}. Check that the link is right."));
        }
        return Verdict::Retry(format!("Can’t reach {host}. Check the internet connection."));
    }
    if !was_live && lower.contains("error opening output") {
        return Verdict::GiveUp(format!("{host} turned the stream down. The key may be wrong or expired, or the stream isn’t set up on the service yet. Copy a fresh link from the service."));
    }
    if was_live {
        return Verdict::Retry(format!("The connection to {host} dropped. Reconnecting."));
    }
    Verdict::Retry(format!("Could not reach {host}. Trying again."))
}

/// Sends to one destination until it is turned off, reconnecting when the connection drops.
async fn deliver(link: String, host: String, mut queue: mpsc::Receiver<Arc<Tag>>, relay: Arc<Relay>, health: Arc<Health>) {
    let mut tries = 0u32;
    let mut trouble: Option<Instant> = None;
    // Once a destination has worked, a failure to reconnect is the connection, not the link.
    let mut worked = false;
    loop {
        let (live_for, text) = match attempt(&link, &mut queue, &relay, &health).await {
            Outcome::Closed => return,
            Outcome::Failed { live_for, text } => (live_for, text),
        };
        health.kilobits.store(0, Relaxed);
        if live_for.is_some_and(|time| time >= STEADY) {
            (tries, trouble) = (0, None);
        }
        worked |= live_for.is_some();
        let reason = match judge(&text, worked, &host) {
            Verdict::GiveUp(message) => {
                *lock(&health.link) = Link::Failed(message);
                return;
            }
            Verdict::Retry(reason) => reason,
        };
        let since = *trouble.get_or_insert_with(Instant::now);
        if since.elapsed() >= PERSIST {
            *lock(&health.link) = Link::Failed(format!("{} Gave up after five minutes; turn it on again to retry.", reason.trim_end_matches(" Reconnecting.").trim_end_matches(" Trying again.")));
            return;
        }
        let wait = Duration::from_secs(1 << tries.min(5)).min(Duration::from_secs(30));
        tries += 1;
        let at = Instant::now() + wait;
        *lock(&health.link) = Link::Retrying { at, reason };
        // Keep taking what arrives meanwhile, so the queue does not count it as falling behind.
        let sleep = tokio::time::sleep_until(at.into());
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                () = &mut sleep => break,
                tag = queue.recv() => if tag.is_none() { return },
            }
        }
        *lock(&health.link) = Link::Connecting;
    }
}

/// One connection, from starting the copy process to its end.
async fn attempt(link: &str, queue: &mut mpsc::Receiver<Arc<Tag>>, relay: &Relay, health: &Arc<Health>) -> Outcome {
    // A destination that joins as the encoder opens waits for the stream's description: without
    // the decoder settings the copy process could not say what it is sending.
    while relay.headers().len() < 3 {
        if queue.recv().await.is_none() {
            return Outcome::Closed;
        }
    }
    let mut copy = tokio::process::Command::from(command("ffmpeg"));
    copy.kill_on_drop(true).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    copy.args(["-nostdin", "-hide_banner", "-loglevel", "warning", "-probesize", "32", "-analyzeduration", "0"]);
    copy.args(["-f", "flv", "-i", "pipe:0", "-map", "0", "-c", "copy", "-f", super::live::container(&link)]);
    if super::live::container(&link) == "flv" {
        copy.args(["-flvflags", "no_duration_filesize"]);
    }
    copy.args(["-progress", "pipe:1", "-stats_period", "1"]);
    copy.arg(link);
    let mut child = match copy.spawn() {
        Ok(child) => child,
        Err(error) => return Outcome::Failed { live_for: None, text: crate::video::launch_error("ffmpeg", error) },
    };
    let (Some(mut stdin), Some(stdout), Some(mut stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return Outcome::Failed { live_for: None, text: "Could not start sending.".into() };
    };
    // The copy process reports how much it has sent once a second. Bytes leaving mean the
    // service took the connection, and bytes that stop leaving mean it has stalled.
    let moved = Arc::new(Mutex::new((None::<Instant>, Instant::now())));
    let progress = {
        let (health, moved) = (health.clone(), moved.clone());
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            let (mut last, mut at) = (0u64, Instant::now());
            while let Ok(Some(line)) = lines.next_line().await {
                let Some(size) = line.strip_prefix("total_size=").and_then(|value| value.trim().parse::<u64>().ok()) else { continue };
                if size > last {
                    let elapsed = at.elapsed().as_secs_f64().max(0.2);
                    health.kilobits.store(((size - last) as f64 * 8.0 / 1000.0 / elapsed) as u64, Relaxed);
                    let mut moved = lock(&moved);
                    if moved.0.is_none() {
                        let now = Instant::now();
                        moved.0 = Some(now);
                        *lock(&health.link) = Link::Live(now);
                    }
                    moved.1 = Instant::now();
                    (last, at) = (size, Instant::now());
                }
            }
        })
    };
    let log = tauri::async_runtime::spawn(async move {
        let mut text = Vec::new();
        let _ = (&mut stderr).take(16_384).read_to_end(&mut text).await;
        String::from_utf8_lossy(&text).into_owned()
    });
    let live_for = |moved: &Mutex<(Option<Instant>, Instant)>| lock(moved).0.map(|since| since.elapsed());

    let mut buffer = Vec::with_capacity(1 << 16);
    buffer.extend_from_slice(&FLV_HEADER);
    for tag in relay.headers() {
        tag.write(0, &mut buffer);
    }
    let opened = Instant::now();
    // A write that waits means the copy process stopped reading, because nothing leaves it. It is
    // given as long as a connection that stopped moving, so turning off or a stall is still seen.
    let patience = |moved: &Mutex<(Option<Instant>, Instant)>| if lock(moved).0.is_some() { STALL } else { CONNECT.saturating_sub(opened.elapsed()).max(Duration::from_secs(1)) };
    let mut stalled = false;
    let mut failed = match tokio::time::timeout(patience(&moved), stdin.write_all(&buffer)).await {
        Ok(result) => result.is_err(),
        Err(_) => {
            stalled = true;
            true
        }
    };
    let mut base: Option<u32> = None;
    let mut check = tokio::time::interval(Duration::from_secs(1));
    while !failed {
        tokio::select! {
            tag = queue.recv() => {
                let Some(tag) = tag else {
                    // Turned off: end the stream properly, so the service sees it finish.
                    drop(stdin);
                    if tokio::time::timeout(Duration::from_secs(5), child.wait()).await.is_err() {
                        let _ = child.kill().await;
                    }
                    progress.abort();
                    log.abort();
                    return Outcome::Closed;
                };
                // A new connection starts on a picture that stands alone, at time zero.
                let start = match base {
                    Some(start) => start,
                    None if tag.keyframe() => *base.insert(tag.time),
                    None => continue,
                };
                // Sound the encoder interleaved just ahead of that picture belongs before the start.
                let Some(time) = tag.time.checked_sub(start) else { continue };
                buffer.clear();
                tag.write(time, &mut buffer);
                match tokio::time::timeout(patience(&moved), stdin.write_all(&buffer)).await {
                    Ok(result) => failed = result.is_err(),
                    Err(_) => (stalled, failed) = (true, true),
                }
            }
            _ = child.wait() => failed = true,
            _ = check.tick() => {
                let (since, last) = *lock(&moved);
                if (since.is_some() && last.elapsed() >= STALL) || (since.is_none() && opened.elapsed() >= CONNECT) {
                    stalled = true;
                    failed = true;
                }
            }
        }
    }
    drop(stdin);
    if tokio::time::timeout(Duration::from_secs(3), child.wait()).await.is_err() {
        let _ = child.kill().await;
    }
    let _ = child.kill().await;
    progress.abort();
    let mut text = tokio::time::timeout(Duration::from_secs(2), log).await.ok().and_then(Result::ok).unwrap_or_default();
    if stalled {
        text.push_str("\nstalled");
    }
    Outcome::Failed { live_for: live_for(&moved), text: scrub(&text) }
}

