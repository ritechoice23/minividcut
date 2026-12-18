//! Lines independent audio devices up on the shared clock and mixes them to one
//! 48 kHz stereo stream. Device clocks drift, so each input is resampled slightly.
use super::clock::{RATE, SECOND};
use std::collections::VecDeque;

pub(super) type Sample = [f32; 2];
const PER_UNIT: f64 = RATE as f64 / SECOND as f64;
/// Larger timing errors are treated as a gap instead of being smoothed away.
const GAP: f64 = RATE as f64 * 0.05;
const KEEP: usize = RATE as usize * 2;

/// Recent sound from one device, addressed by the time it was captured.
#[derive(Default)]
pub(super) struct Ring {
    samples: VecDeque<Sample>,
    /// Index of `samples[0]` since the device opened.
    first: f64,
    /// Device index minus shared-clock samples, smoothed over packet jitter.
    offset: Option<f64>,
    initial: f64,
    read: Option<f64>,
    pub gaps: u32,
}

impl Ring {
    pub fn push(&mut self, time: i64, packet: &[Sample]) {
        let next = self.first + self.samples.len() as f64;
        let seen = next - time as f64 * PER_UNIT;
        match self.offset {
            None => (self.offset, self.initial) = (Some(seen), seen),
            Some(offset) if (seen - offset).abs() <= GAP => self.offset = Some(offset + (seen - offset) * 0.02),
            Some(offset) => {
                self.gaps += 1;
                let missing = (offset - seen).round();
                if missing > 0.0 && missing <= f64::from(RATE) {
                    self.samples.extend(std::iter::repeat_n([0.0; 2], missing as usize));
                } else {
                    // A long outage or a clock that jumped back: start again from here.
                    self.offset = Some(seen);
                }
            }
        }
        self.samples.extend(packet);
        let extra = self.samples.len().saturating_sub(KEEP);
        self.discard(extra);
    }

    /// The moment the newest sound ends.
    pub fn end(&self) -> Option<i64> {
        self.offset.map(|offset| ((self.first + self.samples.len() as f64 - offset) / PER_UNIT) as i64)
    }

    fn discard(&mut self, count: usize) {
        self.samples.drain(..count);
        self.first += count as f64;
    }

    /// Fills `out` with the sound captured from `time` onwards. Missing sound is silent.
    pub fn read(&mut self, time: i64, out: &mut [Sample]) {
        let Some(offset) = self.offset else { return out.fill([0.0; 2]) };
        let wanted = time as f64 * PER_UNIT + offset;
        let start = match self.read {
            Some(read) if (wanted - read).abs() <= GAP => read,
            _ => wanted,
        };
        let step = 1.0 + ((wanted - start) / f64::from(RATE) * 2.0).clamp(-0.01, 0.01);
        let mut at = start - self.first;
        for cell in out.iter_mut() {
            *cell = self.at(at);
            at += step;
        }
        self.read = Some(at + self.first);
        let used = (at - 4.0).clamp(0.0, self.samples.len() as f64);
        self.discard(used as usize);
    }

    fn at(&self, position: f64) -> Sample {
        if position < 0.0 || position >= self.samples.len() as f64 {
            return [0.0; 2];
        }
        let index = position as usize;
        let t = (position - index as f64) as f32;
        if t == 0.0 {
            return self.samples[index];
        }
        let near = |step: isize| self.samples[index.saturating_add_signed(step).min(self.samples.len() - 1)];
        let (a, b, c, d) = (near(-1), near(0), near(1), near(2));
        std::array::from_fn(|i| {
            let (a, b, c, d) = (a[i], b[i], c[i], d[i]);
            b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
        })
    }

    /// How far this device's clock has moved from the shared one, in milliseconds.
    #[cfg(test)]
    pub fn drift_ms(&self) -> f64 {
        self.offset.map_or(0.0, |offset| (offset - self.initial) * 1000.0 / f64::from(RATE))
    }
}

/// Applies a level change across a block, so it never clicks. Returns the peak.
pub(super) fn ramp(block: &mut [Sample], from: f32, to: f32) -> f32 {
    let length = block.len().max(1) as f32;
    let mut peak = 0f32;
    for (index, sample) in block.iter_mut().enumerate() {
        let gain = from + (to - from) * (index as f32 + 1.0) / length;
        for value in sample.iter_mut() {
            *value *= gain;
            peak = peak.max(value.abs());
        }
    }
    peak
}

pub(super) fn gain(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

pub(super) fn decibels(peak: f32) -> f64 {
    if peak <= 0.000_01 { -100.0 } else { 20.0 * f64::from(peak).log10() }
}

/// Holds the mix just under full scale without changing anything quieter.
pub(super) struct Limiter(f32);

impl Default for Limiter {
    fn default() -> Self {
        Self(1.0)
    }
}

impl Limiter {
    const CEILING: f32 = 0.891; // -1 dBFS
    pub fn apply(&mut self, mix: &[Sample], out: &mut Vec<u8>) {
        out.clear();
        for sample in mix {
            let peak = sample[0].abs().max(sample[1].abs());
            self.0 = (self.0 + (1.0 - self.0) * 0.0002).min(if peak > Self::CEILING { Self::CEILING / peak } else { 1.0 });
            for value in sample {
                out.extend(((value * self.0 * 32_767.0).clamp(-32_768.0, 32_767.0) as i16).to_le_bytes());
            }
        }
    }
}

/// One sound as it arrived, turned into the bytes a track is written with. No limiter and
/// no fader: an extra track is the untouched capture, so anything can be redone from it.
pub(super) fn to_pcm(block: &[Sample], out: &mut Vec<u8>) {
    out.clear();
    for sample in block {
        for value in sample {
            out.extend(((value * 32_767.0).clamp(-32_768.0, 32_767.0) as i16).to_le_bytes());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_extra_track_is_the_sound_as_it_arrived() {
        let mut out = Vec::new();
        to_pcm(&[[0.0, 1.0], [-1.0, 0.5]], &mut out);
        let read: Vec<i16> = out.chunks_exact(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]])).collect();
        assert_eq!(read, [0, 32_767, -32_767, 16_383]);
        // Anything past full scale is held there rather than wrapping round to the other end.
        to_pcm(&[[4.0, -4.0]], &mut out);
        let read: Vec<i16> = out.chunks_exact(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]])).collect();
        assert_eq!(read, [32_767, -32_768]);
        // Writing again replaces what was there, so a block is never sent twice.
        assert_eq!(out.len(), 4);
    }

    /// Plays `seconds` of a device whose clock runs `ppm` fast, with a click every second.
    fn device(ppm: f64, seconds: usize, jitter: bool) -> Vec<(usize, f32)> {
        let mut ring = Ring::default();
        let mut heard = Vec::new();
        let mut written = 0usize;
        let rate = f64::from(RATE) * (1.0 + ppm / 1e6);
        let delay = SECOND / 10;
        for block in 0..seconds * 30 {
            let now = block as i64 * SECOND / 30 + SECOND;
            while (written as f64 + 480.0) / rate * SECOND as f64 + SECOND as f64 <= now as f64 {
                let captured = SECOND + (written as f64 / rate * SECOND as f64) as i64;
                let wobble = if jitter { (written / 480 % 5) as i64 * SECOND / 2000 } else { 0 };
                let packet: Vec<_> = (written..written + 480).map(|index| {
                    let phase = (index as f64 / rate).fract();
                    let value = if phase < 0.005 && index > 480 { 0.5 } else { 0.0 };
                    [value; 2]
                }).collect();
                ring.push(captured + wobble, &packet);
                written += 480;
            }
            let mut out = [[0.0; 2]; 1600];
            ring.read(now - delay, &mut out);
            heard.extend(out.iter().enumerate().map(|(i, s)| (block * 1600 + i, s[0])));
        }
        heard
    }

    fn clicks(heard: &[(usize, f32)]) -> Vec<usize> {
        let mut found: Vec<usize> = Vec::new();
        for &(index, value) in heard {
            if value > 0.25 && found.last().is_none_or(|last| index - last > 12_000) {
                found.push(index);
            }
        }
        found
    }

    #[test]
    fn drifting_devices_stay_together() {
        // Ten minutes at ±200 ppm would put these two 240 ms apart without correction.
        let runs = [-200.0, 200.0].map(|ppm| clicks(&device(ppm, 600, true)));
        for found in &runs {
            assert!(found.len() > 590, "{}", found.len());
            for (index, &at) in found.iter().enumerate() {
                let second = (at as f64 - 4800.0) / 48_000.0;
                let error = (second - second.round()).abs() * 1000.0;
                assert!(index < 3 || error < 6.0, "click {index} is {error:.2} ms out");
            }
        }
    }

    #[test]
    fn a_dropout_is_silent_and_timing_recovers() {
        let mut ring = Ring::default();
        let tone = [[0.5f32; 2]; 480];
        for packet in (0..100).filter(|packet| !(40..60).contains(packet)) {
            ring.push(packet * SECOND / 100, &tone);
        }
        assert_eq!(ring.gaps, 1);
        let mut out = vec![[0.0; 2]; 4800];
        ring.read(45 * SECOND / 100, &mut out);
        assert!(out.iter().all(|s| s[0].abs() < 0.01));
        ring.read(70 * SECOND / 100, &mut out);
        assert!(out[10..4700].iter().all(|s| (s[0] - 0.5).abs() < 0.01));
    }

    #[test]
    fn an_empty_or_late_device_is_silent() {
        let mut out = [[1.0; 2]; 64];
        Ring::default().read(0, &mut out);
        assert_eq!(out, [[0.0; 2]; 64]);
        let mut ring = Ring::default();
        ring.push(0, &[[0.5; 2]; 480]);
        ring.read(SECOND, &mut out);
        assert_eq!(out, [[0.0; 2]; 64]);
    }

    #[test]
    fn gain_changes_ramp_and_peaks_are_limited() {
        let mut block = [[1.0; 2]; 100];
        assert_eq!(ramp(&mut block, 0.0, 1.0), 1.0);
        assert!(block.windows(2).all(|pair| pair[1][0] - pair[0][0] < 0.011));
        assert!((decibels(gain(-12.0)) + 12.0).abs() < 0.01);
        let mut pcm = Vec::new();
        Limiter::default().apply(&[[3.0, -3.0], [0.1, 0.1]], &mut pcm);
        assert!(pcm.chunks_exact(2).all(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() <= 29_200));
        Limiter::default().apply(&[[0.25, 0.25]], &mut pcm);
        assert_eq!(i16::from_le_bytes([pcm[0], pcm[1]]), 8191);
    }
}
