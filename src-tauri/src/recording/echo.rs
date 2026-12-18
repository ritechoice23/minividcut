//! Taking the sound this computer played back out of what the microphone heard.
//!
//! The filter is a partitioned block frequency-domain adaptive filter: the reference is cut
//! into blocks, each kept as a spectrum, and the echo is estimated as the sum of those
//! spectra through a filter that is learned while the far end is talking. Working a block
//! at a time in the frequency domain is what makes a tail of this length affordable.
//!
//! Two things make this easier here than it usually is. Every device is already resampled
//! against one shared clock, so the microphone and what was played are read at the same
//! instant and only the acoustic path has to be learned, not the clock drift and not a
//! delay that moves. And the reference is a loopback of the output itself, so it is what
//! the speakers were given rather than a guess at it.
use super::{clock::SECOND, mixer::Sample};
use std::collections::VecDeque;

/// Samples taken in at a time. The output is this far behind the input, and nothing else:
/// 5.3 ms, which the caller reads ahead to make up.
const BLOCK: usize = 256;
/// Each step looks at the new block and the one before it.
const SPAN: usize = BLOCK * 2;
/// A real signal's spectrum repeats itself, so only this many bins are kept.
const BINS: usize = SPAN / 2 + 1;
/// How many blocks of the past the filter covers: 170 ms, longer than a room's echo and
/// than the output's own buffering, which is what the first part of the tail absorbs.
const PARTS: usize = 32;
/// What the output lags its input by, for the caller to read ahead.
pub(super) const DELAY: i64 = SECOND * BLOCK as i64 / 48_000;

/// How fast the filter follows. High enough to settle in a second or so, low enough that
/// one loud moment cannot throw it.
const RATE: f32 = 1.5;
/// Keeps the step finite when the far end is silent.
const FLOOR: f32 = 1e-6;
/// How much worse than its own best the cancellation has to get before the filter stops
/// learning: 6 dB. Below that it is ordinary drift, above it somebody else is talking.
const DOUBLE_TALK: f32 = 4.0;

#[derive(Clone, Copy, Default)]
struct Complex {
    re: f32,
    im: f32,
}

impl Complex {
    const ZERO: Self = Self { re: 0.0, im: 0.0 };

    fn mul(self, other: Self) -> Self {
        Self { re: self.re * other.re - self.im * other.im, im: self.re * other.im + self.im * other.re }
    }

    /// This one's conjugate times the other, which is what a gradient is made of.
    fn mul_conj(self, other: Self) -> Self {
        Self { re: self.re * other.re + self.im * other.im, im: self.re * other.im - self.im * other.re }
    }

    fn scale(self, by: f32) -> Self {
        Self { re: self.re * by, im: self.im * by }
    }

    fn add(self, other: Self) -> Self {
        Self { re: self.re + other.re, im: self.im + other.im }
    }

    fn power(self) -> f32 {
        self.re * self.re + self.im * self.im
    }
}

/// A fixed-size radix-2 transform, built once and used for everything of this length.
struct Transform {
    /// Where each sample goes before the butterflies begin.
    order: Vec<usize>,
    /// e^(-2πi k / SPAN) for k up to half the span.
    turns: Vec<Complex>,
}

impl Transform {
    fn new() -> Self {
        let bits = SPAN.trailing_zeros();
        let order = (0..SPAN).map(|index| index.reverse_bits() >> (usize::BITS - bits)).collect();
        let turns = (0..SPAN / 2)
            .map(|k| {
                let angle = -2.0 * std::f32::consts::PI * k as f32 / SPAN as f32;
                Complex { re: angle.cos(), im: angle.sin() }
            })
            .collect();
        Self { order, turns }
    }

    /// In place, and not normalised: `inverse` divides by the length instead.
    fn forward(&self, data: &mut [Complex; SPAN]) {
        for (from, &to) in self.order.iter().enumerate() {
            if from < to {
                data.swap(from, to);
            }
        }
        let mut width = 2;
        while width <= SPAN {
            let step = SPAN / width;
            for start in (0..SPAN).step_by(width) {
                for offset in 0..width / 2 {
                    let turn = self.turns[offset * step];
                    let (low, high) = (data[start + offset], data[start + offset + width / 2].mul(turn));
                    data[start + offset] = low.add(high);
                    data[start + offset + width / 2] = Complex { re: low.re - high.re, im: low.im - high.im };
                }
            }
            width *= 2;
        }
    }

    fn inverse(&self, data: &mut [Complex; SPAN]) {
        for value in data.iter_mut() {
            value.im = -value.im;
        }
        self.forward(data);
        let scale = 1.0 / SPAN as f32;
        for value in data.iter_mut() {
            *value = Complex { re: value.re * scale, im: -value.im * scale };
        }
    }

    /// The spectrum of a real signal, kept to the bins that are not repeats.
    fn spectrum(&self, samples: &[f32; SPAN]) -> [Complex; BINS] {
        let mut work = [Complex::ZERO; SPAN];
        for (slot, &sample) in work.iter_mut().zip(samples) {
            slot.re = sample;
        }
        self.forward(&mut work);
        std::array::from_fn(|bin| work[bin])
    }

    /// Back to samples, filling in the repeated half the spectrum left out.
    fn samples(&self, bins: &[Complex; BINS]) -> [f32; SPAN] {
        let mut work = [Complex::ZERO; SPAN];
        work[..BINS].copy_from_slice(bins);
        for bin in BINS..SPAN {
            let mirror = work[SPAN - bin];
            work[bin] = Complex { re: mirror.re, im: -mirror.im };
        }
        self.inverse(&mut work);
        std::array::from_fn(|index| work[index].re)
    }
}

/// One microphone's echo canceller. Keep one per microphone: each hears the room its own way.
pub(super) struct Canceller {
    transform: Transform,
    /// Spectra of the last `PARTS` reference blocks, as a ring: the newest is at `newest`
    /// and the block `k` steps back is `k` places after it. The filter is **not** a ring.
    /// Its `k`th weight always belongs to the sound of `k` blocks ago, so moving it would
    /// drag the whole learned response along by a block every step.
    heard: Vec<[Complex; BINS]>,
    filter: Vec<[Complex; BINS]>,
    newest: usize,
    /// Power of the whole reference tail, per bin, for sizing each step.
    power: [f32; BINS],
    /// The reference block before this one, which overlap-save needs.
    before: [f32; BLOCK],
    waiting_mic: VecDeque<Sample>,
    waiting_far: VecDeque<f32>,
    /// Finished samples, primed with `BLOCK` of silence so the lag never changes.
    ready: VecDeque<Sample>,
    /// Which partition is put back in order this step. One a step is enough and keeps the
    /// cost flat.
    turn: usize,
    /// Smoothed energies: what came in, what is left, and the best ratio seen so far.
    mic_power: f32,
    left_power: f32,
    best: f32,
    /// Steps in a row spent making the microphone worse rather than better.
    adrift: u32,
    /// What the panel shows, moved slowly and only while there is something to measure.
    /// The quick figures above swing about in the gaps between words, which is right for
    /// a filter and wrong for something a person is reading.
    shown: f64,
}

impl Default for Canceller {
    fn default() -> Self {
        Self {
            transform: Transform::new(),
            heard: vec![[Complex::ZERO; BINS]; PARTS],
            filter: vec![[Complex::ZERO; BINS]; PARTS],
            newest: 0,
            power: [0.0; BINS],
            before: [0.0; BLOCK],
            waiting_mic: VecDeque::new(),
            waiting_far: VecDeque::new(),
            ready: VecDeque::from(vec![[0.0; 2]; BLOCK]),
            turn: 0,
            mic_power: 0.0,
            left_power: 0.0,
            best: 1.0,
            adrift: 0,
            shown: 0.0,
        }
    }
}

impl Canceller {
    /// Takes what was played out of what the microphone heard. `played` is the reference
    /// read at the same instant as `block`, and both are left `DELAY` behind on the way
    /// through. A stereo microphone keeps both channels: the echo is estimated once, from
    /// what the two have in common, and taken off each of them.
    pub fn cancel(&mut self, block: &mut [Sample], played: &[Sample]) {
        self.waiting_mic.extend(block.iter().copied());
        self.waiting_far.extend(played.iter().map(|sample| (sample[0] + sample[1]) * 0.5));
        while self.waiting_mic.len() >= BLOCK && self.waiting_far.len() >= BLOCK {
            self.step();
        }
        for sample in block.iter_mut() {
            *sample = self.ready.pop_front().unwrap_or([0.0; 2]);
        }
    }

    /// How much of what the microphone heard is being taken off, in decibels. Zero while
    /// nothing is being removed, which is also what silence looks like.
    pub fn removed(&self) -> f64 {
        self.shown
    }

    fn step(&mut self) {
        let mut mic = [[0.0f32; 2]; BLOCK];
        let mut far = [0.0f32; BLOCK];
        for slot in mic.iter_mut() {
            *slot = self.waiting_mic.pop_front().unwrap_or([0.0; 2]);
        }
        for slot in far.iter_mut() {
            *slot = self.waiting_far.pop_front().unwrap_or(0.0);
        }

        // The window overlap-save needs: the block before this one, then this one.
        let mut window = [0.0f32; SPAN];
        window[..BLOCK].copy_from_slice(&self.before);
        window[BLOCK..].copy_from_slice(&far);
        self.before = far;
        let fresh = self.transform.spectrum(&window);

        // The oldest block leaves the tail as the new one takes its place in the ring.
        self.newest = (self.newest + PARTS - 1) % PARTS;
        let gone = self.heard[self.newest];
        self.heard[self.newest] = fresh;
        self.turn = (self.turn + 1) % PARTS;
        for bin in 0..BINS {
            self.power[bin] = (self.power[bin] + fresh[bin].power() - gone[bin].power()).max(0.0);
        }

        // What the filter thinks the microphone is about to hear of it.
        let mut estimate = [Complex::ZERO; BINS];
        for part in 0..PARTS {
            let (weights, heard) = (&self.filter[part], &self.heard[(self.newest + part) % PARTS]);
            for bin in 0..BINS {
                estimate[bin] = estimate[bin].add(weights[bin].mul(heard[bin]));
            }
        }
        let guessed = self.transform.samples(&estimate);

        // Overlap-save keeps the second half, which is the part that is not wrapped round.
        let mut left = [0.0f32; BLOCK];
        let mut heard_power = 0.0;
        let mut left_power = 0.0;
        for index in 0..BLOCK {
            let echo = guessed[BLOCK + index];
            let middle = (mic[index][0] + mic[index][1]) * 0.5;
            left[index] = middle - echo;
            heard_power += middle * middle;
            left_power += left[index] * left[index];
            self.ready.push_back([mic[index][0] - echo, mic[index][1] - echo]);
        }

        let smooth = |old: f32, new: f32| old * 0.9 + new * 0.1;
        self.mic_power = smooth(self.mic_power, heard_power);
        self.left_power = smooth(self.left_power, left_power);
        if self.mic_power > FLOOR && self.left_power > 0.0 {
            let now = 10.0 * (f64::from(self.mic_power) / f64::from(self.left_power)).log10();
            self.shown = (self.shown * 0.99 + now.max(0.0) * 0.01).max(0.0);
        }
        self.learn(&left);
    }

    /// Moves the filter towards what would have cancelled this block, unless somebody near
    /// the microphone is talking, in which case what is left is theirs and not an error.
    fn learn(&mut self, left: &[f32; BLOCK]) {
        let total: f32 = self.power.iter().sum();
        // Nothing was played, or nothing was heard: there is nothing to learn from either
        // way, and the figures below would be about rounding error.
        if total <= FLOOR || self.mic_power <= FLOOR {
            return;
        }
        let ratio = self.left_power / self.mic_power;
        // Making the microphone worse rather than better, for long enough that it is not
        // somebody talking. Start again rather than live with it.
        self.adrift = if ratio > DOUBLE_TALK { self.adrift + 1 } else { 0 };
        if self.adrift > 200 {
            self.filter.iter_mut().for_each(|weights| weights.fill(Complex::ZERO));
            (self.best, self.adrift) = (1.0, 0);
            return;
        }
        // The best cancellation seen so far, let go of slowly so a room that has changed,
        // or a first block that happened to look good, is not held against it for ever.
        self.best = self.best.min(ratio) * 1.0005;
        // Early on nothing has been learned, `best` is still about one, and this never
        // fires: the filter is free to converge.
        if ratio > self.best * DOUBLE_TALK {
            return;
        }

        let mut error = [0.0f32; SPAN];
        error[BLOCK..].copy_from_slice(left);
        let spectrum = self.transform.spectrum(&error);
        let average = total / BINS as f32;
        for part in 0..PARTS {
            let heard = self.heard[(self.newest + part) % PARTS];
            let weights = &mut self.filter[part];
            for bin in 0..BINS {
                let step = RATE / (self.power[bin] + average + FLOOR);
                weights[bin] = weights[bin].add(heard[bin].mul_conj(spectrum[bin]).scale(step));
            }
        }

        // One partition a step is put back to the length it is allowed to be. Without this
        // the filter slowly grows a tail it does not have the blocks to hold, and wraps.
        let turn = self.turn;
        let mut samples = self.transform.samples(&self.filter[turn]);
        samples[BLOCK..].fill(0.0);
        self.filter[turn] = self.transform.spectrum(&samples);
    }
}

#[cfg(test)]
#[path = "echo_tests.rs"]
mod tests;
