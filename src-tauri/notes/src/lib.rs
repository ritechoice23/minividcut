//! Finds held notes in sound. Its own crate so that it is fast while the app is being developed too.

use realfft::{num_complex::Complex, ComplexToReal, RealFftPlanner, RealToComplex};
use std::sync::Arc;

/// Samples a second it expects.
pub const RATE: usize = 16_000;
const SPAN: usize = 2048;
/// Pitch is looked for in windows of this many samples, this far apart.
const WINDOW: usize = 1024;
const STEP: usize = 256;
/// Tones are looked for between these, where the overtones of speech move the most.
const LOW: usize = 400 * SPAN / RATE;
const HIGH: usize = 3000 * SPAN / RATE;
/// Shortest note, and shortest tone, in their own frames: about a quarter of a second.
const NOTE: usize = 15;
const TONE: usize = 8;
/// Semitones a note may wander, all in all.
const WANDER: f32 = 1.2;

/// A tone that has stood still since `since`.
#[derive(Clone, Copy)]
struct Tone {
    at: f32,
    low: f32,
    high: f32,
    since: usize,
}

/// Listens to one channel of sound, in pieces of any size.
pub struct Notes {
    forward: Arc<dyn RealToComplex<f32>>,
    back: Arc<dyn ComplexToReal<f32>>,
    /// Windows for pitch and for tones, and what the first one does to a sound's likeness to itself.
    short: Vec<f32>,
    long: Vec<f32>,
    fade: Vec<f32>,
    time: Vec<f32>,
    bins: Vec<Complex<f32>>,
    sound: Vec<f32>,
    /// Semitones above 55 Hz for every frame, or nothing.
    pitch: Vec<Option<f32>>,
    tones: Vec<Tone>,
    /// How many tones stand still in every second frame.
    still: Vec<u16>,
}

impl Notes {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        let mut planner = RealFftPlanner::new();
        let hann = |size: usize| (0..size).map(|at| 0.5 - 0.5 * (std::f32::consts::TAU * at as f32 / size as f32).cos()).collect::<Vec<_>>();
        let mut notes = Self {
            forward: planner.plan_fft_forward(SPAN),
            back: planner.plan_fft_inverse(SPAN),
            short: hann(WINDOW),
            long: hann(SPAN),
            fade: Vec::new(),
            time: vec![0.0; SPAN],
            bins: vec![Complex::default(); SPAN / 2 + 1],
            sound: Vec::new(),
            pitch: Vec::new(),
            tones: Vec::new(),
            still: Vec::new(),
        };
        notes.time[..WINDOW].copy_from_slice(&notes.short);
        notes.likeness();
        notes.fade = notes.time.clone();
        notes
    }

    fn spectrum(&mut self) {
        self.forward.process(&mut self.time, &mut self.bins).expect("the sizes are fixed");
    }

    /// Replaces the sound in `time` by how alike it is to itself, moved by every number of samples.
    fn likeness(&mut self) {
        self.spectrum();
        for bin in &mut self.bins {
            *bin = Complex::new(bin.norm_sqr(), 0.0);
        }
        self.back.process(&mut self.bins, &mut self.time).expect("the sizes are fixed");
    }

    pub fn hear(&mut self, samples: impl Iterator<Item = f32>) {
        self.sound.extend(samples);
        let mut from = 0;
        while from + SPAN <= self.sound.len() {
            let pitch = self.pitch_at(from);
            self.pitch.push(pitch);
            if self.pitch.len() % 2 == 1 {
                self.tones_at(from);
            }
            from += STEP;
        }
        self.sound.drain(..from);
    }

    fn pitch_at(&mut self, from: usize) -> Option<f32> {
        let part = &self.sound[from..from + WINDOW];
        if part.iter().map(|sample| sample * sample).sum::<f32>() / (WINDOW as f32) < 2.8e-6 {
            return None;
        }
        self.time.fill(0.0);
        for ((slot, sample), window) in self.time.iter_mut().zip(part).zip(&self.short) {
            *slot = sample * window;
        }
        self.likeness();
        let whole = self.time[0] / self.fade[0];
        let like = |lag: usize| self.time[lag] / self.fade[lag] / whole;
        let (mut best, mut most) = (0, 0.5);
        for lag in RATE / 600..=RATE / 80 {
            // A sound is as much like itself two periods on, so the shorter one is preferred.
            let value = like(lag) - 0.0002 * lag as f32;
            if value > most && self.time[lag] >= self.time[lag - 1] && self.time[lag] >= self.time[lag + 1] {
                (best, most) = (lag, value);
            }
        }
        (best > 0).then(|| {
            let period = best as f32 + top(like(best - 1), like(best), like(best + 1));
            12.0 * (RATE as f32 / period / 55.0).log2()
        })
    }

    fn tones_at(&mut self, from: usize) {
        for ((slot, sample), window) in self.time.iter_mut().zip(&self.sound[from..from + SPAN]).zip(&self.long) {
            *slot = sample * window;
        }
        self.spectrum();
        let level: Vec<f32> = self.bins[LOW - 10..HIGH + 10].iter().map(|bin| 10.0 * (bin.norm_sqr() + 1e-9).log10()).collect();
        let loudest = level[10..level.len() - 10].iter().copied().fold(f32::MIN, f32::max);
        let now = self.still.len();
        self.still.push(0);
        let mut old = std::mem::take(&mut self.tones);
        for at in 10..level.len() - 10 {
            let here = level[at];
            if here <= level[at - 1] || here < level[at + 1] || here <= loudest - 30.0 {
                continue;
            }
            if here - level[at - 8..=at + 8].iter().sum::<f32>() / 17.0 <= 7.0 {
                continue;
            }
            let place = at as f32 + top(level[at - 1], here, level[at + 1]);
            let fresh = Tone { at: place, low: place, high: place, since: now };
            let near = old.iter().enumerate()
                .map(|(index, tone)| (index, (tone.at - place).abs()))
                .filter(|(_, far)| *far < 0.7)
                .min_by(|a, b| a.1.total_cmp(&b.1));
            let Some((index, _)) = near else {
                self.tones.push(fresh);
                continue;
            };
            let tone = old.swap_remove(index);
            let (low, high) = (tone.low.min(place), tone.high.max(place));
            if high - low <= 2.2 {
                self.tones.push(Tone { at: place, low, high, since: tone.since });
            } else {
                self.keep(tone, now);
                self.tones.push(fresh);
            }
        }
        for tone in old {
            self.keep(tone, now);
        }
    }

    fn keep(&mut self, tone: Tone, end: usize) {
        if end - tone.since >= TONE {
            for count in &mut self.still[tone.since..end] {
                *count += 1;
            }
        }
    }

    /// Three bytes for every second: how much of it has a clear pitch, how much of it is inside a
    /// held note, and how much of it has tones that stand still. 255 is all of it.
    pub fn finish(mut self) -> Vec<u8> {
        let end = self.still.len();
        for tone in std::mem::take(&mut self.tones) {
            self.keep(tone, end);
        }
        let held = held_notes(&self.pitch);
        let seconds = (self.pitch.len() * STEP).div_ceil(RATE);
        let mut found = Vec::with_capacity(seconds * 3);
        for second in 0..seconds {
            let frames = |every: usize| (second * RATE).div_ceil(every)..((second + 1) * RATE).div_ceil(every);
            let share = |range: std::ops::Range<usize>, is: &dyn Fn(usize) -> Option<bool>| {
                let all: Vec<_> = range.filter_map(is).collect();
                (all.iter().filter(|yes| **yes).count() * 255 / all.len().max(1)) as u8
            };
            found.push(share(frames(STEP), &|at| self.pitch.get(at).map(Option::is_some)));
            found.push(share(frames(STEP), &|at| held.get(at).copied()));
            found.push(share(frames(STEP * 2), &|at| self.still.get(at).map(|count| *count >= 2)));
        }
        found
    }
}

/// How far the top of a hump lies from its highest point, from the points beside it.
fn top(before: f32, here: f32, after: f32) -> f32 {
    let bend = before - 2.0 * here + after;
    if bend.abs() < 1e-12 { 0.0 } else { (0.5 * (before - after) / bend).clamp(-0.5, 0.5) }
}

/// Which frames lie inside a note: a pitch that stays about where it is for long enough.
fn held_notes(pitch: &[Option<f32>]) -> Vec<bool> {
    let mut held = vec![false; pitch.len()];
    let mut from = 0;
    while from < pitch.len() {
        let Some(first) = pitch[from] else {
            from += 1;
            continue;
        };
        let (mut low, mut high, mut to) = (first, first, from + 1);
        while let Some(Some(next)) = pitch.get(to) {
            if high.max(*next) - low.min(*next) > WANDER {
                break;
            }
            (low, high, to) = (low.min(*next), high.max(*next), to + 1);
        }
        if to - from >= NOTE {
            held[from..to].fill(true);
            from = to;
        } else {
            from += 1;
        }
    }
    held
}
