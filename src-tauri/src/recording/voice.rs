//! Clean voice: takes steady noise out of a microphone and evens out how loud someone is.
use super::{clock::SECOND, mixer::Sample};
use nnnoiseless::DenoiseState;
use std::collections::VecDeque;

const BLOCK: usize = DenoiseState::FRAME_SIZE;
/// Cleaning happens in 10 ms blocks and needs one more to look ahead. Reading the
/// microphone this much earlier keeps it level with every other sound.
pub(super) const LATENCY: i64 = SECOND / 50;
/// Speech is brought towards -20 dBFS, but never by more than about 10 dB.
const TARGET: f32 = 3_277.0;
const RANGE: (f32, f32) = (0.35, 3.2);

pub(super) struct Voice {
    model: Box<DenoiseState<'static>>,
    waiting: Vec<f32>,
    ready: VecDeque<f32>,
    level: f32,
}

impl Default for Voice {
    fn default() -> Self {
        Self { model: DenoiseState::new(), waiting: Vec::with_capacity(BLOCK), ready: [0.0; BLOCK].into(), level: 1.0 }
    }
}

impl Voice {
    pub fn clean(&mut self, block: &mut [Sample]) {
        for sample in block {
            self.waiting.push((sample[0] + sample[1]) * 16_384.0);
            if self.waiting.len() == BLOCK {
                self.step();
            }
            // One block is always in hand, so this never runs dry.
            *sample = [self.ready.pop_front().unwrap_or_default() / 32_768.0; 2];
        }
    }

    fn step(&mut self) {
        let mut out = [0.0; BLOCK];
        let speaking = self.model.process_frame(&mut out, &self.waiting);
        self.waiting.clear();
        let before = self.level;
        let loudness = (out.iter().map(|value| value * value).sum::<f32>() / BLOCK as f32).sqrt();
        // Pauses must not turn the level up, or every breath would jump out.
        if speaking > 0.7 && loudness > 60.0 {
            let wanted = (TARGET / loudness).clamp(RANGE.0, RANGE.1);
            self.level += (wanted - self.level) * if wanted < self.level { 0.05 } else { 0.01 };
        }
        let step = (self.level - before) / BLOCK as f32;
        self.ready.extend(out.iter().enumerate().map(|(index, value)| value * (before + step * index as f32)));
    }
}

#[test]
fn noise_goes_away_and_nothing_runs_dry() {
    let mut seed = 7u32;
    let mut noise = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 16) as f32 / 65_536.0 * 0.1 - 0.05
    };
    let mut voice = Voice::default();
    let power = |block: &[Sample]| (block.iter().map(|s| s[0] * s[0]).sum::<f32>() / block.len() as f32).sqrt();
    let (mut before, mut after) = (0.0, 0.0);
    // The model takes a few seconds to learn what the noise sounds like.
    for round in 0..300 {
        let mut block: Vec<Sample> = (0..[1600, 800, 1601][round % 3]).map(|_| [noise(); 2]).collect();
        before = power(&block);
        voice.clean(&mut block);
        after = power(&block);
        assert_eq!(voice.waiting.len() + voice.ready.len(), BLOCK);
    }
    assert!(after < before / 100.0, "{before} {after}");
}
