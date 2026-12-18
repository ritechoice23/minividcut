#[cfg(test)]
use sha2::{Digest, Sha256};

#[test]
fn timestamps_do_not_accumulate_rounding_error() {
    assert_eq!(timestamp_ns(108_000, 0), 3_600_000_000_000);
    assert_eq!(timestamp_ns(108_000, 100), 3_600_360_000_000);
    assert_eq!(timestamp_ns(108_000, -100), 3_599_640_000_000);
}

#[test]
fn frames_and_stereo_tones_repeat_with_one_marker_per_second() {
    let run = || {
        let mut hash = Sha256::new();
        let mut image = vec![0; 320 * 180 * 3 / 2];
        for tick in 0..91 {
            render(&mut image, 320, 180, tick);
            let audio = tone(tick);
            assert_eq!(audio.len(), 1600 * 4);
            assert_eq!(audio.iter().any(|&s| s != 0), tick % 30 == 0);
            assert_eq!(image[319], if tick % 30 == 0 { 235 } else { 16 });
            let counter = (0..32).fold(0, |n, bit| n | (u32::from(image[bit * 8] == 235) << bit));
            assert_eq!(counter, tick);
            hash.update(&image);
            hash.update(audio);
            hash.update(timestamp_ns(tick, 50).to_le_bytes());
        }
        hash.finalize()
    };
    assert_eq!(run(), run());
}
// A synthetic 30 fps camera with an independently adjustable device clock.
#[cfg(test)]
fn timestamp_ns(tick: u32, drift_ppm: i32) -> u64 {
    u64::from(tick) * (1_000_000 + drift_ppm) as u64 * 1000 / 30
}

// NV12 with a 32-bit frame counter in the top row of blocks and a moving stripe.
// The entire background flashes for one frame at each whole second.
pub(super) fn render(frame: &mut [u8], width: usize, height: usize, tick: u32) {
    let (y, uv) = frame.split_at_mut(width * height);
    uv.fill(128);
    y.fill(if tick % 30 == 0 { 235 } else { 16 });
    for row in y.chunks_exact_mut(width).take(16) {
        for bit in 0..32 {
            row[bit * 8..bit * 8 + 8].fill(if tick & (1 << bit) != 0 { 235 } else { 16 });
        }
    }
    let x = (tick as usize * 7) % (width - 16);
    for row in y.chunks_exact_mut(width).skip(16) {
        row[x..x + 16].fill(128);
    }
}

// A 10 ms 1 kHz marker at 48 kHz, signed little-endian stereo.
pub(super) fn tone(tick: u32) -> [u8; 6400] {
    let mut pcm = [0; 6400];
    if tick % 30 == 0 {
        for (i, pair) in pcm.chunks_exact_mut(4).take(480).enumerate() {
            let sample = if i % 48 < 24 { 8192i16 } else { -8192i16 };
            pair[..2].copy_from_slice(&sample.to_le_bytes());
            pair[2..].copy_from_slice(&sample.to_le_bytes());
        }
    }
    pcm
}
