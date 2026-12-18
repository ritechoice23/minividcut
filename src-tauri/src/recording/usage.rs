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
use windows::Win32::{
    Foundation::FILETIME,
    System::{
        ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::{GetCurrentProcess, GetProcessTimes},
    },
};

/// The parts of a frame worth telling apart. Ordered as the work happens.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Stage {
    Capture = 0,
    Compose = 1,
    Sound = 2,
    Push = 3,
    Preview = 4,
    Decode = 5,
}

const STAGES: usize = 6;
pub(crate) const STAGE_NAMES: [&str; STAGES] = ["Capture", "Compose", "Sound", "Push", "Preview", "Decode"];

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

/// Processor time used so far in hundred-nanosecond ticks, bytes held, and bytes fitted.
fn measure() -> (u64, u64, u64) {
    let ticks = |time: FILETIME| u64::from(time.dwHighDateTime) << 32 | u64::from(time.dwLowDateTime);
    // SAFETY: plain reads about this process. Every structure is sized before it is filled.
    unsafe {
        let process = GetCurrentProcess();
        let (mut start, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let busy = if GetProcessTimes(process, &mut start, &mut exit, &mut kernel, &mut user).is_ok() { ticks(kernel) + ticks(user) } else { 0 };
        let mut counters = PROCESS_MEMORY_COUNTERS { cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
        let memory = if GetProcessMemoryInfo(process, &mut counters, counters.cb).is_ok() { counters.WorkingSetSize as u64 } else { 0 };
        let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        let total = if GlobalMemoryStatusEx(&mut status).is_ok() { status.ullTotalPhys } else { 0 };
        (busy, memory, total)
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
        // Nothing else may be timing a stage while this reads them.
        let _alone = ALONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut watcher = Watcher::default();
        watcher.sample(0);
        for round in 0..4 {
            timed(Stage::Compose, || std::thread::sleep(std::time::Duration::from_millis(if round == 3 { 25 } else { 5 })));
        }
        let seen = watcher.sample(0);
        let compose = seen.stages.iter().find(|stage| stage.name == "Compose").expect("compose was not reported");
        assert!(compose.worst >= 24.0, "{compose:?}");
        // Three short waits and one long one: the mean sits well between them.
        assert!((6.0..20.0).contains(&compose.mean), "{compose:?}");
        assert!(compose.mean < compose.worst, "{compose:?}");
        // A stage that never ran is left out rather than reported as nothing.
        assert!(seen.stages.iter().all(|stage| stage.name != "Capture"));
        // Reading it empties it, so the next window starts clean.
        assert!(watcher.sample(0).stages.iter().find(|stage| stage.name == "Compose").is_some_and(|stage| stage.worst >= 24.0));
    }
}
