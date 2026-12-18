//! Shared timeline in units of 100 ns.
pub(super) use super::platform::clock::now;
pub(super) const SECOND: i64 = 10_000_000;
pub(super) const RATE: u32 = 48_000;

/// The moment tick `n` is due. Derived from the count, so rounding never accumulates.
pub(super) fn tick(base: i64, n: u64, fps: u32) -> i64 {
    base + (i128::from(n) * i128::from(SECOND) / i128::from(fps)) as i64
}

#[test]
fn ticks_and_audio_samples_never_drift_apart() {
    for fps in [30, 60] {
        assert_eq!(RATE % fps, 0);
        let hour = u64::from(fps) * 3600;
        assert_eq!(tick(7, hour, fps), 7 + 3600 * SECOND);
        assert_eq!(hour * u64::from(RATE / fps), 3600 * u64::from(RATE));
    }
    let first = now();
    assert!(now() >= first);
}
