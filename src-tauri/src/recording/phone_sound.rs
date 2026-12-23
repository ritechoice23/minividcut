//! A phone's microphone. WebRTC delivers Opus packets; the FFmpeg that ships with the app
//! turns them into sound, the same way it decodes the phone's picture.
use super::{clock::{RATE, SECOND}, feed::AudioFeed, mixer::Sample};
use std::{
    io::{self, Read, Write},
    process::{Child, Stdio},
    sync::{
        mpsc::{self, Receiver, SyncSender},
        Arc,
    },
    thread::JoinHandle,
};

/// One Opus packet: its bytes, when it was captured, and its place on the sender's own clock.
pub(super) type Packet = (Arc<[u8]>, i64, i64);

/// Longest stretch of lost packets that is filled with silence here. Anything longer is a
/// pause or a muted microphone, and the mixer lines it up by time instead.
const LOST: i64 = SECOND / 2;

/// Decodes until the phone goes. A decoder that dies takes only the sound with it: the
/// next packet opens another.
pub(super) fn play(feed: &Arc<AudioFeed>, queue: Receiver<Packet>) {
    let mut decoder: Option<Decoder> = None;
    for (data, time, place) in queue {
        if decoder.is_none() {
            decoder = Decoder::open(feed).ok();
        }
        if decoder.as_mut().is_some_and(|open| open.give(&data, time, place).is_err()) {
            decoder = None;
        }
    }
}

struct Decoder {
    child: Child,
    blocks: SyncSender<(i64, usize, usize)>,
    reader: Option<JoinHandle<()>>,
    page: u32,
    granule: u64,
    /// Where the last packet ended on the sender's clock.
    end: Option<i64>,
}

impl Decoder {
    fn open(feed: &Arc<AudioFeed>) -> io::Result<Self> {
        let mut child = crate::video::command("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-probesize", "32", "-analyzeduration", "0", "-fflags", "nobuffer"])
            .args(["-flags", "low_delay", "-f", "ogg", "-i", "pipe:0", "-vn", "-ac", "2", "-ar", "48000"])
            .args(["-f", "f32le", "-flush_packets", "1", "pipe:1"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let mut stdout = child.stdout.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let (blocks, queue) = mpsc::sync_channel::<(i64, usize, usize)>(64);
        let feed = feed.clone();
        let reader = std::thread::Builder::new().name("phone-sound-out".into()).spawn(move || {
            let mut bytes = Vec::new();
            for (time, missing, samples) in queue {
                bytes.resize(samples * 8, 0);
                if stdout.read_exact(&mut bytes).is_err() {
                    return;
                }
                let sound = bytes.chunks_exact(8).map(|pair| -> Sample {
                    [f32::from_le_bytes([pair[0], pair[1], pair[2], pair[3]]), f32::from_le_bytes([pair[4], pair[5], pair[6], pair[7]])]
                });
                // Lost packets become silence of the same length, so nothing after them slides.
                let block: Vec<Sample> = std::iter::repeat_n([0.0; 2], missing).chain(sound).collect();
                feed.push(time - missing as i64 * SECOND / RATE as i64, &block);
            }
        });
        let mut decoder = match reader {
            Ok(reader) => Self { child, blocks, reader: Some(reader), page: 0, granule: 0, end: None },
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        // Two channels, nothing to skip at the start, 48 kHz, no gain, the plain channel order.
        decoder.write(2, b"OpusHead\x01\x02\x00\x00\x80\xbb\x00\x00\x00\x00\x00")?;
        decoder.write(0, b"OpusTags\x00\x00\x00\x00\x00\x00\x00\x00")?;
        Ok(decoder)
    }

    fn give(&mut self, data: &[u8], time: i64, place: i64) -> io::Result<()> {
        let samples = length(data).ok_or(io::ErrorKind::InvalidData)?;
        let gap = self.end.map_or(0, |end| place - end);
        let missing = if (1..=LOST).contains(&gap) { (gap * RATE as i64 / SECOND) as usize } else { 0 };
        self.end = Some(place + samples as i64 * SECOND / RATE as i64);
        self.blocks.try_send((time, missing, samples)).map_err(|_| io::ErrorKind::BrokenPipe)?;
        self.granule += samples as u64;
        self.write(0, data)
    }

    /// Wraps one packet in an Ogg page of its own, so it is decoded as soon as it arrives.
    fn write(&mut self, kind: u8, packet: &[u8]) -> io::Result<()> {
        let page = page(kind, self.granule, self.page, packet).ok_or(io::ErrorKind::InvalidData)?;
        self.page += 1;
        self.child.stdin.as_mut().ok_or(io::ErrorKind::BrokenPipe)?.write_all(&page)
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Closing the queue lets the reader finish.
        self.blocks = mpsc::sync_channel(0).0;
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

/// How many samples at 48 kHz an Opus packet holds, from its first bytes (RFC 6716, 3.1).
fn length(packet: &[u8]) -> Option<usize> {
    let first = *packet.first()?;
    let step = usize::from(first >> 3 & 3);
    let each = match first >> 3 {
        0..=11 => [480, 960, 1920, 2880][step],
        12..=15 => [480, 960][step & 1],
        _ => [120, 240, 480, 960][step],
    };
    let count = match first & 3 {
        0 => 1,
        1 | 2 => 2,
        _ => usize::from(packet.get(1)? & 63),
    };
    let samples = each * count;
    // No packet may hold more than 120 ms.
    (1..=5760).contains(&samples).then_some(samples)
}

fn page(kind: u8, granule: u64, number: u32, packet: &[u8]) -> Option<Vec<u8>> {
    let segments = packet.len() / 255 + 1;
    if segments > 255 {
        return None;
    }
    let mut page = b"OggS\0".to_vec();
    page.push(kind);
    page.extend(granule.to_le_bytes());
    page.extend(1u32.to_le_bytes());
    page.extend(number.to_le_bytes());
    page.extend([0; 4]);
    page.push(segments as u8);
    page.extend(std::iter::repeat_n(255, segments - 1));
    page.push((packet.len() % 255) as u8);
    page.extend(packet);
    let sum = page.iter().fold(0u32, |sum, byte| {
        (0..8).fold(sum ^ u32::from(*byte) << 24, |sum, _| if sum >> 31 == 1 { sum << 1 ^ 0x04c1_1db7 } else { sum << 1 })
    });
    page[22..26].copy_from_slice(&sum.to_le_bytes());
    Some(page)
}

#[cfg(test)]
mod tests {
    use super::{super::feed::lock, *};
    use std::time::{Duration, Instant};

    /// The Opus packets of a 440 Hz tone, taken out of an Ogg file made by the bundled FFmpeg.
    fn tone(seconds: f64) -> Vec<Vec<u8>> {
        let made = crate::video::command("ffmpeg")
            .args(["-v", "error", "-f", "lavfi", "-i", &format!("sine=frequency=440:sample_rate=48000:duration={seconds}")])
            .args(["-ac", "2", "-c:a", "libopus", "-b:a", "96k", "-f", "ogg", "pipe:1"])
            .output()
            .unwrap();
        assert!(made.status.success());
        let (bytes, mut at, mut packets, mut open) = (made.stdout, 0, Vec::new(), Vec::new());
        while at + 27 <= bytes.len() {
            let count = usize::from(bytes[at + 26]);
            let mut body = at + 27 + count;
            for size in &bytes[at + 27..at + 27 + count] {
                open.extend(&bytes[body..body + usize::from(*size)]);
                body += usize::from(*size);
                if *size < 255 {
                    packets.push(std::mem::take(&mut open));
                }
            }
            at = body;
        }
        packets.split_off(2)
    }

    #[test]
    fn a_packet_says_how_long_it_is() {
        assert_eq!(length(&[0b1111_1100]), Some(960));
        assert_eq!(length(&[0b1111_0001]), Some(960));
        assert_eq!(length(&[0b0000_1000]), Some(960));
        assert_eq!(length(&[0b1111_1111, 3]), Some(2880));
        assert_eq!(length(&[0b0001_1111, 63]), None);
        assert_eq!(length(&[]), None);
    }

    #[test]
    fn packets_become_sound_at_the_time_they_were_captured() {
        let feed = Arc::new(AudioFeed::default());
        let (send, queue) = mpsc::sync_channel(256);
        let target = feed.clone();
        let worker = std::thread::spawn(move || play(&target, queue));
        let (start, step) = (10 * SECOND, SECOND / 50);
        let packets = tone(1.0);
        let begin = Instant::now();
        let mut behind = Vec::new();
        for (index, packet) in packets.iter().enumerate() {
            let place = index as i64 * step;
            while begin.elapsed() < Duration::from_millis(20) * index as u32 {
                std::thread::sleep(Duration::from_millis(1));
            }
            if let Some(end) = lock(&feed.ring).end() {
                behind.push(start + place - end);
            }
            // Half way through, two packets are lost on the way.
            if index != 24 && index != 25 {
                send.send((packet.as_slice().into(), start + place, place)).unwrap();
            }
        }
        // Once running, sound comes out well inside the delay every source is given.
        let steady = behind.iter().rev().take(15).max().copied().unwrap_or(i64::MAX);
        eprintln!("behind by up to {} ms, {} of {} heard as they came", steady / 10_000, behind.len(), packets.len());
        assert!(steady < SECOND / 12, "{behind:?}");
        std::thread::sleep(Duration::from_millis(300));
        drop(send);
        worker.join().unwrap();
        let mut out = vec![[0.0; 2]; 48_000];
        lock(&feed.ring).read(start, &mut out);
        let loud = |from: usize, to: usize| out[from..to].iter().fold(0f32, |peak, sample| peak.max(sample[0].abs()));
        assert!(loud(9_600, 19_200) > 0.05, "{}", loud(9_600, 19_200));
        // The lost packets are silent, and what follows them is back in its own place.
        assert!(loud(24 * 960 + 200, 26 * 960 - 200) < 0.001);
        assert!(loud(27 * 960, 29 * 960) > 0.05);
        assert_eq!(lock(&feed.ring).gaps, 0);
    }
}
