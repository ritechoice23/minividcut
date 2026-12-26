//! A webcam's own exposure, white balance and focus on Mac and Linux.
//!
//! Every USB camera speaks the same small language for these, which Linux offers through its
//! driver and a Mac through the USB connection itself. `Knobs` is that language: numbered knobs
//! with a range. What is offered above it matches Windows, where exposure counts in stops.
use crate::recording::feed::{lock, Control, VideoFeed};

#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(i32)]
pub(super) enum Knob {
    ExposureMode,
    /// Lets the camera drop its frame rate in a dim room, which shows as lag and smeared movement.
    ExposurePriority,
    /// In steps of a ten thousandth of a second.
    Exposure,
    WhiteAuto,
    White,
    FocusAuto,
    Focus,
}
use Knob::*;

pub(super) struct Range {
    pub min: i32,
    pub max: i32,
    pub step: i32,
}

pub(super) trait Knobs {
    /// The exposure modes that mean automatic, the most common first. 1 is manual everywhere.
    const AUTOMATIC: [i32; 2];
    fn range(&self, knob: Knob) -> Option<Range>;
    fn get(&self, knob: Knob) -> Option<i32>;
    fn put(&self, knob: Knob, value: i32) -> bool;
}

const MANUAL: i32 = 1;
const SECOND: f64 = 10_000.0;
/// The name people see, the knob that switches it to automatic, and the knob itself.
const SETTINGS: [(&str, Knob, Knob); 3] = [("exposure", ExposureMode, Exposure), ("whiteBalance", WhiteAuto, White), ("focus", FocusAuto, Focus)];

fn stops(time: i32) -> i32 {
    (f64::from(time.max(1)) / SECOND).log2().round() as i32
}

/// Whatever the camera was set to before comes back when this goes.
pub(super) struct Controls<K: Knobs> {
    knobs: K,
    original: Vec<(Knob, i32)>,
}

impl<K: Knobs> Controls<K> {
    pub fn new(knobs: K) -> Self {
        // Automatic switches come after their values, because a value is refused while its switch is on.
        let original = [Exposure, White, Focus, ExposureMode, WhiteAuto, FocusAuto, ExposurePriority]
            .into_iter()
            .filter_map(|knob| Some((knob, knobs.get(knob)?)))
            .collect();
        if knobs.get(ExposurePriority).is_some_and(|value| value != 0) {
            knobs.put(ExposurePriority, 0);
        }
        Self { knobs, original }
    }

    fn automatic(&self, switch: Knob) -> Option<bool> {
        self.knobs.get(switch).map(|value| if switch == ExposureMode { value != MANUAL } else { value != 0 })
    }

    pub fn list(&self) -> Vec<Control> {
        SETTINGS
            .into_iter()
            .filter_map(|(id, switch, knob)| {
                let range = self.knobs.range(knob).filter(|range| range.max > range.min)?;
                let value = self.knobs.get(knob)?;
                let auto = self.automatic(switch);
                let (min, max, step, value) = match knob {
                    Exposure => (stops(range.min), stops(range.max), 1, stops(value)),
                    _ => (range.min, range.max, range.step.max(1), value),
                };
                (max > min).then(|| Control { id, min, max, step, value: value.clamp(min, max), auto: auto.unwrap_or(false), can_auto: auto.is_some(), can_manual: true })
            })
            .collect()
    }

    fn set(&self, id: &str, value: Option<i32>) {
        let Some((_, switch, knob)) = SETTINGS.into_iter().find(|setting| setting.0 == id) else { return };
        let Some(value) = value else {
            if switch == ExposureMode {
                let _ = K::AUTOMATIC.into_iter().any(|mode| self.knobs.put(switch, mode));
            } else {
                self.knobs.put(switch, 1);
            }
            return;
        };
        let Some(range) = self.knobs.range(knob) else { return };
        if self.automatic(switch) == Some(true) {
            self.knobs.put(switch, if switch == ExposureMode { MANUAL } else { 0 });
        }
        let wanted = if knob == Exposure { (SECOND * f64::from(value.clamp(-20, 10)).exp2()).round() as i32 } else { value };
        let step = range.step.max(1);
        self.knobs.put(knob, range.min + (wanted.clamp(range.min, range.max) - range.min) / step * step);
    }

    /// Does what was asked for since the last picture.
    pub fn tend(&self, feed: &VideoFeed) {
        let requests = std::mem::take(&mut *lock(&feed.requests));
        if !requests.is_empty() {
            requests.iter().for_each(|(id, value)| self.set(id, *value));
            *lock(&feed.controls) = self.list();
        }
    }
}

impl<K: Knobs> Drop for Controls<K> {
    fn drop(&mut self) {
        let changed = |&(knob, value): &(Knob, i32)| self.knobs.get(knob) != Some(value);
        if !self.original.iter().any(changed) {
            return;
        }
        // Values first, which needs the switches off, then the switches as they were.
        for (_, switch, knob) in SETTINGS {
            if let Some(entry) = self.original.iter().find(|entry| entry.0 == knob).filter(|entry| changed(entry)) {
                if self.automatic(switch) == Some(true) {
                    self.knobs.put(switch, if switch == ExposureMode { MANUAL } else { 0 });
                }
                self.knobs.put(knob, entry.1);
            }
        }
        for &(knob, value) in self.original.iter().filter(|entry| matches!(entry.0, ExposureMode | WhiteAuto | FocusAuto | ExposurePriority)) {
            if self.knobs.get(knob) != Some(value) {
                self.knobs.put(knob, value);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, rc::Rc};

    /// A camera that refuses a value while its automatic switch is on, as real ones do.
    #[derive(Clone)]
    struct Fake(Rc<RefCell<[Option<i32>; 7]>>);
    impl Knobs for Fake {
        const AUTOMATIC: [i32; 2] = [3, 0];
        fn range(&self, knob: Knob) -> Option<Range> {
            let (min, max, step) = match knob {
                Exposure => (3, 2047, 1),
                White => (2000, 6500, 10),
                _ => return None,
            };
            Some(Range { min, max, step })
        }
        fn get(&self, knob: Knob) -> Option<i32> {
            self.0.borrow()[knob as usize]
        }
        fn put(&self, knob: Knob, value: i32) -> bool {
            let held = match knob {
                Exposure => self.get(ExposureMode) != Some(1),
                White => self.get(WhiteAuto) == Some(1),
                // This one only knows aperture priority.
                ExposureMode => value == 0,
                _ => false,
            };
            if !held {
                self.0.borrow_mut()[knob as usize] = Some(value);
            }
            !held
        }
    }

    #[test]
    fn a_camera_is_set_by_hand_and_given_back_as_it_was() {
        let before = [Some(3), Some(1), Some(250), Some(1), Some(4000), None, None];
        let camera = Fake(Rc::new(RefCell::new(before)));
        let controls = Controls::new(camera.clone());
        assert_eq!(camera.get(ExposurePriority), Some(0), "it keeps its frame rate");
        let feed = VideoFeed::new(true);
        let ask = |id: &str, value| {
            lock(&feed.requests).push((id.to_string(), value));
            controls.tend(&feed);
            lock(&feed.controls).iter().find(|control| control.id == id).cloned().unwrap()
        };
        let listed = controls.list();
        assert_eq!(listed.iter().map(|control| control.id).collect::<Vec<_>>(), ["exposure", "whiteBalance"], "no focus knob");
        assert_eq!((listed[0].min, listed[0].max, listed[0].value, listed[0].auto), (-12, -2, -5, true));

        let exposure = ask("exposure", Some(-6));
        assert_eq!((exposure.value, exposure.auto), (-6, false));
        assert_eq!(camera.get(Exposure), Some(156), "a 64th of a second");
        assert!(ask("exposure", None).auto);
        assert_eq!(camera.get(ExposureMode), Some(3));
        ask("exposure", Some(-20));
        assert_eq!(camera.get(Exposure), Some(3), "no shorter than the camera can");
        let white = ask("whiteBalance", Some(5005));
        assert_eq!((white.value, white.auto), (5000, false));

        drop(controls);
        assert_eq!(*camera.0.borrow(), before);
    }
}
