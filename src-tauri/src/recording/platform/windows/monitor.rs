//! Headphone monitoring. It listens to the devices directly instead of waiting for the
//! recorder, which holds every sound back so that late pictures can still catch up.
use crate::recording::{
    audio::{self, FORMAT},
    clock::{now, RATE, SECOND},
    feed::{lock, AudioFeed, Failure, Line},
    mixer::{ramp, Ring, Sample},
    voice::Voice,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use windows::{
    core::{w, Error, Owned, Result},
    Win32::{
        Media::Audio::*,
        System::{
            Com::CLSCTX_ALL,
            Threading::{AvSetMmThreadCharacteristicsW, CreateEventW, WaitForSingleObject},
        },
    },
};

/// The wait between a sound arriving and being played starts here and then finds its own
/// level, because every microphone delivers differently.
const START: i64 = SECOND / 25;
const LONGEST: i64 = SECOND * 3 / 20;
/// Kept in hand so ordinary jitter never leaves a hole.
const SPARE: i64 = SECOND / 500;

/// One sound that should be heard, and how loud.
pub(in crate::recording) struct Channel {
    pub id: String,
    pub feed: Arc<AudioFeed>,
    pub gain: f32,
    pub clean: bool,
}

#[derive(Default)]
struct Shared {
    line: Line,
    channels: Mutex<Vec<Channel>>,
    /// The speaker in use right now. Empty until it has opened.
    playing: Mutex<String>,
    #[cfg(test)]
    lag: std::sync::atomic::AtomicI64,
}

pub(in crate::recording) struct Monitor(Arc<Shared>);

impl Monitor {
    /// `None` plays on the default output and moves along when Windows changes it.
    pub fn start(path: Option<String>) -> Self {
        let shared = Arc::new(Shared::default());
        let inner = shared.clone();
        audio::spawn("monitor", move || {
            // SAFETY: every COM object lives and dies on this thread.
            let result = unsafe { play(&inner, path.as_deref()) };
            inner.line.close(super::closing(result, "speaker"));
        });
        Self(shared)
    }

    pub fn set(&self, channels: Vec<Channel>) {
        *lock(&self.0.channels) = channels;
    }

    pub fn playing(&self) -> String {
        lock(&self.0.playing).clone()
    }

    pub fn failure(&self) -> Option<Failure> {
        self.0.line.failure()
    }
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.0.line.stop();
    }
}

struct Heard {
    feed: Arc<AudioFeed>,
    ring: Arc<Mutex<Ring>>,
    level: f32,
    voice: Option<Voice>,
    /// Time between a sound being captured and being played.
    lag: i64,
    /// The least that was left over since `since`.
    least: i64,
    since: i64,
}

impl Heard {
    fn new(channel: &Channel, time: i64) -> Self {
        Self { ring: channel.feed.tap(), feed: channel.feed.clone(), level: 0.0, voice: None, lag: START, least: i64::MAX, since: time }
    }

    /// Waits longer as soon as sound is missing, and less once there was always some to spare.
    fn settle(&mut self, newest: i64, end: i64) {
        let left = newest - (end - self.lag);
        // Nothing is playing on the computer, which says nothing about its timing.
        if left < -LONGEST {
            return;
        }
        if left < 0 {
            self.lag = (self.lag - left + SPARE).min(LONGEST);
            (self.least, self.since) = (i64::MAX, end);
            return;
        }
        self.least = self.least.min(left);
        if end - self.since > SECOND * 2 {
            self.lag -= ((self.least - SPARE) / 2).max(0);
            (self.least, self.since) = (i64::MAX, end);
        }
    }
}

#[derive(Default)]
struct Mix {
    heard: HashMap<String, Heard>,
    block: Vec<Sample>,
}

impl Mix {
    /// Fills `out` with what is heard from `time` onwards.
    fn fill(&mut self, channels: &[Channel], time: i64, out: &mut [Sample]) {
        out.fill([0.0; 2]);
        self.block.resize(out.len(), [0.0; 2]);
        self.heard.retain(|id, heard| channels.iter().any(|channel| channel.id == *id && Arc::ptr_eq(&channel.feed, &heard.feed)));
        let end = time + length(out.len() as u32);
        for channel in channels {
            let heard = self.heard.entry(channel.id.clone()).or_insert_with(|| Heard::new(channel, time));
            let ring = heard.ring.clone();
            let mut ring = lock(&ring);
            if let Some(newest) = ring.end() {
                heard.settle(newest, end);
            }
            ring.read(time - heard.lag, &mut self.block);
            drop(ring);
            if channel.clean {
                heard.voice.get_or_insert_default().clean(&mut self.block);
            } else {
                heard.voice = None;
            }
            ramp(&mut self.block, heard.level, channel.gain);
            heard.level = channel.gain;
            for (mix, sample) in out.iter_mut().zip(&self.block) {
                mix[0] += sample[0];
                mix[1] += sample[1];
            }
        }
    }
}

fn length(samples: u32) -> i64 {
    i64::from(samples) * SECOND / i64::from(RATE)
}

unsafe fn play(shared: &Shared, path: Option<&str>) -> Result<()> {
    let _ = AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0);
    let mut mix = Mix::default();
    while !shared.line.stopping() {
        stream(shared, path, &mut mix)?;
    }
    Ok(())
}

/// Plays until it is stopped or Windows makes another output the default.
unsafe fn stream(shared: &Shared, path: Option<&str>, mix: &mut Mix) -> Result<()> {
    let device = audio::device(path)?;
    let id = audio::identity(&device)?;
    *lock(&shared.playing) = id.clone();
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    let flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | AUDCLNT_STREAMFLAGS_EVENTCALLBACK;
    // The shortest buffer Windows allows for shared use, refilled the moment there is room.
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0, &FORMAT, None)?;
    let room = Owned::new(CreateEventW(None, false, false, None)?);
    client.SetEventHandle(*room)?;
    let writer: IAudioRenderClient = client.GetService()?;
    let size = client.GetBufferSize()?;
    client.Start()?;
    let mut clock: Option<i64> = None;
    let mut checked = now();
    while !shared.line.stopping() {
        // Also wakes without room, so stopping never hangs on a speaker that stalled.
        let _ = WaitForSingleObject(*room, 100);
        let waiting = client.GetCurrentPadding()?;
        let free = size.saturating_sub(waiting);
        if free > 0 {
            let data = writer.GetBuffer(free)?;
            if data.is_null() {
                return Err(Error::empty());
            }
            let out = std::slice::from_raw_parts_mut(data.cast::<Sample>(), free as usize);
            // The speaker reports in steps, so its clock is followed smoothly.
            let due = now() + length(waiting);
            let time = match clock {
                Some(clock) if (due - clock).abs() < SECOND / 40 => clock + (due - clock) / 16,
                _ => due,
            };
            mix.fill(&lock(&shared.channels), time, out);
            clock = Some(time + length(free));
            writer.ReleaseBuffer(free, 0)?;
            #[cfg(test)]
            shared.lag.store(mix.heard.values().map(|heard| heard.lag).max().unwrap_or_default(), std::sync::atomic::Ordering::Relaxed);
        }
        if path.is_none() && now() - checked > SECOND {
            checked = now();
            if audio::device(None).and_then(|device| audio::identity(&device)).is_ok_and(|default| default != id) {
                break;
            }
        }
    }
    client.Stop()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PACKET: i64 = SECOND / 100;

    /// Runs a microphone that delivers `late` after it captured, and reports the lag and holes.
    fn listen(late: impl Fn(i64) -> i64, seconds: i64) -> (i64, usize) {
        let feed = Arc::new(AudioFeed { steady: true, ..AudioFeed::default() });
        let channels = [Channel { id: "mic".into(), feed: feed.clone(), gain: 1.0, clean: false }];
        let (mut mix, mut sent, mut holes) = (Mix::default(), 0, 0);
        for turn in 0..seconds * 100 {
            let time = SECOND + turn * PACKET;
            while SECOND + sent * PACKET + PACKET + late(sent) <= time {
                feed.push(SECOND + sent * PACKET, &[[0.5; 2]; 480]);
                sent += 1;
            }
            let mut out = [[0.0; 2]; 480];
            mix.fill(&channels, time, &mut out);
            // The first seconds are for finding the level.
            if turn > 400 {
                holes += out.iter().filter(|sample| sample[0] < 0.4).count();
            }
        }
        (mix.heard["mic"].lag, holes)
    }

    #[test]
    fn the_wait_settles_just_above_what_the_microphone_needs() {
        let (quick, holes) = listen(|_| SECOND / 200, 20);
        assert_eq!(holes, 0);
        assert!(quick < SECOND * 35 / 1000, "{quick}");
        let (slow, holes) = listen(|_| SECOND * 7 / 100, 20);
        assert_eq!(holes, 0);
        // It captured 10 ms of sound and then took another 70 to hand it over.
        assert!((SECOND * 8 / 100..SECOND * 9 / 100).contains(&slow), "{slow}");
        // Far below the 150 ms the recorder waits for every input.
        let (uneven, holes) = listen(|packet| (packet % 7) * SECOND / 1000, 20);
        assert_eq!(holes, 0);
        assert!(uneven < SECOND * 4 / 100, "{uneven}");
    }

    #[test]
    fn listening_leaves_the_recording_untouched() {
        let feed = Arc::new(AudioFeed::default());
        let channel = |gain| [Channel { id: "a".into(), feed: feed.clone(), gain, clean: false }];
        let mut mix = Mix::default();
        let mut out = [[0.0; 2]; 480];
        mix.fill(&channel(1.0), 0, &mut out);
        (0..20).for_each(|packet| feed.push(packet * PACKET, &[[0.5; 2]; 480]));
        (5..15).for_each(|packet| mix.fill(&channel(1.0), packet * PACKET, &mut out));
        assert!((out[0][0] - 0.5).abs() < 0.01);
        mix.fill(&channel(0.0), 15 * PACKET, &mut out);
        assert!(out[479][0].abs() < 0.01);
        lock(&feed.ring).read(0, &mut out);
        assert!(out.iter().all(|sample| (sample[0] - 0.5).abs() < 0.01));
        // Nobody listens any more, so nothing is copied for them.
        mix.fill(&[], 16 * PACKET, &mut out);
        assert_eq!(out, [[0.0; 2]; 480]);
        assert_eq!(feed.heard(), 0);
    }

    /// Plays silence only: the microphones are measured with their level at zero.
    #[test]
    #[ignore = "opens every microphone and every speaker"]
    fn real_delay() {
        let inventory = crate::recording::devices::scan().unwrap();
        let microphones = inventory.inputs.iter().filter(|input| input.kind == "microphone");
        let feeds: Vec<_> = microphones.map(|input| (input.name.clone(), audio::listen(Some(input.path.clone()), false))).collect();
        for speaker in audio::speakers().unwrap() {
            for (name, feed) in &feeds {
                let monitor = Monitor::start(Some(speaker.path.clone()));
                monitor.set(vec![Channel { id: "mic".into(), feed: feed.clone(), gain: 0.0, clean: false }]);
                std::thread::sleep(std::time::Duration::from_secs(8));
                let lag = monitor.0.lag.load(std::sync::atomic::Ordering::Relaxed) as f64 / 10_000.0;
                eprintln!("{name} → {} (wireless {}, default {}): {lag:.1} ms · {:?}", speaker.name, speaker.wireless, speaker.default, monitor.failure());
                assert!(monitor.failure().is_none());
            }
        }
        feeds.iter().for_each(|(_, feed)| feed.line.stop());
    }
}
