//! What a recording is costing this computer, and where its time goes.
//!
//! Nothing here is allowed to be expensive: the stage timings are two clock reads around
//! work that is already happening, and the machine figures are sampled four times a second
//! on the thread that already watches the disk.
use super::clock::{now, SECOND};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::atomic::{AtomicU64, Ordering::Relaxed},
    time::Instant,
};
use super::platform::machine::measure;

/// The parts of a frame worth telling apart. Ordered as the work happens.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Stage {
    Capture = 0,
    Compose = 1,
    Sound = 2,
    Push = 3,
    Preview = 4,
    Decode = 5,
    /// Drawing and handing over the picture for a live stream, when it needs its own.
    Stream = 6,
}

const STAGES: usize = 7;
pub(crate) const STAGE_NAMES: [&str; STAGES] = ["Capture", "Compose", "Sound", "Push", "Preview", "Decode", "Stream"];

#[derive(Default)]
struct Tally {
    micros: AtomicU64,
    worst: AtomicU64,
    count: AtomicU64,
}

static TIMES: [Tally; STAGES] = [const { Tally::NEW }; STAGES];

impl Tally {
    #[allow(clippy::declare_interior_mutable_const)]
    const NEW: Self = Self { micros: AtomicU64::new(0), worst: AtomicU64::new(0), count: AtomicU64::new(0) };

    fn add(&self, micros: u64) {
        self.micros.fetch_add(micros, Relaxed);
        self.count.fetch_add(1, Relaxed);
        self.worst.fetch_max(micros, Relaxed);
    }

    fn take(&self) -> Taken {
        (self.micros.swap(0, Relaxed), self.count.swap(0, Relaxed), self.worst.swap(0, Relaxed))
    }
}

/// The timings are one set for the whole process, so anything that reads them has to be
/// the only thing writing them while it does. Tests that run the engine take this as well.
#[cfg(test)]
pub(crate) static ALONE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Runs `work` and remembers how long it took.
pub(crate) fn timed<T>(stage: Stage, work: impl FnOnce() -> T) -> T {
    let started = Instant::now();
    let result = work();
    TIMES[stage as usize].add(started.elapsed().as_micros().min(u128::from(u64::MAX)) as u64);
    result
}

/// How long one stage takes, in milliseconds, over the window being reported.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StageView {
    pub name: &'static str,
    pub mean: f64,
    pub worst: f64,
    /// Times a second this stage runs.
    pub rate: f64,
}

/// What the machine is giving up for this. Zero where Windows would not say.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    /// This app's share of every core, 0 to 100.
    pub cpu: f64,
    /// Bytes this app is holding.
    pub memory: u64,
    /// Bytes of memory this computer has.
    pub total: u64,
    /// Bytes a second being written to the take.
    pub writing: u64,
    pub stages: Vec<StageView>,
}

/// Time used, bytes held, bytes written: one reading of each.
type Reading = (i64, u64, u64);
/// One stage's microseconds, how many times it ran, and its worst.
type Taken = (u64, u64, u64);

/// Each reading is the difference since the one before, so the first says nothing.
pub(crate) struct Watcher {
    cores: f64,
    last: Option<Reading>,
    window: VecDeque<(i64, [Taken; STAGES])>,
}

/// Five seconds of readings, so a single slow frame still shows up afterwards.
const WINDOW: i64 = SECOND * 5;

impl Default for Watcher {
    fn default() -> Self {
        let cores = std::thread::available_parallelism().map_or(1.0, |count| count.get() as f64);
        Self { cores, last: None, window: VecDeque::new() }
    }
}

impl Watcher {
    /// `written` is how many bytes the take holds so far.
    pub fn sample(&mut self, written: u64) -> Usage {
        let time = now();
        let (busy, memory, total) = measure();
        let (cpu, writing) = match self.last {
            // Hundred-nanosecond ticks of processor time against the time that passed.
            Some((before, used, bytes)) if time > before => (
                (busy.saturating_sub(used) as f64 / (time - before) as f64 / self.cores * 100.0).clamp(0.0, 100.0),
                written.saturating_sub(bytes) * SECOND as u64 / (time - before) as u64,
            ),
            _ => (0.0, 0),
        };
        self.last = Some((time, busy, written));
        self.window.push_back((time, std::array::from_fn(|index| TIMES[index].take())));
        while self.window.front().is_some_and(|(at, _)| time - at > WINDOW) {
            self.window.pop_front();
        }
        Usage { cpu, memory, total, writing, stages: self.stages() }
    }

    fn stages(&self) -> Vec<StageView> {
        let span = match (self.window.front(), self.window.back()) {
            (Some((first, _)), Some((last, _))) if last > first => (last - first) as f64 / SECOND as f64,
            _ => 0.0,
        };
        (0..STAGES)
            .filter_map(|index| {
                let (micros, count, worst) = self.window.iter().fold((0u64, 0u64, 0u64), |(micros, count, worst), (_, taken)| {
                    (micros + taken[index].0, count + taken[index].1, worst.max(taken[index].2))
                });
                (count > 0).then(|| StageView {
                    name: STAGE_NAMES[index],
                    mean: micros as f64 / count as f64 / 1000.0,
                    worst: worst as f64 / 1000.0,
                    rate: if span > 0.0 { count as f64 / span } else { 0.0 },
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_reading_claims_nothing_and_the_next_ones_are_bounded() {
        let mut watcher = Watcher::default();
        let first = watcher.sample(0);
        assert_eq!((first.cpu, first.writing), (0.0, 0));
        assert!(first.total > 0, "this computer reported no memory");
        assert!(first.memory > 0);
        // Busy work, so there is something to measure.
        let spin = Instant::now();
        while spin.elapsed().as_millis() < 120 {
            std::hint::black_box((0..5000).sum::<u64>());
        }
        let next = watcher.sample(1_200_000);
        assert!((0.0..=100.0).contains(&next.cpu), "{}", next.cpu);
        assert!(next.cpu > 0.0, "no processor time was measured");
        // 1.2 MB in about 120 ms is around 10 MB a second. Timing is loose, the order is not.
        assert!((2_000_000..40_000_000).contains(&next.writing), "{}", next.writing);
    }

    #[test]
    fn stages_report_their_mean_and_their_worst() {
        // Exercise the rolling window with local samples. Other recording threads
        // can update or drain the process-wide counters at any time.
        let mut watcher = Watcher::default();
        let tally = Tally::NEW;
        for micros in [5000, 5000, 5000, 25000] { tally.add(micros); }
        let mut first = [(0,0,0); STAGES];
        first[Stage::Compose as usize] = tally.take();
        watcher.window.push_back((0, first));
        watcher.window.push_back((SECOND, [(0,0,0); STAGES]));
        let stages = watcher.stages();
        let compose = stages.iter().find(|stage| stage.name == "Compose").expect("compose was not reported");
        assert_eq!(compose.worst, 25.0);
        // Three short waits and one long one: the mean sits well between them.
        assert_eq!(compose.mean, 10.0);
        assert!(compose.mean < compose.worst, "{compose:?}");
        // A stage that never ran is left out rather than reported as nothing.
        assert!(stages.iter().all(|stage| stage.name != "Capture"));
        // Reading it empties it, so the next window starts clean.
        assert_eq!(tally.take(), (0, 0, 0));
    }
}
