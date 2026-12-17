//! What every live input shares: a stop request, a typed failure and recent frames.
use super::{
    clock::{now, SECOND},
    compositor::Frame,
    mixer::{Ring, Sample},
};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicI64, Ordering::Relaxed},
        Arc, Mutex, MutexGuard, PoisonError, Weak,
    },
    time::{Duration, Instant},
};

/// Keeps one multithreaded COM apartment for the life of the app. Cached WinRT
/// factories would otherwise outlive the last device thread and crash the next one.
pub(super) fn apartment() {
    static KEEP: std::sync::Once = std::sync::Once::new();
    // SAFETY: takes no arguments. The returned cookie is never released on purpose.
    KEEP.call_once(|| unsafe {
        let _ = windows::Win32::System::Com::CoIncrementMTAUsage();
    });
}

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

impl Failure {
    pub fn new(error: &windows::core::Error, what: &str) -> Self {
        let (reason, message) = match error.code().0 as u32 {
            0x8007_0005 => (Reason::Denied, format!("Windows is blocking access to this {what}.")),
            0xC00D_3704 | 0xC00D_3EA3 | 0x8007_00AA | 0x8007_0020 | 0x8889_000A => {
                (Reason::Busy, format!("Another app is using this {what}."))
            }
            0xC00D_3EA2 | 0x8889_0004 | 0x8007_048F | 0x8007_0002 | 0x8007_0003 | 0x8007_001F | 0x8007_0490 => {
                (Reason::Lost, format!("This {what} was disconnected."))
            }
            code => (Reason::Failed, format!("This {what} could not be used ({code:#010x}).")),
        };
        Self { reason, message }
    }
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
    pub fn close(&self, result: windows::core::Result<()>, what: &str) {
        if let Err(error) = result {
            self.fail(Failure::new(&error, what));
        }
        self.closed.store(true, Relaxed);
    }
    pub fn fail(&self, failure: Failure) {
        lock(&self.failure).get_or_insert(failure);
    }
    pub fn failure(&self) -> Option<Failure> {
        lock(&self.failure).clone()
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

const SLOTS: usize = 6;

#[derive(Default)]
pub(super) struct VideoFeed {
    pub line: Line,
    pub steady: bool,
    frames: Mutex<VecDeque<Arc<Frame>>>,
    spare: Mutex<Vec<Vec<u8>>>,
    pub mode: Mutex<String>,
    pub controls: Mutex<Vec<Control>>,
    /// Changes waiting for the camera's own thread. `None` means automatic.
    pub requests: Mutex<Vec<(String, Option<i32>)>>,
    pub cursor: AtomicBool,
    pub shield: AtomicBool,
}

impl VideoFeed {
    pub fn new(steady: bool) -> Arc<Self> {
        Arc::new(Self { steady, cursor: AtomicBool::new(true), ..Self::default() })
    }

    pub fn buffer(&self) -> Vec<u8> {
        lock(&self.spare).pop().unwrap_or_default()
    }

    pub fn push(&self, frame: Frame) {
        let mut frames = lock(&self.frames);
        frames.push_back(Arc::new(frame));
        if frames.len() > SLOTS {
            if let Some(Ok(old)) = frames.pop_front().map(Arc::try_unwrap) {
                let mut spare = lock(&self.spare);
                if spare.len() < 2 {
                    spare.push(old.data);
                }
            }
        }
        self.line.arrived();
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
    fn frames_are_bounded_and_chosen_by_capture_time() {
        let feed = VideoFeed::new(true);
        assert_eq!(feed.line.status(true), Status::Opening);
        (1..=20).for_each(|time| feed.push(frame(time * 10)));
        assert_eq!(lock(&feed.frames).len(), SLOTS);
        assert_eq!(feed.frame(None).unwrap().time, 200);
        assert_eq!(feed.frame(Some(185)).unwrap().time, 180);
        assert_eq!(feed.frame(Some(1)).unwrap().time, 150);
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
