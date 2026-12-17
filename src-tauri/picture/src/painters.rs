//! A few threads that stay alive between frames.
//!
//! Composing used to open a `std::thread::scope` for every frame, so Windows was asked for
//! a thread, a stack and a scheduling slot once per band, sixty times a second, and again
//! for every screen frame being converted. These threads are made once and parked. The
//! caller is one of the painters itself, so a single-threaded job costs nothing at all.
use std::sync::{
    atomic::{AtomicBool, Ordering::Relaxed},
    mpsc::{channel, Sender},
    Arc, Condvar, Mutex,
};

type Job = Box<dyn FnOnce() + Send + 'static>;

/// Counts the jobs still running, so the caller can wait for the last one.
#[derive(Default)]
struct Latch {
    left: Mutex<usize>,
    done: Condvar,
    failed: AtomicBool,
}

impl Latch {
    /// A poisoned lock means a job panicked. That is reported, never waited on for ever.
    fn count(&self) -> std::sync::MutexGuard<'_, usize> {
        self.left.lock().unwrap_or_else(|held| held.into_inner())
    }

    fn wait(&self) {
        let mut left = self.count();
        while *left > 0 {
            left = self.done.wait(left).unwrap_or_else(|held| held.into_inner());
        }
    }

    fn finish(&self) {
        let mut left = self.count();
        *left -= 1;
        if *left == 0 {
            self.done.notify_all();
        }
    }
}

/// Marks one job done however it ends, so a panic cannot leave the caller waiting.
struct Ease(Arc<Latch>);

impl Drop for Ease {
    fn drop(&mut self) {
        if std::thread::panicking() {
            self.0.failed.store(true, Relaxed);
        }
        self.0.finish();
    }
}

/// Waits even while unwinding, so borrowed frames outlive every painter using them.
struct Hold<'a>(&'a Latch);

impl Drop for Hold<'_> {
    fn drop(&mut self) {
        self.0.wait();
    }
}

/// Threads kept ready for whoever owns them. One per thing being composed at a time.
pub struct Painters {
    hands: Vec<Sender<Job>>,
}

impl Painters {
    /// `workers` counts the caller, so `new(4)` keeps three threads of its own.
    pub fn new(workers: usize) -> Self {
        let hands = (1..workers.max(1))
            .filter_map(|index| {
                let (send, receive) = channel::<Job>();
                std::thread::Builder::new()
                    .name(format!("paint {index}"))
                    .spawn(move || while let Ok(job) = receive.recv() { job() })
                    .ok()
                    .map(|_| send)
            })
            .collect();
        Self { hands }
    }

    /// Nobody but the caller, and no threads at all.
    pub fn alone() -> Self {
        Self { hands: Vec::new() }
    }

    /// How many jobs can run at once, the caller included. Never zero.
    pub fn hands(&self) -> usize {
        self.hands.len() + 1
    }

    /// Runs every job at once and does not return until the last one has finished.
    ///
    /// A job may borrow whatever the caller has, because the wait below cannot be skipped:
    /// it is held by a guard that runs while unwinding as well.
    pub fn scatter<'work>(&self, jobs: Vec<Box<dyn FnOnce() + Send + 'work>>) {
        let mut jobs = jobs;
        let Some(mine) = jobs.pop() else { return };
        let latch = Arc::new(Latch::default());
        *latch.count() = jobs.len();
        for (index, job) in jobs.into_iter().enumerate() {
            let ease = Ease(latch.clone());
            // SAFETY: the job borrows from this call, and this call waits for it below,
            // under a guard that also runs while unwinding, so the borrow never outlives
            // what it points at. Nothing else keeps a copy of the job.
            let job: Box<dyn FnOnce() + Send + 'static> = unsafe { std::mem::transmute(job) };
            let work: Job = Box::new(move || {
                let _ease = ease;
                job();
            });
            match self.hands.get(index) {
                // A painter that has gone leaves its band to the caller rather than blank.
                Some(hand) => if let Err(returned) = hand.send(work) { (returned.0)() },
                None => work(),
            }
        }
        {
            let _hold = Hold(&latch);
            mine();
        }
        assert!(!latch.failed.load(Relaxed), "a painter panicked");
    }
}

impl Default for Painters {
    fn default() -> Self {
        Self::alone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn every_job_runs_once_and_the_caller_waits_for_all_of_them() {
        let painters = Painters::new(4);
        assert_eq!(painters.hands(), 4);
        let mut marks = vec![0u8; 64];
        let done = AtomicUsize::new(0);
        {
            let done = &done;
            let jobs: Vec<Box<dyn FnOnce() + Send + '_>> = marks
                .chunks_mut(16)
                .map(|band| {
                    Box::new(move || {
                        std::thread::sleep(std::time::Duration::from_millis(10));
                        band.fill(7);
                        done.fetch_add(1, Relaxed);
                    }) as Box<dyn FnOnce() + Send + '_>
                })
                .collect();
            painters.scatter(jobs);
        }
        // Every band is painted by the time scatter returns, borrows and all.
        assert_eq!(done.load(Relaxed), 4);
        assert!(marks.iter().all(|mark| *mark == 7));
    }

    #[test]
    fn one_hand_needs_no_threads_and_still_does_the_work() {
        let painters = Painters::alone();
        assert_eq!(painters.hands(), 1);
        let mut seen = 0;
        painters.scatter(vec![Box::new(|| seen += 1)]);
        assert_eq!(seen, 1);
        // Nothing to do is not an error.
        painters.scatter(Vec::new());
    }

    #[test]
    fn more_jobs_than_painters_are_still_all_run() {
        let painters = Painters::new(2);
        let counted = AtomicUsize::new(0);
        let jobs: Vec<Box<dyn FnOnce() + Send + '_>> =
            (0..9).map(|_| Box::new(|| { counted.fetch_add(1, Relaxed); }) as Box<dyn FnOnce() + Send + '_>).collect();
        painters.scatter(jobs);
        assert_eq!(counted.load(Relaxed), 9);
    }

    #[test]
    fn the_same_painters_are_used_again_and_again() {
        let painters = Painters::new(3);
        for round in 1..=50u32 {
            let total = AtomicUsize::new(0);
            let jobs: Vec<Box<dyn FnOnce() + Send + '_>> =
                (0..3).map(|_| Box::new(|| { total.fetch_add(1, Relaxed); }) as Box<dyn FnOnce() + Send + '_>).collect();
            painters.scatter(jobs);
            assert_eq!(total.load(Relaxed), 3, "round {round}");
        }
    }

    /// What one frame pays just to hand its bands to threads, which is the whole point of
    /// keeping them. The work itself is the same either way, so it is left out.
    #[test]
    #[ignore = "thread timing on this machine"]
    fn handing_out_work_costs_less_than_making_threads() {
        const BANDS: usize = 6;
        let touch = |slot: &mut u64| *slot = slot.wrapping_mul(31).wrapping_add(7);
        let mut cells = [0u64; BANDS];
        let scoped = |cells: &mut [u64; BANDS]| {
            let start = std::time::Instant::now();
            std::thread::scope(|scope| {
                for slot in cells.iter_mut() {
                    scope.spawn(move || touch(slot));
                }
            });
            start.elapsed().as_secs_f64() * 1e6
        };
        let painters = Painters::new(BANDS);
        let pooled = |cells: &mut [u64; BANDS]| {
            let start = std::time::Instant::now();
            let jobs: Vec<Box<dyn FnOnce() + Send + '_>> =
                cells.iter_mut().map(|slot| Box::new(move || touch(slot)) as Box<dyn FnOnce() + Send + '_>).collect();
            painters.scatter(jobs);
            start.elapsed().as_secs_f64() * 1e6
        };
        for (name, mut run) in [("fresh threads", Box::new(scoped) as Box<dyn FnMut(&mut [u64; BANDS]) -> f64>), ("kept painters", Box::new(pooled))] {
            let mut times: Vec<_> = (0..400).map(|_| run(&mut cells)).collect();
            times.sort_by(f64::total_cmp);
            eprintln!("{name}: p50 {:.1} p95 {:.1} max {:.1} µs for {BANDS} bands", times[200], times[380], times[399]);
        }
    }

    #[test]
    #[should_panic(expected = "a painter panicked")]
    fn a_painter_that_panics_is_reported_rather_than_left_hanging() {
        let painters = Painters::new(2);
        let jobs: Vec<Box<dyn FnOnce() + Send + '_>> =
            vec![Box::new(|| panic!("band went wrong")), Box::new(|| std::thread::sleep(std::time::Duration::from_millis(5)))];
        painters.scatter(jobs);
    }
}
