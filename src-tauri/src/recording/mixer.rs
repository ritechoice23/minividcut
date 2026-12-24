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

    /// Everything that arrived since the last time, for someone who only wants to keep it.
    pub fn take(&mut self) -> Vec<Sample> {
        self.first += self.samples.len() as f64;
        self.samples.drain(..).collect()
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
///
/// It looks about a millisecond ahead, so the level is already coming down when a peak
/// arrives and never overshoots, however far a fader or a boost has pushed the sound. The
/// price is a delay of `Limiter::DELAY`, which the caller reads that much further ahead to
/// cancel out.
pub(super) struct Limiter {
    gain: f32,
    held: VecDeque<Sample>,
    need: VecDeque<f32>,
    low: VecDeque<f32>,
}

impl Default for Limiter {
    fn default() -> Self {
        Self {
            gain: 1.0,
            held: std::iter::repeat_n([0.0; 2], Self::LOOK - 1).collect(),
            need: std::iter::repeat_n(1.0, Self::LOOK).collect(),
            low: std::iter::repeat_n(1.0, Self::LOOK).collect(),
        }
    }
}

impl Limiter {
    const CEILING: f32 = 0.891; // -1 dBFS
    const LOOK: usize = 48; // 1 ms
    /// How much later than it was read the sound comes out, in shared-clock units.
    pub const DELAY: i64 = (Self::LOOK as i64 - 1) * SECOND / RATE as i64;
    const RELEASE: f32 = 0.0002;

    pub fn apply(&mut self, mix: &[Sample], out: &mut Vec<u8>) {
        out.clear();
        for sample in mix {
            let peak = sample[0].abs().max(sample[1].abs());
            self.need.pop_front();
            self.need.push_back(if peak > Self::CEILING { Self::CEILING / peak } else { 1.0 });
            // The lowest level any of the last millisecond asked for, smoothed over the same
            // millisecond: it reaches every peak in the window at or below what it needs.
            let lowest = self.need.iter().copied().fold(1.0, f32::min);
            self.low.pop_front();
            self.low.push_back(lowest);
            let smooth = self.low.iter().sum::<f32>() / Self::LOOK as f32;
            self.gain = smooth.min(self.gain + (1.0 - self.gain) * Self::RELEASE);
            self.held.push_back(*sample);
            let Some(old) = self.held.pop_front() else { continue };
            for value in old {
                out.extend(((value * self.gain * 32_767.0).clamp(-32_768.0, 32_767.0) as i16).to_le_bytes());
            }
        }
    }
}

/// What listening to a microphone for a few seconds concluded.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Verdict {
    /// The level that brings this voice to a good loudness, in decibels, replacing any other.
    Level(f64),
    /// Nobody was heard talking.
    Quiet,
}

/// Listens to one microphone before any fader touches it, and works out how loud it should
/// be: the voice's average at a comfortable level, without its loudest moments getting
/// closer to full scale than the limiter likes.
#[derive(Default)]
pub(super) struct Leveler {
    /// Power and peak of each block heard so far.
    blocks: Vec<(f64, f32)>,
    samples: usize,
}

impl Leveler {
    /// How long to listen, in samples.
    pub const LISTEN: usize = RATE as usize * 6;
    const TARGET: f64 = -20.0;
    const PEAK: f64 = -3.0;
    /// The most that can be added: the fader's reach plus the largest boost.
    pub const MOST: f64 = 44.0;
    pub const LEAST: f64 = -30.0;

    pub fn push(&mut self, block: &[Sample]) -> Option<Verdict> {
        if block.is_empty() {
            return None;
        }
        let power = block.iter().map(|s| f64::from(s[0]).powi(2) + f64::from(s[1]).powi(2)).sum::<f64>() / (2 * block.len()) as f64;
        let peak = block.iter().flatten().fold(0f32, |peak, value| peak.max(value.abs()));
        self.blocks.push((power, peak));
        self.samples += block.len();
        (self.samples >= Self::LISTEN).then(|| self.verdict())
    }

    fn verdict(&self) -> Verdict {
        let db = |power: f64| 10.0 * power.max(1e-12).log10();
        let mut sorted: Vec<f64> = self.blocks.iter().map(|(power, _)| db(*power)).collect();
        sorted.sort_by(f64::total_cmp);
        // The room is the quietest tenth. Speech is what stands well above it.
        let floor = sorted[sorted.len() / 10];
        let talking: Vec<&(f64, f32)> = self.blocks.iter().filter(|(power, _)| db(*power) > floor + 12.0 && db(*power) > -70.0).collect();
        if talking.len() * 5 < self.blocks.len() / 3 || talking.len() < 15 {
            return Verdict::Quiet;
        }
        let average = db(talking.iter().map(|(power, _)| power).sum::<f64>() / talking.len() as f64);
        let loudest = decibels(talking.iter().fold(0f32, |peak, (_, block)| peak.max(*block)));
        let wanted = (Self::TARGET - average).min(Self::PEAK - loudest);
        Verdict::Level((wanted.clamp(Self::LEAST, Self::MOST) * 2.0).round() / 2.0)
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
    }

    fn pcm(samples: &[Sample]) -> Vec<i16> {
        let mut out = Vec::new();
        Limiter::default().apply(samples, &mut out);
        out.chunks_exact(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]])).collect()
    }

    #[test]
    fn the_limiter_passes_quiet_sound_unchanged_a_millisecond_late() {
        let read = pcm(&[[0.25; 2]; 400]);
        assert_eq!(read.len(), 800);
        let late = Limiter::LOOK - 1;
        assert!(read[..late * 2].iter().all(|value| *value == 0));
        assert!(read[late * 2..].iter().all(|value| *value == 8191));
        assert_eq!(Limiter::DELAY, late as i64 * SECOND / i64::from(RATE));
    }

    #[test]
    fn a_boosted_burst_never_goes_past_the_ceiling() {
        // Quiet speech, a burst forty times louder than full scale, then quiet again.
        let mut mix: Vec<Sample> = (0..4000).map(|i| [(i as f32 * 0.05).sin() * 0.1; 2]).collect();
        mix.extend((0..300).map(|i| [if i % 2 == 0 { 40.0 } else { -40.0 }; 2]));
        mix.extend((0..24_000).map(|i| [(i as f32 * 0.05).sin() * 0.1; 2]));
        let read = pcm(&mix);
        assert!(read.iter().all(|value| value.unsigned_abs() <= 29_200), "a peak got through");
        // It comes back up afterwards instead of staying turned down.
        let end = &read[read.len() - 400..];
        assert!(end.iter().map(|value| value.unsigned_abs()).max().unwrap() > 3_000);
    }

    /// A voice made of bursts every quarter second over a steady hiss, at `level`.
    fn voice(level: f32, seconds: usize, speaking: bool) -> Vec<Vec<Sample>> {
        (0..seconds * 30).map(|block| {
            let talking = speaking && (block % 8) < 5;
            (0..1600).map(|i| {
                let hiss = ((i * 7919 + block * 104_729) % 200) as f32 / 200.0 - 0.5;
                let tone = if talking { (i as f32 * 0.21).sin() * level } else { 0.0 };
                [tone + hiss * 0.002; 2]
            }).collect()
        }).collect()
    }

    fn listen(blocks: Vec<Vec<Sample>>) -> Option<Verdict> {
        let mut leveler = Leveler::default();
        blocks.iter().find_map(|block| leveler.push(block))
    }

    #[test]
    fn a_quiet_voice_is_brought_up_and_a_loud_one_down() {
        // A tone of amplitude a has a power of a²/2, so 0.01 sits at about -43 dB.
        let Some(Verdict::Level(quiet)) = listen(voice(0.01, 7, true)) else { panic!("no verdict") };
        let Some(Verdict::Level(loud)) = listen(voice(0.6, 7, true)) else { panic!("no verdict") };
        assert!(quiet > 15.0, "{quiet}");
        assert!(loud < 0.0, "{loud}");
        // The quiet one lands near the target loudness once the gain is added.
        let heard = 10.0 * (0.01f64.powi(2) / 2.0).log10() + quiet;
        assert!((heard + 20.0).abs() < 5.0, "{heard}");
        // The loud one is never taken past the peak allowance.
        assert!(decibels(0.6) + loud <= -2.9, "{loud}");
    }

    #[test]
    fn a_silent_room_is_not_mistaken_for_a_voice() {
        assert_eq!(listen(voice(0.3, 7, false)), Some(Verdict::Quiet));
    }

    #[test]
    fn the_leveler_waits_for_enough_sound() {
        let mut leveler = Leveler::default();
        assert_eq!(leveler.push(&[[0.1; 2]; 1600]), None);
        assert_eq!(leveler.push(&[]), None);
    }
}
