use super::*;

/// A predictable noise source, so a failure can be looked at again.
struct Noise(u32);

impl Noise {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(self.0 >> 8) / 8_388_608.0 - 1.0
    }
}

/// A voice as a microphone would deliver it: pulses at a pitch through the resonances of a
/// mouth, with breath, pauses, and whatever faults the caller asks for.
struct Fault {
    /// Level of the whole thing, as a gain.
    level: f64,
    /// Mains hum and desk thumps under it.
    rumble: f64,
    /// Steady hiss.
    hiss: f64,
    /// Extra on the "s" sounds.
    sibilance: f64,
    /// Everything above 8 kHz thrown away, as a dull microphone would.
    dull: bool,
}

impl Default for Fault {
    fn default() -> Self {
        Self { level: 0.2, rumble: 0.0, hiss: 0.0, sibilance: 1.0, dull: false }
    }
}

fn speech(seconds: usize, pitch: f64, fault: &Fault) -> Vec<Sample> {
    let mut noise = Noise(5);
    let mut phase = 0.0;
    let mouth = [(620.0, 0.97), (1_340.0, 0.95), (2_600.0, 0.93)];
    let mut history = [[0.0f64; 2]; 3];
    let mut hiss_filter = Band::between(SHARP);
    let mut dull = Band::below(7_000.0);
    let mut thump = Biquad::band_pass(70.0, 1.2);
    (0..seconds * 48_000)
        .map(|index| {
            let time = index as f64 / 48_000.0;
            phase += (pitch + pitch * 0.15 * (time * 2.3).sin()) / 48_000.0;
            let pulse = if phase >= 1.0 {
                phase -= 1.0;
                1.0
            } else {
                0.0
            };
            let mut value = 0.0;
            for (resonance, (frequency, decay)) in history.iter_mut().zip(mouth) {
                let angle = std::f64::consts::TAU * frequency / 48_000.0;
                let out = pulse + 2.0 * decay * angle.cos() * resonance[0] - decay * decay * resonance[1];
                *resonance = [out, resonance[0]];
                value += out * (1.0 - decay);
            }
            // Words, and the gaps between them.
            let loud = (time * 1.7).sin() + 0.6 * (time * 4.3).sin();
            let envelope = (loud * 0.5 + 0.35).clamp(0.0, 1.0);
            // Sibilance comes on the consonants, which is where the pulses stop.
            // Sibilance comes on the consonants, and on a voice it sits well below the
            // body of the sound. A fixture with more "s" than voice in it would make every
            // judgement below meaningless.
            let ess = hiss_filter.run(noise.next()) * envelope * fault.sibilance * 0.022 * (1.0 + (time * 9.0).sin());
            let mut value = value * 0.5 * envelope + ess;
            if fault.dull {
                value = dull.run(value);
            }
            value = value * fault.level + thump.run(noise.next()) * fault.rumble + noise.next() * fault.hiss;
            let value = value.clamp(-1.0, 1.0) as f32;
            [value, value]
        })
        .collect()
}

fn loudness_of(voice: &[Sample]) -> f64 {
    let mut meter = Loudness::default();
    meter.feed(voice);
    meter.integrated()
}

fn peak_of(voice: &[Sample]) -> f64 {
    let mut meter = TruePeak::default();
    meter.feed(voice);
    meter.highest()
}

#[test]
fn loudness_is_measured_the_way_the_standard_says() {
    let tone = |amplitude: f64, channels: usize| -> Vec<Sample> {
        (0..48_000 * 5)
            .map(|index| {
                let value = (amplitude * (std::f64::consts::TAU * 1_000.0 * index as f64 / 48_000.0).sin()) as f32;
                [value, if channels == 2 { value } else { 0.0 }]
            })
            .collect()
    };
    // The standard's own calibration: a full-scale 1 kHz tone down one channel reads
    // -3.01. It is not -3.01 by arithmetic on the samples; the weighting it is read
    // through lifts 1 kHz by about seven tenths of a decibel, and that is the point of
    // checking against the stated figure rather than against the arithmetic.
    let read = loudness_of(&tone(1.0, 1));
    assert!((read + 3.01).abs() < 0.1, "a full-scale tone down one channel read {read:.2} LKFS, not -3.01");
    // Both channels together are twice the power, which is 3.01 dB more.
    let both = loudness_of(&tone(1.0, 2));
    assert!((both - read - 3.01).abs() < 0.1, "one channel read {read:.2} and two read {both:.2}");

    // Silence is not loud, and a gap does not drag a recording down with it.
    assert_eq!(loudness_of(&vec![[0.0; 2]; 48_000 * 5]), -70.0);
    let quiet = tone(0.1, 2);
    let read = loudness_of(&quiet);
    let mut with_gap = quiet;
    with_gap.extend(vec![[0.0f32; 2]; 48_000 * 10]);
    let gapped = loudness_of(&with_gap);
    assert!((gapped - read).abs() < 0.2, "ten seconds of nothing moved it from {read:.2} to {gapped:.2}");
}

#[test]
fn the_peak_between_the_samples_is_found_as_well_as_the_samples() {
    // Half the sampling rate lands exactly between two samples, so a sine there is read as
    // nothing at all by its samples alone while really reaching full scale.
    let hidden: Vec<Sample> = (0..48_000)
        .map(|index| {
            let value = (0.5 * (std::f64::consts::TAU * 12_000.0 * (index as f64 + 0.5) / 48_000.0).sin()) as f32;
            [value, value]
        })
        .collect();
    let samples = hidden.iter().map(|sample| f64::from(sample[0]).abs()).fold(0.0, f64::max);
    let truth = peak_of(&hidden);
    assert!(truth > decibels(samples) + 0.5, "the samples reached {:.2} dB and the curve only {truth:.2}", decibels(samples));
    assert!((truth + 6.0).abs() < 0.5, "a half-scale sine should peak near -6 dBTP, not {truth:.2}");
}

#[test]
fn a_voice_comes_out_at_the_loudness_that_was_asked_for_and_under_the_ceiling() {
    for (amount, name) in [(0.0, "Natural"), (1.0, "Polished")] {
        for (target, wanted) in [(Target::Standard, -14.0), (Target::Podcast, -16.0)] {
            for level in [0.03, 0.2, 0.7] {
                let voice = speech(8, 110.0, &Fault { level, ..Fault::default() });
                let (out, report) = polish(&voice, amount, target);
                assert_eq!(out.len(), voice.len(), "{name} changed the length");
                assert!(
                    (report.loudness - wanted).abs() <= 1.0,
                    "{name} at {target:?} from {:.1} LUFS landed on {:.2}, not {wanted}",
                    report.before.loudness,
                    report.loudness
                );
                assert!(report.peak <= CEILING, "{name} at {target:?} peaked at {:.2} dBTP", report.peak);
            }
        }
    }
}

#[test]
fn the_sound_does_not_move_against_the_picture() {
    // A click on a known sample has to come out on that same sample: a frame at 30 is
    // 1600 samples, and this allows none at all.
    let mut voice = speech(6, 120.0, &Fault::default());
    for at in [20_000, 100_000, 200_000] {
        voice[at] = [0.9, 0.9];
    }
    let (out, _) = polish(&voice, 1.0, Target::Standard);
    for at in [20_000, 100_000, 200_000] {
        let near = (at - 40..at + 40).max_by(|&a, &b| out[a][0].abs().total_cmp(&out[b][0].abs())).expect("nothing came out");
        assert_eq!(near, at, "a click on sample {at} came out on {near}");
    }
}

#[test]
fn running_the_chain_twice_gives_the_very_same_sound() {
    // The file on disk is read through twice, once to find out how loud the result is and
    // once to make it, so the two runs have to agree exactly.
    let voice = speech(4, 130.0, &Fault::default());
    let settings = settings(
        &Measured { loudness: -24.0, noise: -48.0, rumble: -14.0, sibilance: -10.0, air: -22.0, seconds: 4.0 },
        0.7,
        Target::Standard,
    );
    let once = {
        let mut copy = voice.clone();
        Chain::new(settings).run(&mut copy);
        copy
    };
    let twice = {
        let mut copy = voice.clone();
        Chain::new(settings).run(&mut copy);
        copy
    };
    assert_eq!(once, twice);
    // And in blocks, as a file is read, rather than all at once.
    let mut piecemeal = voice;
    let mut chain = Chain::new(settings);
    for block in piecemeal.chunks_mut(1_600) {
        chain.run(block);
    }
    assert_eq!(once, piecemeal);
}

fn describe(voice: &[Sample]) -> Measured {
    let mut listener = Listener::default();
    listener.feed(voice);
    listener.finish()
}

#[test]
fn what_is_wrong_with_a_voice_is_what_gets_mended() {
    // Rumble under it: a desk being knocked and mains hum.
    let noisy = speech(8, 100.0, &Fault { rumble: 0.25, ..Fault::default() });
    let before = describe(&noisy);
    assert!(before.rumble > -12.0, "the fixture is not rumbly enough to test with: {:.1} dB", before.rumble);
    let after = describe(&polish(&noisy, 0.6, Target::Standard).0);
    assert!(after.rumble < before.rumble - 12.0, "rumble went from {:.1} to {:.1} dB", before.rumble, after.rumble);

    // Too much "s".
    let sharp = speech(8, 190.0, &Fault { sibilance: 3.0, ..Fault::default() });
    let before = describe(&sharp);
    let after = describe(&polish(&sharp, 1.0, Target::Standard).0);
    assert!(after.sibilance < before.sibilance - 2.0, "sibilance went from {:.1} to {:.1} dB", before.sibilance, after.sibilance);

    // A dull microphone, with the top end thrown away.
    let dull = speech(8, 120.0, &Fault { dull: true, ..Fault::default() });
    let before = describe(&dull);
    let after = describe(&polish(&dull, 1.0, Target::Standard).0);
    assert!(after.air > before.air + 2.0, "air went from {:.1} to {:.1} dB", before.air, after.air);
    // And a bright one is left alone rather than made harsh.
    let bright = speech(8, 120.0, &Fault::default());
    let chosen = settings(&describe(&bright), 1.0, Target::Standard);
    assert!(chosen.air < 1.0, "a microphone with its top end already there was given {:.1} dB more", chosen.air);
}

#[test]
fn natural_really_is_gentler_than_polished() {
    let voice = speech(8, 115.0, &Fault { rumble: 0.1, sibilance: 2.0, dull: true, ..Fault::default() });
    let measured = describe(&voice);
    let (natural, polished) = (settings(&measured, 0.0, Target::Standard), settings(&measured, 1.0, Target::Standard));
    assert!(polished.presence > natural.presence);
    assert!(polished.air > natural.air);
    assert!(polished.squeeze_ratio > natural.squeeze_ratio);
    assert!(polished.squeeze_from < natural.squeeze_from);
    assert!(polished.ess_from < natural.ess_from);
    // But both land on the same loudness: the slider shapes the sound, never the level.
    assert_eq!(natural.target, polished.target);
    for amount in [0.0, 1.0] {
        let report = polish(&voice, amount, Target::Standard).1;
        assert!((report.loudness + 14.0).abs() <= 1.0, "amount {amount} landed on {:.2} LUFS", report.loudness);
    }
}

#[test]
fn a_take_with_nothing_in_it_is_left_alone_rather_than_turned_up() {
    // Silence has no loudness to correct towards, and lifting it by 50 dB to try would
    // turn a quiet room into a gale.
    let (out, report) = polish(&vec![[0.0f32; 2]; 48_000 * 3], 1.0, Target::Standard);
    assert_eq!(out.len(), 48_000 * 3);
    assert!(out.iter().all(|sample| sample[0].abs() < 1e-6), "silence came back loud");
    assert_eq!(report.loudness, -70.0);
}

#[test]
#[ignore = "a look at what the fixtures measure, not a check"]
fn what_the_fixtures_look_like() {
    for (name, fault) in [
        ("plain", Fault::default()),
        ("rumbly", Fault { rumble: 0.25, ..Fault::default() }),
        ("sharp", Fault { sibilance: 3.0, ..Fault::default() }),
        ("dull", Fault { dull: true, ..Fault::default() }),
        ("dull and sharp", Fault { dull: true, sibilance: 2.0, rumble: 0.1, ..Fault::default() }),
        ("hissy", Fault { hiss: 0.004, ..Fault::default() }),
    ] {
        let voice = speech(8, 115.0, &fault);
        let m = describe(&voice);
        let after = describe(&polish(&voice, 1.0, Target::Standard).0);
        println!(
            "{name:>15}: loud {:6.1}  noise {:6.1}  rumble {:6.1}>{:6.1}  ess {:6.1}>{:6.1}  air {:6.1}>{:6.1}",
            m.loudness, m.noise, m.rumble, after.rumble, m.sibilance, after.sibilance, m.air, after.air
        );
    }
}

#[test]
fn below_gate_noise_is_never_amplified() {
    let quiet = vec![[0.000001; 2]; 48000];
    let out = polish(&quiet, 1.0, Target::Standard).0;
    assert_eq!(out[100], quiet[100]);
}

#[test]
fn intersample_peak_is_measured_even_when_followed_by_silence() {
    let mut signal = vec![[0.0; 2]; 32];
    signal[10..12].fill([0.8; 2]);
    assert!(peak_of(&signal) > -0.5);
}
