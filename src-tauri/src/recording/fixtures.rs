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
