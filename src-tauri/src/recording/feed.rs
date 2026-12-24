//! What every live input shares: a stop request, a typed failure and recent frames.
use super::{
    clock::{now, SECOND},
    compositor::Frame,
    mixer::{Ring, Sample},
};
use recording_picture::turn::{turn, turned_size};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU8, Ordering::Relaxed},
        Arc, Mutex, MutexGuard, PoisonError, Weak,
    },
    time::{Duration, Instant},
};

/// A worker that panicked must not take the rest of a take down with it.
pub(super) fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Reason {
    Denied,
    Busy,
    Lost,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Failure {
    pub reason: Reason,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Status {
    Opening,
    Live,
    /// Nothing has arrived for half a second. The last picture still shows.
    Stalled,
    /// Blank in the recording.
    Lost,
    Released,
}

/// Life cycle of the thread that owns one device.
#[derive(Default)]
pub(super) struct Line {
    stop: AtomicBool,
    closed: AtomicBool,
    last: AtomicI64,
    failure: Mutex<Option<Failure>>,
}

impl Line {
    pub fn stopping(&self) -> bool {
        self.stop.load(Relaxed)
    }
    pub fn stop(&self) {
        self.stop.store(true, Relaxed);
    }
    pub fn close(&self, result: Result<(), Failure>) {
        if let Err(error) = result {
            self.fail(error);
        }
        self.closed.store(true, Relaxed);
    }
    pub fn fail(&self, failure: Failure) {
        lock(&self.failure).get_or_insert(failure);
    }
    pub fn failure(&self) -> Option<Failure> {
        lock(&self.failure).clone()
    }
    pub fn closed(&self) -> bool {
        self.closed.load(Relaxed)
    }
    /// When something last arrived.
    pub fn latest(&self) -> i64 {
        self.last.load(Relaxed)
    }
    pub fn arrived(&self) {
        self.last.store(now(), Relaxed);
    }
    /// Waits for the device to be released, so it can be opened again right away.
    pub fn wait(&self, limit: Duration) -> bool {
        let end = Instant::now() + limit;
        while !self.closed.load(Relaxed) && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(5));
        }
        self.closed.load(Relaxed)
    }
    /// `steady` inputs always deliver; a still screen or silent speaker does not.
    pub fn status(&self, steady: bool) -> Status {
        if lock(&self.failure).is_some() || self.closed.load(Relaxed) {
            return Status::Lost;
        }
        match self.last.load(Relaxed) {
            0 => Status::Opening,
            last if steady && now() - last > SECOND => Status::Lost,
            last if steady && now() - last > SECOND / 2 => Status::Stalled,
            _ => Status::Live,
        }
    }
}

/// One setting the camera itself offers, with the range the device reported.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Control {
    pub id: &'static str,
    pub min: i32,
    pub max: i32,
    pub step: i32,
    pub value: i32,
    pub auto: bool,
    pub can_auto: bool,
    pub can_manual: bool,
}

/// How much of the past a feed keeps. The frame loop composes what was captured a
/// `engine::DELAY` ago, so anything shorter than that quietly serves a newer picture and
/// the video runs ahead of the sound. Six frames covered 200 ms at 30 fps and only 100 ms
/// at 60, which is why this is a length of time and not a number of frames.
pub(super) const HELD: i64 = SECOND / 5;
/// Never fewer, so a source that delivers slowly still has something to show.
const LEAST: usize = 3;
/// Nor more memory than this per source: 4K at 60 frames, while a slow phone makes every other
/// camera wait. The phone itself holds far less, because its pictures arrive when they are due.
const HOARD: usize = 352 * 1024 * 1024;

#[derive(Default)]
pub(super) struct VideoFeed {
    pub line: Line,
    pub steady: bool,
    frames: Mutex<VecDeque<Arc<Frame>>>,
    held: AtomicI64,
    /// How long after it was captured the quickest recent picture got here.
    late: AtomicI64,
    spare: Mutex<Vec<Vec<u8>>>,
    pub mode: Mutex<String>,
    pub controls: Mutex<Vec<Control>>,
    /// Changes waiting for the camera's own thread. `None` means automatic.
    pub requests: Mutex<Vec<(String, Option<i32>)>>,
    pub cursor: AtomicBool,
    pub shield: AtomicBool,
    /// Clockwise quarter turns chosen by hand, for a camera that is mounted sideways.
    pub turn: AtomicU8,
    /// Quarter turns the device itself asks for, because it knows it is being held sideways.
    pub tilt: AtomicU8,
}

impl VideoFeed {
    pub fn new(steady: bool) -> Arc<Self> {
        Arc::new(Self { steady, cursor: AtomicBool::new(true), ..Self::default() })
    }

    pub fn buffer(&self) -> Vec<u8> {
        lock(&self.spare).pop().unwrap_or_default()
    }

    pub fn hold(&self, delay: i64) {
        let held = (delay + SECOND / 20).max(HELD);
        debug_assert!(held > delay);
        self.held.store(held, Relaxed);
    }

    /// Turned here, once, so the preview, the file, the crop tool and background removal
    /// all see the same picture.
    fn upright(&self, frame: Frame) -> Frame {
        let quarters = (self.turn.load(Relaxed) + self.tilt.load(Relaxed)) % 4;
        if quarters == 0 {
            return frame;
        }
        let mut data = self.buffer();
        turn(&frame.data, frame.width, frame.height, quarters, &mut data);
        let (width, height) = turned_size(frame.width, frame.height, quarters);
        let upright = Frame { width, height, data, ..frame };
        self.keep(frame.data);
        upright
    }

    fn keep(&self, data: Vec<u8>) {
        let mut spare = lock(&self.spare);
        if spare.len() < 2 {
            spare.push(data);
        }
    }

    pub fn push(&self, frame: Frame) {
        let frame = self.upright(frame);
        let most = (HOARD / frame.data.len().max(1)).clamp(LEAST, 64);
        let newest = frame.time;
        let mut frames = lock(&self.frames);
        // A picture that took long to get here is needed that much sooner, so what is left of the
        // wait is all that has to be held. Made-up times count as no delay at all.
        let late = Some(now() - newest).filter(|late| (0..=SECOND).contains(late)).unwrap_or(0);
        let quickest = self.late.load(Relaxed);
        let late = if frames.is_empty() || late < quickest { late } else { quickest + (late - quickest) / 64 };
        self.late.store(late, Relaxed);
        let held = (self.held.load(Relaxed) - late).max(HELD);
        frames.push_back(Arc::new(frame));
        // Everything older than the delay goes. Over the memory they are allowed, the frames
        // are thinned out instead: losing the oldest would let the picture run ahead of the sound.
        while frames.len() > LEAST {
            let spent = if newest - frames[1].time >= held {
                0
            } else if frames.len() > most {
                (1..frames.len() - 1).min_by_key(|at| frames[at + 1].time - frames[at - 1].time).unwrap_or(0)
            } else {
                break;
            };
            let Some(old) = frames.remove(spent) else { break };
            if let Ok(old) = Arc::try_unwrap(old) {
                self.keep(old.data);
            }
        }
        self.line.arrived();
    }

    #[cfg(test)]
    fn oldest(&self) -> i64 {
        lock(&self.frames).front().map_or(0, |frame| frame.time)
    }

    /// The newest picture, or the newest one captured by `time`.
    pub fn frame(&self, time: Option<i64>) -> Option<Arc<Frame>> {
        if self.line.status(self.steady) == Status::Lost {
            return None;
        }
        let frames = lock(&self.frames);
        match time {
            None => frames.back(),
            Some(time) => frames.iter().rev().find(|frame| frame.time <= time).or(frames.front()),
        }
        .cloned()
    }
}

#[derive(Default)]
pub(super) struct AudioFeed {
    pub line: Line,
    pub steady: bool,
    pub ring: Mutex<Ring>,
    /// The device that opened, as Core Audio names it.
    pub device: Mutex<String>,
    /// Reading a ring uses it up, so everyone who listens gets a copy of their own.
    /// Monitoring holds one, echo cancellation another, and measurements more.
    pub listeners: Mutex<Vec<Weak<Mutex<Ring>>>>,
}

impl AudioFeed {
    pub fn push(&self, time: i64, samples: &[Sample]) {
        lock(&self.ring).push(time, samples);
        // A tap whose ring has been dropped is forgotten here, so nothing has to unregister.
        lock(&self.listeners).retain(|listener| match listener.upgrade() {
            Some(ring) => {
                lock(&ring).push(time, samples);
                true
            }
            None => false,
        });
        self.line.arrived();
    }

    /// The same sound again from here on, until the returned ring is dropped.
    pub fn tap(&self) -> Arc<Mutex<Ring>> {
        let ring: Arc<Mutex<Ring>> = Arc::default();
        lock(&self.listeners).push(Arc::downgrade(&ring));
        ring
    }

    #[cfg(test)]
    pub fn heard(&self) -> usize {
        lock(&self.listeners).iter().filter(|listener| listener.strong_count() > 0).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(time: i64) -> Frame {
        Frame { width: 2, height: 2, data: vec![0; 6], time, bt709: true, full_range: false }
    }

    #[test]
    fn frames_are_chosen_by_capture_time() {
        let feed = VideoFeed::new(true);
        assert_eq!(feed.line.status(true), Status::Opening);
        let step = SECOND / 30;
        (1..=20).for_each(|number| feed.push(frame(number * step)));
        assert_eq!(feed.frame(None).unwrap().time, 20 * step);
        assert_eq!(feed.frame(Some(step * 15 + 5)).unwrap().time, 15 * step);
        // Asked for something older than anything held, the oldest is better than nothing.
        assert_eq!(feed.frame(Some(1)).unwrap().time, feed.oldest());
    }

    #[test]
    fn the_delayed_frame_is_still_there_at_every_rate() {
        for fps in [24, 30, 60, 120] {
            let feed = VideoFeed::new(true);
            let step = SECOND / fps;
            (1..=200).for_each(|number| feed.push(frame(number * step)));
            let wanted = feed.frame(None).unwrap().time - super::super::engine::DELAY;
            let found = feed.frame(Some(wanted)).unwrap();
            // What the frame loop asks for is held, not quietly replaced by a newer one.
            assert!(found.time <= wanted && wanted - found.time < step, "{fps} fps: got {} for {wanted}", found.time);
            // And no more of it than the delay needs.
            let held = lock(&feed.frames).len();
            assert!(held <= (fps * HELD / SECOND) as usize + 2, "{fps} fps kept {held}");
        }
    }

    #[test]
    fn phone_delay_keeps_the_requested_frame_up_to_4k60_and_8k() {
        for (width, height, fps) in [(3840, 2160, 30), (1920, 1080, 60), (3840, 2160, 60), (7680, 4320, 60)] {
            let feed = VideoFeed::new(true);
            let delay = SECOND * 4 / 10;
            feed.hold(delay);
            for i in 0..35 {
                let mut data = feed.buffer();
                data.resize(width * height * 3 / 2, 0);
                feed.push(Frame { width, height, data, ..frame(i * SECOND / fps) });
            }
            let wanted = feed.frame(None).unwrap().time - delay;
            let found = feed.frame(Some(wanted)).unwrap().time;
            assert!(found <= wanted, "{width}x{height} at {fps}: the picture runs ahead of the sound");
            // 8K has to be thinned out to fit. Up to 4K, not a frame is missing.
            assert!(height > 2160 || wanted - found < SECOND / fps, "{width}x{height} at {fps}: frames are missing");
            assert!(lock(&feed.frames).len() * width * height * 3 / 2 <= HOARD);
        }
    }

    #[test]
    fn a_slow_phone_holds_no_more_4k_than_a_quick_one() {
        let (width, height, fps) = (3840, 2160, 60);
        let bytes = width * height * 3 / 2;
        for late in [SECOND / 10, SECOND * 45 / 100, SECOND * 85 / 100] {
            let feed = VideoFeed::new(true);
            let delay = late + SECOND / 20;
            feed.hold(delay);
            for _ in 0..40 {
                let mut data = feed.buffer();
                data.resize(bytes, 0);
                feed.push(Frame { width, height, data, ..frame(now() - late) });
                std::thread::sleep(Duration::from_nanos((SECOND / fps * 100) as u64));
            }
            // What the frame loop asks for next, and what it asks for when it is a bit behind.
            for behind in [0, SECOND / 20] {
                let wanted = now() - delay - behind;
                assert!(feed.frame(Some(wanted)).unwrap().time <= wanted, "{late}: the picture runs ahead of the sound");
            }
            let held = lock(&feed.frames).len() * bytes;
            assert!(held <= 192 * 1024 * 1024, "{late}: held {} MB", held / 1_000_000);
        }
    }

    #[test]
    fn a_feed_never_holds_more_than_its_share_of_memory() {
        let feed = VideoFeed::new(true);
        let huge = |time: i64| Frame { width: 7680, height: 4320, data: vec![0; 7680 * 4320 * 3 / 2], time, bt709: true, full_range: false };
        let step = SECOND / 60;
        (1..=30).for_each(|number| feed.push(huge(number * step)));
        let held = lock(&feed.frames).len();
        // 8K frames are about 50 MB each, so not all of the delay's worth fits.
        assert!((LEAST..=7).contains(&held), "kept {held}");
        let wanted = 30 * step - super::super::engine::DELAY;
        assert!(feed.frame(Some(wanted)).unwrap().time <= wanted, "and still not ahead of the sound");
        assert!(held * 7680 * 4320 * 3 / 2 <= HOARD);
    }

    #[test]
    fn every_tap_gets_its_own_copy_and_a_dropped_one_is_forgotten() {
        let feed = AudioFeed::default();
        let (monitoring, cancelling) = (feed.tap(), feed.tap());
        assert_eq!(feed.heard(), 2);
        feed.push(0, &[[0.5; 2]; 480]);
        // Reading one ring uses it up and leaves the other untouched.
        let mut out = [[0.0; 2]; 480];
        lock(&monitoring).read(0, &mut out);
        assert!(out.iter().all(|sample| (sample[0] - 0.5).abs() < 0.01));
        out = [[0.0; 2]; 480];
        lock(&cancelling).read(0, &mut out);
        assert!(out.iter().all(|sample| (sample[0] - 0.5).abs() < 0.01));
        // The recorder's own ring still has it too.
        out = [[0.0; 2]; 480];
        lock(&feed.ring).read(0, &mut out);
        assert!(out.iter().all(|sample| (sample[0] - 0.5).abs() < 0.01));
        drop(monitoring);
        feed.push(480 * SECOND / 48_000, &[[0.5; 2]; 480]);
        assert_eq!(feed.heard(), 1);
        assert_eq!(lock(&feed.listeners).len(), 1);
    }

    #[test]
    fn a_turned_feed_delivers_turned_pictures() {
        let feed = VideoFeed::new(true);
        let wide = |time| Frame { width: 4, height: 2, data: vec![1, 2, 3, 4, 5, 6, 7, 8, 50, 51, 60, 61], ..frame(time) };
        feed.push(wide(1));
        assert_eq!((feed.frame(None).unwrap().width, feed.frame(None).unwrap().height), (4, 2));
        feed.turn.store(1, Relaxed);
        feed.push(wide(2));
        let turned = feed.frame(None).unwrap();
        assert_eq!((turned.width, turned.height, &turned.data[..2]), (2, 4, &[5, 1][..]));
        // Held sideways the other way as well, the two cancel out.
        feed.tilt.store(3, Relaxed);
        feed.push(wide(3));
        assert_eq!(feed.frame(None).unwrap().data, wide(3).data);
    }

    #[test]
    fn a_silent_camera_goes_blank_but_a_still_screen_stays() {
        let (camera, screen) = (VideoFeed::new(true), VideoFeed::new(false));
        for feed in [&camera, &screen] {
            feed.push(frame(1));
            feed.line.last.store(now() - SECOND * 3 / 4, Relaxed);
        }
        assert_eq!(camera.line.status(true), Status::Stalled);
        assert!(camera.frame(None).is_some());
        for feed in [&camera, &screen] {
            feed.line.last.store(now() - SECOND * 2, Relaxed);
        }
        assert!(camera.frame(None).is_none());
        assert!(screen.frame(None).is_some());
        screen.line.fail(Failure { reason: Reason::Lost, message: "gone".into() });
        assert!(screen.frame(None).is_none());
    }
}
