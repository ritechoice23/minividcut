//! Studio voice: what a recorded voice is put through after the take, to sound like it was
//! spoken into decent equipment in a treated room rather than into whatever was to hand.
//!
//! Nothing here runs while recording. The take is already safe on disk by the time any of
//! this is asked for, so it can take as long as it needs, work in whole passes, and be
//! thrown away and done again differently.
//!
//! The order is the order a person would use: take out what should not be there, then
//! shape what is left, then even it out, then set the level last. Setting the level last
//! is the whole point of the two passes — everything before it changes how loud the result
//! is, so the one gain that hits the target can only be worked out once they have run.
use super::mixer::Sample;
use std::io::{self, Read, Seek, Write};

/// Everything here is at the one rate the recorder works in.
const RATE: f64 = 48_000.0;
/// Where a voice lives, as against rumble below it and hiss above it.
const BODY: (f64, f64) = (300.0, 3_000.0);
/// Where sibilance lives: the part of "s" that hurts.
const SHARP: (f64, f64) = (5_000.0, 9_000.0);

/// How loud the finished sound should be. One number across the product: a take that goes
/// straight on through Clips is then not levelled a second time.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Target {
    /// What everything else here aims at, and what social platforms play at.
    #[default]
    Standard,
    /// Spoken-word services play quieter.
    Podcast,
}

impl Target {
    /// Integrated loudness to aim for, LUFS.
    pub fn loudness(self) -> f64 {
        match self {
            Self::Standard => -14.0,
            Self::Podcast => -16.0,
        }
    }
}

/// Nothing is allowed past this, measured the way a player's converter would see it.
pub(super) const CEILING: f64 = -1.0;

/// What sort of voice this is, measured before anything is done to it.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Measured {
    /// Integrated loudness, LUFS.
    pub loudness: f64,
    /// The quiet between the words, dBFS. A long way down means a good room.
    pub noise: f64,
    /// Rumble below the voice, dB against the body of it.
    pub rumble: f64,
    /// Sibilance, dB against the body of it. Above about -8 it is already too much.
    pub sibilance: f64,
    /// What is above 8 kHz, dB against the body. A long way down means a dull microphone
    /// or a codec that threw the top end away.
    pub air: f64,
    /// Seconds of sound this was measured over.
    pub seconds: f64,
}

/// What the chain will do, worked out from the voice and how far the Amount slider is
/// pushed. Every figure here can be read and argued with, which is the point of settling
/// them before anything runs rather than hiding them inside the filters.
#[derive(Clone, Copy, Debug)]
pub(super) struct Settings {
    /// Where the high-pass sits, Hz.
    pub rumble_from: f64,
    /// How much is taken out of the muddy part, dB (negative).
    pub body_cut: f64,
    /// How much presence is added, dB.
    pub presence: f64,
    /// How much air is added above 8 kHz, dB.
    pub air: f64,
    /// Where the de-esser starts working, dBFS of the sharp band. Worked out from how
    /// loud this voice actually is, not from full scale: the same person recorded quietly
    /// has to be de-essed in the same places as when they were recorded loud.
    pub ess_from: f64,
    /// How hard it pulls sibilance down once it is working.
    pub ess_ratio: f64,
    /// Where the compressor starts working, dBFS, and again from the voice rather than
    /// from full scale.
    pub squeeze_from: f64,
    pub squeeze_ratio: f64,
    /// Loudness to finish at, LUFS, and the true-peak ceiling in dBTP.
    pub target: f64,
}

/// Decides what to do about a voice. `amount` runs 0 (Natural) to 1 (Polished): it moves
/// the shaping and the squeezing together, and never the target, which is a fixed promise.
pub(super) fn settings(measured: &Measured, amount: f64, target: Target) -> Settings {
    let amount = amount.clamp(0.0, 1.0);
    // A voice with rumble under it needs the high-pass higher. One with none is left alone
    // as far down as is safe, because a man's voice has real sound at 80 Hz.
    let rumble_from = if measured.rumble > -12.0 {
        120.0
    } else if measured.rumble > -24.0 {
        85.0
    } else {
        70.0
    };
    // Only cut mud where there is mud: a thin voice is made worse by this, not better.
    let muddy = ((measured.rumble + 20.0) / 10.0).clamp(0.0, 1.0);
    // Air is added only where it is missing, which is what stops a bright microphone
    // turning into a harsh one.
    let missing_air = ((-20.0 - measured.air) / 7.0).clamp(0.0, 1.0);
    // Sibilance above -8 dB against the body is already too much, and a sharp voice gets a
    // lower threshold rather than a harder ratio, which sounds like a lisp.
    let sharp = ((measured.sibilance + 14.0) / 6.0).clamp(0.0, 1.0);
    Settings {
        rumble_from,
        body_cut: -(1.0 + 2.5 * amount) * muddy,
        presence: (1.0 + 2.5 * amount) * (1.0 - 0.4 * sharp),
        air: (2.0 + 5.0 * amount) * missing_air,
        // The sharp band sits `sibilance` below the voice, and the "s" sounds themselves
        // stand above that again. Starting a little over where the band usually sits is
        // what catches them and leaves the rest of the band alone.
        ess_from: measured.loudness + measured.sibilance + 14.0 - 6.0 * amount - 16.0 * sharp,
        ess_ratio: 2.0 + 2.0 * amount,
        // Speech runs about ten decibels over its own loudness. Natural catches only what
        // stands above that; Polished takes hold of most of the words. A noisy room is
        // squeezed less, or the noise between the words comes up with the voice.
        squeeze_from: measured.loudness + 10.0 - 6.0 * amount + ((measured.noise + 70.0) / 25.0).clamp(0.0, 1.0) * 3.0,
        squeeze_ratio: 1.8 + 1.7 * amount,
        target: target.loudness(),
    }
}

/// A two-pole filter section. Everything in the chain is made of these.
#[derive(Clone, Copy, Default)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    x: [f64; 2],
    y: [f64; 2],
}

impl Biquad {
    /// From the usual cookbook, with `b` already divided through by `a0`.
    fn build(b: [f64; 3], a: [f64; 3]) -> Self {
        Self { b: b.map(|value| value / a[0]), a: [a[1] / a[0], a[2] / a[0]], x: [0.0; 2], y: [0.0; 2] }
    }

    fn parts(hz: f64, q: f64) -> (f64, f64, f64) {
        let w = std::f64::consts::TAU * hz / RATE;
        (w.cos(), w.sin() / (2.0 * q), w.sin())
    }

    fn high_pass(hz: f64, q: f64) -> Self {
        let (cos, alpha, _) = Self::parts(hz, q);
        Self::build([(1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0], [1.0 + alpha, -2.0 * cos, 1.0 - alpha])
    }

    fn band_pass(hz: f64, q: f64) -> Self {
        let (cos, alpha, _) = Self::parts(hz, q);
        Self::build([alpha, 0.0, -alpha], [1.0 + alpha, -2.0 * cos, 1.0 - alpha])
    }

    fn peaking(hz: f64, q: f64, decibels: f64) -> Self {
        let a = 10f64.powf(decibels / 40.0);
        let (cos, alpha, _) = Self::parts(hz, q);
        Self::build([1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a], [1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a])
    }

    fn low_pass(hz: f64, q: f64) -> Self {
        let (cos, alpha, _) = Self::parts(hz, q);
        Self::build([(1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0], [1.0 + alpha, -2.0 * cos, 1.0 - alpha])
    }

    fn high_shelf(hz: f64, decibels: f64) -> Self {
        let a = 10f64.powf(decibels / 40.0);
        let (cos, _, _) = Self::parts(hz, 0.707);
        let beta = 2.0 * a.sqrt() * (std::f64::consts::TAU * hz / RATE).sin() / (2.0 * 0.707);
        Self::build(
            [
                a * (a + 1.0 + (a - 1.0) * cos + beta),
                -2.0 * a * (a - 1.0 + (a + 1.0) * cos),
                a * (a + 1.0 + (a - 1.0) * cos - beta),
            ],
            [a + 1.0 - (a - 1.0) * cos + beta, 2.0 * (a - 1.0 - (a + 1.0) * cos), a + 1.0 - (a - 1.0) * cos - beta],
        )
    }

    /// Changes what this filter does without losing where it is, so the sound carries on
    /// through it rather than restarting with a click.
    fn retune(&mut self, shape: Self) {
        (self.b, self.a) = (shape.b, shape.a);
    }

    fn run(&mut self, input: f64) -> f64 {
        let out =
            self.b[0] * input + self.b[1] * self.x[0] + self.b[2] * self.x[1] - self.a[0] * self.y[0] - self.a[1] * self.y[1];
        self.x = [input, self.x[0]];
        self.y = [out, self.y[0]];
        out
    }
}

/// The two sections that together make a four-pole Butterworth: flat in the pass band and
/// then 24 dB an octave, which is steep enough that a band holds what its name says and
/// not its neighbours' leavings. Two poles is not — that was tried, and "air" read loud on
/// a microphone with no top end at all.
const BUTTERWORTH: [f64; 2] = [0.541_196_1, 1.306_563_0];

/// A range of the sound, taken out so it can be looked at or worked on by itself.
#[derive(Clone)]
struct Band(Vec<Biquad>);

impl Band {
    fn below(hz: f64) -> Self {
        Self(BUTTERWORTH.iter().map(|&q| Biquad::low_pass(hz, q)).collect())
    }

    fn above(hz: f64) -> Self {
        Self(BUTTERWORTH.iter().map(|&q| Biquad::high_pass(hz, q)).collect())
    }

    fn between(range: (f64, f64)) -> Self {
        let mut band = Self::above(range.0);
        band.0.extend(Self::below(range.1).0);
        band
    }

    fn run(&mut self, input: f64) -> f64 {
        self.0.iter_mut().fold(input, |value, section| section.run(value))
    }
}

fn decibels(value: f64) -> f64 {
    20.0 * value.max(1e-12).log10()
}

fn gain(decibels: f64) -> f64 {
    10f64.powf(decibels / 20.0)
}

/// Loudness to ITU-R BS.1770-4: the sound through a weighting that stands in for how an
/// ear judges it, in 400 ms windows three quarters overlapped, with the quiet windows
/// gated out so pauses do not make a recording look quieter than it sounds.
pub(super) struct Loudness {
    weighting: [[Biquad; 2]; 2],
    sums: [f64; 2],
    taken: usize,
    /// Sums of squares for each tenth of a second, the last four kept.
    pieces: std::collections::VecDeque<[f64; 2]>,
    /// Mean square of every window that has gone by.
    windows: Vec<f64>,
}

/// A tenth of a second: four of them make one window.
const PIECE: usize = 4_800;

impl Default for Loudness {
    fn default() -> Self {
        // The two sections the standard names, at 48 kHz. They are given as numbers rather
        // than as a formula, so they are written out as numbers here too.
        let shelf = Biquad {
            b: [1.535_124_859_586_97, -2.691_696_189_406_38, 1.198_392_810_852_85],
            a: [-1.690_659_293_182_41, 0.732_480_774_215_85],
            x: [0.0; 2],
            y: [0.0; 2],
        };
        let cut = Biquad { b: [1.0, -2.0, 1.0], a: [-1.990_047_454_833_98, 0.990_072_250_366_21], x: [0.0; 2], y: [0.0; 2] };
        Self {
            weighting: [[shelf, cut], [shelf, cut]],
            sums: [0.0; 2],
            taken: 0,
            pieces: std::collections::VecDeque::new(),
            windows: Vec::new(),
        }
    }
}

impl Loudness {
    pub fn feed(&mut self, block: &[Sample]) {
        for sample in block {
            for channel in 0..2 {
                let [shelf, cut] = &mut self.weighting[channel];
                let weighted = cut.run(shelf.run(f64::from(sample[channel])));
                self.sums[channel] += weighted * weighted;
            }
            self.taken += 1;
            if self.taken < PIECE {
                continue;
            }
            self.pieces.push_back(self.sums);
            (self.sums, self.taken) = ([0.0; 2], 0);
            if self.pieces.len() > 4 {
                self.pieces.pop_front();
            }
            if self.pieces.len() == 4 {
                // Both channels count the same, so the window is simply their sum.
                let square: f64 = self.pieces.iter().map(|piece| piece[0] + piece[1]).sum();
                self.windows.push(square / (4.0 * PIECE as f64));
            }
        }
    }

    fn say(square: f64) -> f64 {
        -0.691 + 10.0 * square.max(1e-12).log10()
    }

    /// LUFS over everything fed in, or very quiet indeed when there was nothing.
    pub fn integrated(&self) -> f64 {
        let mean = |windows: &[f64]| windows.iter().sum::<f64>() / windows.len() as f64;
        // Silence is left out first, then anything more than 10 dB below what is left,
        // which is what stops a long pause counting as part of the performance.
        let loud: Vec<f64> = self.windows.iter().copied().filter(|&square| Self::say(square) > -70.0).collect();
        if loud.is_empty() {
            return -70.0;
        }
        let gate = Self::say(mean(&loud)) - 10.0;
        let kept: Vec<f64> = loud.iter().copied().filter(|&square| Self::say(square) > gate).collect();
        if kept.is_empty() {
            return -70.0;
        }
        Self::say(mean(&kept))
    }
}

/// How many points are worked out between each pair of samples, and how long the filter
/// that works them out is. The standard asks for four times and about this many taps.
const PHASES: usize = 4;
const TAPS: usize = 12;

/// The loudest the sound really gets, which is not the loudest sample: a converter draws a
/// curve through the samples and that curve can go higher than any of them.
pub(super) struct TruePeak {
    filter: [[f64; TAPS]; PHASES],
    past: [[f64; TAPS]; 2],
    worst: f64,
}

impl Default for TruePeak {
    fn default() -> Self {
        let middle = (TAPS - 1) as f64 / 2.0;
        let filter = std::array::from_fn(|phase| {
            std::array::from_fn(|tap| {
                let at = tap as f64 - middle - phase as f64 / PHASES as f64;
                let sinc = if at.abs() < 1e-9 { 1.0 } else { (std::f64::consts::PI * at).sin() / (std::f64::consts::PI * at) };
                // A Blackman window, so the filter stops rather than ringing on for ever.
                let w = std::f64::consts::TAU * tap as f64 / (TAPS - 1) as f64;
                sinc * (0.42 - 0.5 * w.cos() + 0.08 * (2.0 * w).cos())
            })
        });
        Self { filter, past: [[0.0; TAPS]; 2], worst: 0.0 }
    }
}

impl TruePeak {
    pub fn feed(&mut self, block: &[Sample]) {
        for sample in block {
            for (channel, &side) in sample.iter().enumerate() {
                let value = f64::from(side);
                self.remember(channel, value);
                self.worst = self.worst.max(value.abs().max(self.between(channel)));
            }
        }
    }

    /// How high the curve goes around this one sample, in a line with those before it. The
    /// filter looks both ways, so the answer belongs to a moment about half its length
    /// back; the stage that uses this leaves far more room than that.
    ///
    fn at(&mut self, sample: Sample) -> f64 {
        let mut highest = 0.0f64;

        for (channel, &side) in sample.iter().enumerate() {
            let value = f64::from(side);
            self.remember(channel, value);
            highest = highest.max(value.abs());
            highest = highest.max(self.between(channel));
        }
        highest
    }

    fn remember(&mut self, channel: usize, value: f64) {
        let past = &mut self.past[channel];
        past.copy_within(1.., 0);
        past[TAPS - 1] = value;
    }

    fn between(&self, channel: usize) -> f64 {
        self.filter
            .iter()
            .map(|phase| phase.iter().zip(&self.past[channel]).map(|(weight, old)| weight * old).sum::<f64>().abs())
            .fold(0.0, f64::max)
    }

    /// dBTP.
    pub fn highest(&self) -> f64 {
        decibels(self.worst)
    }
}

/// A tenth of a second, which is long enough for a syllable and short enough that a pause
/// between words is still seen as a pause.
const WINDOW: usize = 4_800;

/// Listens to a voice and says what sort of voice it is. The bands are rough on purpose:
/// nothing here is a figure anybody reads, they only choose where the filters go.
pub(super) struct Listener {
    loudness: Loudness,
    low: [Band; 2],
    body: [Band; 2],
    sharp: [Band; 2],
    air: [Band; 2],
    /// Sums of squares for the window being filled: all of it, then each band.
    sums: [f64; 5],
    taken: usize,
    windows: Vec<[f64; 5]>,
}

impl Default for Listener {
    fn default() -> Self {
        let two = |make: &dyn Fn() -> Band| [make(), make()];
        Self {
            loudness: Loudness::default(),
            low: two(&|| Band::below(90.0)),
            body: two(&|| Band::between(BODY)),
            sharp: two(&|| Band::between(SHARP)),
            air: two(&|| Band::above(9_000.0)),
            sums: [0.0; 5],
            taken: 0,
            windows: Vec::new(),
        }
    }
}

impl Listener {
    pub fn feed(&mut self, block: &[Sample]) {
        self.loudness.feed(block);
        for sample in block {
            for channel in 0..2 {
                let value = f64::from(sample[channel]);
                let bands = [
                    value,
                    self.low[channel].run(value),
                    self.body[channel].run(value),
                    self.sharp[channel].run(value),
                    self.air[channel].run(value),
                ];
                for (sum, band) in self.sums.iter_mut().zip(bands) {
                    *sum += band * band;
                }
            }
            self.taken += 1;
            if self.taken == WINDOW {
                self.windows.push(self.sums.map(|sum| sum / (2.0 * WINDOW as f64)));
                (self.sums, self.taken) = ([0.0; 5], 0);
            }
        }
    }

    pub fn finish(&self) -> Measured {
        let seconds = self.windows.len() as f64 * WINDOW as f64 / RATE;
        if self.windows.is_empty() {
            return Measured { loudness: -70.0, noise: -120.0, seconds, ..Measured::default() };
        }
        let mut order: Vec<f64> = self.windows.iter().map(|window| window[0]).collect();
        order.sort_by(f64::total_cmp);
        let at = |part: f64| order[((order.len() - 1) as f64 * part) as usize];
        // The quiet between the words, not the quietest single moment, which is usually a
        // gap in the file rather than the room.
        let noise = 10.0 * at(0.1).max(1e-15).log10();
        // The bands are judged on the loud windows only. Measuring them over the pauses
        // would describe the room, and it is the voice that is being shaped.
        let speaking = at(0.7);
        let loud: Vec<&[f64; 5]> = self.windows.iter().filter(|window| window[0] >= speaking).collect();
        let mean = |band: usize| loud.iter().map(|window| window[band]).sum::<f64>() / loud.len() as f64;
        let body = mean(2).max(1e-15);
        let against = |band: usize| 10.0 * (mean(band).max(1e-15) / body).log10();
        Measured {
            loudness: self.loudness.integrated(),
            noise,
            rumble: against(1),
            sibilance: against(3),
            air: against(4),
            seconds,
        }
    }
}

/// Turns a time into the weight a follower leans on its own past with.
fn coefficient(seconds: f64) -> f64 {
    (-1.0 / (seconds * RATE)).exp()
}

/// Follows a level up quickly and down slowly, or the other way about, depending which
/// way round the two times are given.
fn follow(held: f64, value: f64, rising: f64, falling: f64) -> f64 {
    let weight = if value > held { rising } else { falling };
    value + (held - value) * weight
}

/// The chain itself, run block by block. Given the same settings and the same sound it
/// gives the same sound back every time, which is what lets it be run once to find out how
/// loud the result is and again to make it.
pub(super) struct Chain {
    settings: Settings,
    rumble: [Band; 2],
    mud: [Biquad; 2],
    presence: [Biquad; 2],
    air: [Biquad; 2],
    /// Listens for sibilance, and the filter that takes it down when it hears it.
    ///
    /// It has to be a filter the sound passes through, not a band taken out and subtracted
    /// again: a band taken out comes back turned in phase, and adding a turned copy of
    /// something to itself makes it louder. That was tried, and a voice with too much "s"
    /// came out with half as much again.
    ess: [Biquad; 2],
    ess_cut: [Biquad; 2],
    ess_level: f64,
    /// Samples until the cut is set again. Setting it every sample would cost more than
    /// the rest of the chain and change nothing anybody could hear.
    ess_since: usize,
    squeeze_level: f64,
    /// What the quiet-passage detector of the compressor leans on.
    squeeze_gain: f64,
}

impl Chain {
    pub fn new(settings: Settings) -> Self {
        let middle = (SHARP.0 * SHARP.1).sqrt();
        let two = |make: &dyn Fn() -> Biquad| [make(), make()];
        Self {
            settings,
            rumble: [Band::above(settings.rumble_from), Band::above(settings.rumble_from)],
            // Wide and shallow: a narrow cut here is audible as a hole.
            mud: two(&|| Biquad::peaking(260.0, 0.8, settings.body_cut)),
            presence: two(&|| Biquad::peaking(3_600.0, 0.9, settings.presence)),
            air: two(&|| Biquad::high_shelf(8_500.0, settings.air)),
            ess: two(&|| Biquad::band_pass(middle, middle / (SHARP.1 - SHARP.0))),
            ess_cut: two(&|| Biquad::peaking(middle, middle / (SHARP.1 - SHARP.0), 0.0)),
            ess_level: 0.0,
            ess_since: 0,
            squeeze_level: 0.0,
            squeeze_gain: 1.0,
        }
    }

    /// Everything but the level. The level is set afterwards, once this has run and said
    /// how loud what it made is.
    pub fn run(&mut self, block: &mut [Sample]) {
        let (ess_up, ess_down) = (coefficient(0.001), coefficient(0.05));
        let (up, down) = (coefficient(0.005), coefficient(0.12));
        let middle = (SHARP.0 * SHARP.1).sqrt();
        let quality = middle / (SHARP.1 - SHARP.0);
        for sample in block.iter_mut() {
            let mut shaped = [0.0f64; 2];
            let mut sharp = [0.0f64; 2];
            for channel in 0..2 {
                let mut value = f64::from(sample[channel]);
                value = self.rumble[channel].run(value);
                value = self.mud[channel].run(value);
                value = self.presence[channel].run(value);
                value = self.air[channel].run(value);
                shaped[channel] = value;
                sharp[channel] = self.ess[channel].run(value);
            }

            // How much "s" there is at this moment, and how deep the cut needs to be. The
            // level is already smoothed, so the depth moves smoothly with it.
            let heard = ((sharp[0] + sharp[1]) * 0.5).abs();
            self.ess_level = follow(self.ess_level, heard, ess_up, ess_down);
            let over = decibels(self.ess_level) - self.settings.ess_from;
            let depth = if over > 0.0 { (-over * (1.0 - 1.0 / self.settings.ess_ratio)).max(-14.0) } else { 0.0 };
            if self.ess_since == 0 {
                let shape = Biquad::peaking(middle, quality, depth);
                for cut in &mut self.ess_cut {
                    cut.retune(shape);
                }
            }
            self.ess_since = (self.ess_since + 1) % 64;
            for channel in 0..2 {
                shaped[channel] = self.ess_cut[channel].run(shaped[channel]);
            }

            // Then one compressor across the lot, on what both channels have in common so
            // the two never drift apart from each other.
            let heard = ((shaped[0] + shaped[1]) * 0.5).abs();
            self.squeeze_level = follow(self.squeeze_level, heard, up, down);
            let over = decibels(self.squeeze_level) - self.settings.squeeze_from;
            // A soft knee: the last few decibels before the threshold are eased into, so
            // nobody can hear where it starts.
            const KNEE: f64 = 6.0;
            let wanted = if over <= -KNEE / 2.0 {
                0.0
            } else if over >= KNEE / 2.0 {
                -over * (1.0 - 1.0 / self.settings.squeeze_ratio)
            } else {
                let into = over + KNEE / 2.0;
                -(1.0 - 1.0 / self.settings.squeeze_ratio) * into * into / (2.0 * KNEE)
            };
            self.squeeze_gain = gain(wanted);
            for channel in 0..2 {
                sample[channel] = (shaped[channel] * self.squeeze_gain) as f32;
            }
        }
    }
}

/// How far ahead the last stage looks, so it can start getting out of the way before a
/// peak arrives instead of cutting the top off it.
const LOOKAHEAD: usize = 96;
/// Aimed a little under what it promises, because a gain that is still on its way down
/// when the peak lands would otherwise let it through.
const ROOM: f64 = 0.4;

/// The last stage: brings the sound to the loudness that was asked for, and holds it under
/// the ceiling. What comes out is lined up with what went in — the looking ahead is paid
/// for by priming it, not by moving the sound.
pub(super) struct Finish {
    level: f64,
    ceiling: f64,
    waiting: std::collections::VecDeque<Sample>,
    /// What each waiting sample needs the gain to be by the time it is let out.
    // Increasing queue of gain limits with the sample at which each expires.
    needed: std::collections::VecDeque<(u64, f64)>,
    sent: u64,
    peak: TruePeak,
    gain: f64,
}

impl Finish {
    /// `level` is the gain the loudness pass worked out, `ceiling` the true peak in dBTP.
    pub fn new(level: f64, ceiling: f64) -> Self {
        Self {
            level,
            ceiling: gain(ceiling - ROOM),
            waiting: std::collections::VecDeque::with_capacity(LOOKAHEAD),
            needed: std::collections::VecDeque::with_capacity(LOOKAHEAD + 1),
            sent: 0,
            peak: TruePeak::default(),
            gain: 1.0,
        }
    }

    /// Takes a block in and gives back the same number of samples, the first `LOOKAHEAD`
    /// of the whole run excepted: those are held back once, at the start, and `drain` gives
    /// them up at the end.
    pub fn run(&mut self, block: &[Sample], out: &mut Vec<Sample>) {
        let (up, down) = (coefficient(0.0004), coefficient(0.008));
        for sample in block {
            let loud = [(f64::from(sample[0]) * self.level) as f32, (f64::from(sample[1]) * self.level) as f32];
            // What this moment needs, judged on the curve a player draws through the
            // samples rather than on the samples themselves.
            let highest = self.peak.at(loud);
            let limit = if highest > self.ceiling { self.ceiling / highest } else { 1.0 };
            while self.needed.back().is_some_and(|&(_, old)| old >= limit) {
                self.needed.pop_back();
            }
            self.needed.push_back((self.sent + self.waiting.len() as u64, limit));
            self.waiting.push_back(loud);
            if self.waiting.len() <= LOOKAHEAD {
                continue;
            }
            out.push(self.next(up, down));
        }
    }

    /// Lets go of what is still being held once there is nothing more coming.
    pub fn drain(&mut self, out: &mut Vec<Sample>) {
        let (up, down) = (coefficient(0.0004), coefficient(0.008));
        while !self.waiting.is_empty() {
            out.push(self.next(up, down));
        }
    }

    fn next(&mut self, up: f64, down: f64) -> Sample {
        let (expires, want) = self.needed[0];
        self.gain = follow(self.gain, want, down, up);
        if expires == self.sent {
            self.gain = self.gain.min(want);
            self.needed.pop_front();
        }
        self.sent += 1;
        let sample = self.waiting.pop_front().unwrap_or([0.0; 2]);
        [(f64::from(sample[0]) * self.gain) as f32, (f64::from(sample[1]) * self.gain) as f32]
    }
}

/// What was found and what was done, for the panel to show and for a test to check.
#[derive(Clone, Copy, Debug)]
pub(super) struct Report {
    pub before: Measured,
    pub settings: Settings,
    /// What came out: LUFS and dBTP.
    pub loudness: f64,
    pub peak: f64,
}

// A long take can be gigabytes of PCM. Each pass reuses the same small block.
fn blocks(file: &mut (impl Read + Seek), mut visit: impl FnMut(&mut [Sample]) -> io::Result<()>) -> io::Result<()> {
    file.rewind()?;
    let mut bytes = vec![0; 8192 * 8];
    let mut samples = vec![[0.0; 2]; 8192];
    loop {
        let mut n = 0;
        while n < bytes.len() {
            let read = file.read(&mut bytes[n..])?;
            if read == 0 {
                break;
            }
            n += read;
        }
        if n == 0 {
            return Ok(());
        }
        if n % 8 != 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        let block = &mut samples[..n / 8];
        for (sample, raw) in block.iter_mut().flatten().zip(bytes[..n].chunks_exact(4)) {
            *sample = f32::from_le_bytes(raw.try_into().unwrap());
            if !sample.is_finite() {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
        visit(block)?;
    }
}

fn write_samples(file: &mut impl Write, samples: &[Sample]) -> io::Result<()> {
    for sample in samples.iter().flatten() {
        file.write_all(&sample.to_le_bytes())?;
    }
    Ok(())
}

/// None means a level-matched reference for comparison. All passes have identical length.
pub(super) fn process(
    input: &mut (impl Read + Seek),
    output: &mut (impl Write + Seek),
    amount: Option<f64>,
    target: Target,
) -> io::Result<Report> {
    let mut listener = Listener::default();
    blocks(input, |block| {
        listener.feed(block);
        Ok(())
    })?;
    let before = listener.finish();
    let settings = settings(&before, amount.unwrap_or_default(), target);
    let chain = || (amount.is_some() && before.loudness > -70.0).then(|| Chain::new(settings));
    let mut measured = before.loudness;
    if let Some(mut filters) = chain() {
        let mut meter = Loudness::default();
        blocks(input, |block| {
            filters.run(block);
            meter.feed(block);
            Ok(())
        })?;
        measured = meter.integrated();
    }
    let mut level = if measured <= -70.0 { 1.0 } else { gain(settings.target - measured) };
    let mut out = Vec::with_capacity(8192);
    // Limiting high crest-factor speech changes integrated loudness. Correct only
    // the residual measured after limiting and bound the number of passes.
    let mut retries = 3;
    loop {
        output.rewind()?;
        let mut writer = io::BufWriter::with_capacity(65536, &mut *output);
        let mut filters = chain();
        let mut finish = Finish::new(level, CEILING);
        let (mut loudness, mut peak) = (Loudness::default(), TruePeak::default());
        let mut emit = |samples: &[Sample]| {
            loudness.feed(samples);
            peak.feed(samples);
            write_samples(&mut writer, samples)
        };
        blocks(input, |block| {
            if let Some(filters) = &mut filters {
                filters.run(block);
            }
            out.clear();
            finish.run(block, &mut out);
            emit(&out)
        })?;
        out.clear();
        finish.drain(&mut out);
        emit(&out)?;
        writer.flush()?;
        measured = loudness.integrated();
        let error = settings.target - measured;
        if retries == 0 || measured <= -70.0 || error.abs() < 0.35 {
            return Ok(Report { before, settings, loudness: measured, peak: peak.highest() });
        }
        retries -= 1;
        level *= gain(error.clamp(-3.0, 3.0) * 1.4);
    }
}

#[cfg(test)]
fn polish(voice: &[Sample], amount: f64, target: Target) -> (Vec<Sample>, Report) {
    let mut input = io::Cursor::new(Vec::new());
    write_samples(&mut input, voice).unwrap();
    let mut output = io::Cursor::new(Vec::new());
    let report = process(&mut input, &mut output, Some(amount), target).unwrap();
    let mut result = Vec::new();
    blocks(&mut output, |block| {
        result.extend_from_slice(block);
        Ok(())
    })
    .unwrap();
    (result, report)
}

#[cfg(test)]
#[path = "studio_tests.rs"]
mod tests;
