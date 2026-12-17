use super::*;

/// A predictable noise source, so a failure can be looked at again.
struct Noise(u32);

impl Noise {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 8) as f32 / 8_388_608.0 - 1.0
    }
}

/// The transform the slow and obvious way, to check the fast one against.
fn plain(samples: &[f32; SPAN], bin: usize) -> Complex {
    let mut sum = Complex::ZERO;
    for (index, &sample) in samples.iter().enumerate() {
        let angle = -2.0 * std::f64::consts::PI * bin as f64 * index as f64 / SPAN as f64;
        sum = sum.add(Complex { re: sample * angle.cos() as f32, im: sample * angle.sin() as f32 });
    }
    sum
}

#[test]
fn the_transform_agrees_with_the_plain_one_and_undoes_itself() {
    let mut noise = Noise(7);
    let samples: [f32; SPAN] = std::array::from_fn(|_| noise.next());
    let transform = Transform::new();
    let bins = transform.spectrum(&samples);
    for bin in [0, 1, 2, 37, BINS / 2, BINS - 2, BINS - 1] {
        let wanted = plain(&samples, bin);
        let worst = (bins[bin].re - wanted.re).abs().max((bins[bin].im - wanted.im).abs());
        assert!(worst < 0.02, "bin {bin}: {:?} against {:?}", (bins[bin].re, bins[bin].im), (wanted.re, wanted.im));
    }
    // And back again, including the half of the spectrum that is left out as a repeat.
    let back = transform.samples(&bins);
    let worst = samples.iter().zip(&back).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
    assert!(worst < 1e-4, "{worst}");
}

/// A room, as the sound of the speakers reaches the microphone: the direct sound, then
/// reflections off the walls getting weaker as they go, over 74 ms. Scattered rather than
/// solid, which is both how a room's early reflections really arrive and cheap enough to
/// convolve in a test. 12 ms of nothing comes first, standing for the output's own
/// buffering, which is the part of the delay the filter has to find for itself.
fn room() -> Vec<f32> {
    let mut noise = Noise(11);
    let mut path = vec![0.0; 3576];
    path[576] = 0.5;
    let mut at = 576;
    while at < 3576 {
        at += 8 + (noise.next().abs() * 60.0) as usize;
        if at >= 3576 {
            break;
        }
        let decay = (-5.0 * (at - 576) as f32 / 3000.0).exp();
        path[at] = noise.next() * decay * 0.5;
    }
    path
}

/// Where the path is not silent, so the convolution can skip the rest of it.
fn taps(path: &[f32]) -> Vec<(usize, f32)> {
    path.iter().enumerate().filter(|(_, weight)| weight.abs() > 1e-9).map(|(at, &weight)| (at, weight)).collect()
}

/// Speech-like: a voice is a train of pulses at the pitch, shaped by the resonances of a
/// mouth, with breath between the words. Pulses matter here: they put energy at every
/// frequency at once, which is what an adaptive filter has to learn from. A tone would
/// only ever teach it about one bin.
fn talking(samples: usize, seed: u32, pitch: f32) -> Vec<Sample> {
    let mut noise = Noise(seed);
    let mut phase = 0.0f32;
    // Three resonances, each a two-pole filter held just inside being unstable.
    let mouth = [(620.0f32, 0.97f32), (1340.0, 0.95), (2600.0, 0.93)];
    let mut history = [[0.0f32; 2]; 3];
    (0..samples)
        .map(|index| {
            let time = index as f32 / 48_000.0;
            let step = (pitch + pitch * 0.15 * (time * 2.3).sin()) / 48_000.0;
            phase += step;
            // One pulse per cycle, and breath all the while.
            let pulse = if phase >= 1.0 {
                phase -= 1.0;
                1.0
            } else {
                0.0
            } + noise.next() * 0.05;
            let mut value = 0.0;
            for (resonance, (frequency, decay)) in history.iter_mut().zip(mouth) {
                let angle = std::f32::consts::TAU * frequency / 48_000.0;
                let out = pulse + 2.0 * decay * angle.cos() * resonance[0] - decay * decay * resonance[1];
                *resonance = [out, resonance[0]];
                value += out * (1.0 - decay);
            }
            // Words, with the gaps between them: a voice is not on all the time.
            let loud = (time * 1.7).sin() + 0.6 * (time * 4.3).sin();
            let envelope = (loud * 0.5 + 0.35).clamp(0.0, 1.0);
            let value = (value * 0.5 * envelope).clamp(-1.0, 1.0);
            [value, value]
        })
        .collect()
}

/// Plays `far` into `room` and gives back what a microphone a metre away would hear.
fn echoed(far: &[Sample], path: &[f32]) -> Vec<Sample> {
    let mono: Vec<f32> = far.iter().map(|sample| (sample[0] + sample[1]) * 0.5).collect();
    let taps = taps(path);
    (0..mono.len())
        .map(|index| {
            let mut sum = 0.0;
            for &(step, weight) in &taps {
                if index >= step {
                    sum += mono[index - step] * weight;
                }
            }
            [sum, sum]
        })
        .collect()
}

fn power(block: &[Sample]) -> f64 {
    block.iter().map(|sample| f64::from(sample[0]) * f64::from(sample[0])).sum()
}

/// Feeds the canceller in the sizes the frame loop uses, and gives back what came out.
fn run(canceller: &mut Canceller, mic: &[Sample], far: &[Sample]) -> Vec<Sample> {
    let mut out = Vec::with_capacity(mic.len());
    for (mic, far) in mic.chunks(1600).zip(far.chunks(1600)) {
        let mut block = mic.to_vec();
        canceller.cancel(&mut block, far);
        out.extend(block);
    }
    out
}

#[test]
fn an_echo_of_what_was_played_is_taken_back_out() {
    let seconds = 12;
    let far = talking(48_000 * seconds, 3, 110.0);
    let mic = echoed(&far, &room());
    let mut canceller = Canceller::default();
    let left = run(&mut canceller, &mic, &far);
    // The last two seconds, by when it has had time to settle.
    let tail = 48_000 * (seconds - 2);
    let erle = 10.0 * (power(&mic[tail..]) / power(&left[tail..]).max(1e-12)).log10();
    assert!(erle >= 25.0, "only {erle:.1} dB was removed");
    // And what the panel would be showing agrees with what was measured.
    assert!((canceller.removed() - erle).abs() < 6.0, "panel said {:.1}, measured {erle:.1}", canceller.removed());
}

#[test]
fn a_voice_at_the_microphone_comes_through_whole() {
    let seconds = 14;
    let far = talking(48_000 * seconds, 3, 110.0);
    let echo = echoed(&far, &room());
    // Somebody near the microphone starts talking once the filter has settled, and is the
    // louder of the two by about 6 dB, as a person at the microphone would be.
    let near: Vec<Sample> = talking(48_000 * seconds, 23, 190.0).iter().map(|s| [s[0] * 2.0, s[1] * 2.0]).collect();
    let quiet = 48_000 * 8;
    let mic: Vec<Sample> = echo
        .iter()
        .zip(&near)
        .enumerate()
        .map(|(index, (echo, near))| if index < quiet { *echo } else { [echo[0] + near[0], echo[1] + near[1]] })
        .collect();
    let mut canceller = Canceller::default();
    let left = run(&mut canceller, &mic, &far);

    // Lined up with what went in: the output lags by exactly `BLOCK` and nothing else, so
    // what is left over and above the near voice is the echo that was not removed.
    let from = quiet + 48_000 * 2;
    let residue: Vec<Sample> = (from..mic.len() - BLOCK).map(|at| [left[at + BLOCK][0] - near[at][0], 0.0]).collect();
    let erle = 10.0 * (power(&echo[from..]) / power(&residue).max(1e-12)).log10();
    assert!(erle >= 15.0, "only {erle:.1} dB of the echo was removed while both were talking");

    // And the near voice itself is neither ducked nor chewed while that happens.
    let loss = 10.0 * (power(&near[from..]) / power(&left[from + BLOCK..]).max(1e-12)).log10();
    assert!(loss.abs() <= 1.0, "the near voice changed by {loss:.2} dB");
}

#[test]
fn nothing_is_touched_when_nothing_was_played() {
    let voice = talking(48_000 * 2, 5, 300.0);
    let silence = vec![[0.0f32; 2]; voice.len()];
    let mut canceller = Canceller::default();
    let left = run(&mut canceller, &voice, &silence);
    // Everything but the lag at the start comes through exactly as it went in.
    let lag = BLOCK;
    for (index, (sent, back)) in voice.iter().zip(&left[lag..]).enumerate() {
        assert!((sent[0] - back[0]).abs() < 1e-6, "sample {index}: {} became {}", sent[0], back[0]);
    }
    assert_eq!(canceller.removed(), 0.0);
}

#[test]
fn the_lag_is_exactly_what_it_says_it_is() {
    // A single click, to see where it comes out.
    let mut mic = vec![[0.0f32; 2]; 48_000];
    mic[1000] = [1.0, 1.0];
    let mut canceller = Canceller::default();
    let left = run(&mut canceller, &mic, &vec![[0.0f32; 2]; mic.len()]);
    let at = left.iter().position(|sample| sample[0].abs() > 0.5).expect("the click never came out");
    assert_eq!(at, 1000 + BLOCK);
    assert_eq!(DELAY, SECOND * BLOCK as i64 / 48_000);
}

#[test]
#[ignore = "a look at how fast it settles, not a check"]
fn watch_it_settle() {
    let path = room();
    let far = talking(48_000 * 14, 3, 200.0);
    let mic = echoed(&far, &path);
    let mut canceller = Canceller::default();
    for second in 0..14 {
        let from = second * 48_000;
        let mic = &mic[from..from + 48_000];
        let mut block = mic.to_vec();
        for (mic, far) in block.chunks_mut(1600).zip(far[from..from + 48_000].chunks(1600)) {
            canceller.cancel(mic, far);
        }
        let erle = 10.0 * (power(mic) / power(&block).max(1e-12)).log10();
        println!("second {second}: {erle:6.2} dB measured, panel {:5.2}, best {:.5}", canceller.removed(), canceller.best);
    }
}
