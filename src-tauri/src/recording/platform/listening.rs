use crate::recording::{
    clock::{RATE, SECOND},
    feed::{lock, AudioFeed},
    mixer::{ramp, Ring, Sample},
    voice::Voice,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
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
        Self {
            ring: channel.feed.tap(),
            feed: channel.feed.clone(),
            level: 0.0,
            voice: None,
            lag: START,
            least: i64::MAX,
            since: time,
        }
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
pub(in crate::recording) struct Mix {
    heard: HashMap<String, Heard>,
    block: Vec<Sample>,
}

impl Mix {
    /// Fills `out` with what is heard from `time` onwards.
    #[cfg(test)]
    pub fn lag(&self) -> i64 {
        self.heard.values().map(|heard| heard.lag).max().unwrap_or_default()
    }
    pub fn fill(&mut self, channels: &[Channel], time: i64, out: &mut [Sample]) {
        out.fill([0.0; 2]);
        self.block.resize(out.len(), [0.0; 2]);
        self.heard.retain(|id, heard| {
            channels
                .iter()
                .any(|channel| channel.id == *id && Arc::ptr_eq(&channel.feed, &heard.feed))
        });
        let end = time + length(out.len() as u32);
        for channel in channels {
            let heard = self
                .heard
                .entry(channel.id.clone())
                .or_insert_with(|| Heard::new(channel, time));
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

pub(in crate::recording) fn length(samples: u32) -> i64 {
    i64::from(samples) * SECOND / i64::from(RATE)
}
