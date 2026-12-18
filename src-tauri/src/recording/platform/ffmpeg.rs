//! Decode the phone's Annex B stream using the bundled FFmpeg on Unix.
//! YUV4MPEG supplies the actual picture size, which may differ from the requested size.
use crate::recording::{
    compositor::Frame,
    feed::{lock, VideoFeed},
};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    process::{Child, Stdio},
    sync::{
        mpsc::{self, Receiver, SyncSender},
        Arc,
    },
    thread::JoinHandle,
};

#[cfg(unix)]
pub(in crate::recording) struct Session;
#[cfg(unix)]
impl Session {
    pub fn start() -> io::Result<Self> {
        Ok(Self)
    }
}
#[cfg(unix)]
pub(in crate::recording) fn firewall_ready() -> Option<bool> {
    None
}

pub(in crate::recording) struct Decoder {
    child: Child,
    times: SyncSender<i64>,
    reader: Option<JoinHandle<io::Result<()>>>,
}
impl Decoder {
    pub(in crate::recording) fn open(feed: &Arc<VideoFeed>) -> io::Result<Self> {
        let mut child = crate::video::command("ffmpeg")
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-probesize",
                "32",
                "-analyzeduration",
                "1",
                "-threads",
                "2",
                "-flags",
                "low_delay",
                "-max_pixels",
                "16777216",
                "-f",
                "h264",
                "-i",
                "pipe:0",
                "-an",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "yuv420p",
                "-f",
                "yuv4mpegpipe",
                "-flush_packets",
                "1",
                "pipe:1",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stdout = child.stdout.take().unwrap();
        let (times, queue) = mpsc::sync_channel(32);
        let target = feed.clone();
        let reader = std::thread::Builder::new()
            .name("phone-pictures".into())
            .spawn(move || read_frames(BufReader::new(stdout), queue, &target));
        match reader {
            Ok(reader) => Ok(Self {
                child,
                times,
                reader: Some(reader),
            }),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                Err(e)
            }
        }
    }
    pub(in crate::recording) fn give(&mut self, bytes: &[u8], time: i64, _: &VideoFeed) -> io::Result<()> {
        self.times.try_send(time).map_err(|_| io::ErrorKind::BrokenPipe)?;
        self.child.stdin.as_mut().ok_or(io::ErrorKind::BrokenPipe)?.write_all(bytes)
    }
}
impl Drop for Decoder {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}
fn read_frames(mut stream: impl BufRead, times: Receiver<i64>, feed: &VideoFeed) -> io::Result<()> {
    let mut header = String::new();
    stream.by_ref().take(1024).read_line(&mut header)?;
    let invalid = || io::Error::from(io::ErrorKind::InvalidData);
    if !header.starts_with("YUV4MPEG2 ") || !header.ends_with('\n') {
        return Err(invalid());
    }
    let dimension = |tag: char| {
        header
            .split_whitespace()
            .find_map(|s| s.strip_prefix(tag)?.parse::<usize>().ok())
            .filter(|n| (2..=4096).contains(n) && n % 2 == 0)
            .ok_or_else(invalid)
    };
    let (width, height) = (dimension('W')?, dimension('H')?);
    let pixels = width * height;
    let mut chroma = vec![0; pixels / 2];
    *lock(&feed.mode) = format!("{width} × {height}");
    loop {
        header.clear();
        if stream.by_ref().take(1024).read_line(&mut header)? == 0 {
            return Ok(());
        }
        if header.split_whitespace().next() != Some("FRAME") || !header.ends_with('\n') {
            return Err(invalid());
        }
        let time = times.try_recv().map_err(|_| invalid())?;
        let mut data = feed.buffer();
        data.resize(pixels + pixels / 2, 0);
        stream.read_exact(&mut data[..pixels])?;
        stream.read_exact(&mut chroma)?;
        let (u, v) = chroma.split_at(pixels / 4);
        for (pair, (&a, &b)) in data[pixels..].chunks_exact_mut(2).zip(u.iter().zip(v)) {
            pair.copy_from_slice(&[a, b]);
        }
        feed.push(Frame {
            width,
            height,
            data,
            time,
            bt709: height >= 720,
            full_range: false,
        });
    }
}
#[test]
fn bundled_decoder_delivers_live_phone_frames() {
    let feed = VideoFeed::new(true);
    let mut decoder = Decoder::open(&feed).unwrap();
    for n in 1..=16 {
        decoder.give(include_bytes!("../phone.h264"), n * 333333, &feed).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
    let start = std::time::Instant::now();
    while feed.frame(None).is_none() && start.elapsed().as_secs() < 4 {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let frame = feed.frame(None).unwrap();
    assert_eq!((frame.width, frame.height, frame.data.len()), (160, 90, 21600));
    assert!(frame.time > 0);
}
