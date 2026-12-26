//! Which of the sizes and speeds a camera offers to use, the same on every system that lets us choose.

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Mode {
    pub index: u32,
    pub width: u32,
    pub height: u32,
    pub rate: f64,
    pub compressed: bool,
}

/// Prefers full frame rate, then the size closest to `target`, then cheap decoding.
pub(super) fn best(modes: &[Mode], target: u32, fps: u32) -> Option<Mode> {
    let cost = |mode: &Mode| {
        let slow = (29.0 - mode.rate).max(0.0) * 100.0
            + (f64::from(fps) - 1.0 - mode.rate).max(0.0) * 3.0;
        let size = f64::from(mode.height) / f64::from(target);
        let size = if size >= 1.0 { (size - 1.0) * 200.0 } else { (1.0 / size - 1.0) * 300.0 };
        let shape = (f64::from(mode.width) / f64::from(mode.height) - 16.0 / 9.0).abs() * 60.0;
        let fast = (mode.rate - f64::from(fps) - 1.0).max(0.0) * 2.0;
        slow + size + shape + fast + if mode.compressed { 1.0 } else { 0.0 }
    };
    modes.iter().copied().min_by(|a, b| cost(a).total_cmp(&cost(b)))
}

#[test]
fn camera_modes_favour_smooth_pictures_near_the_wanted_size() {
    let mode = |index, width, height, rate, compressed| Mode { index, width, height, rate, compressed };
    let modes = [
        mode(0, 640, 480, 30.0, false),
        mode(1, 1920, 1080, 5.0, false),
        mode(2, 1920, 1080, 30.0, true),
        mode(3, 1280, 720, 30.0, true),
        mode(4, 1280, 720, 10.0, false),
        mode(5, 3840, 2160, 30.0, true),
    ];
    assert_eq!(best(&modes, 1080, 30).unwrap().index, 2);
    assert_eq!(best(&modes, 720, 30).unwrap().index, 3);
    assert_eq!(best(&modes[..2], 1080, 30).unwrap().index, 0);
    assert!(best(&[], 1080, 30).is_none());
    let smooth = [mode(0, 1920, 1080, 30.0, false), mode(1, 1920, 1080, 60.0, true)];
    assert_eq!(best(&smooth, 1080, 60).unwrap().index, 1);
    assert_eq!(best(&modes, 2160, 30).unwrap().index, 5);
}
