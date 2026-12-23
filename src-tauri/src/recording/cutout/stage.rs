//! One camera's background removal: a worker that keeps a fresh outline of the person, and
//! the cheap step the frame loop runs to lay that outline over the new background.
//!
//! The worker can never slow the recording. The frame loop only blends, which costs the
//! same however slow the model is; the worker times itself and steps down (a smaller
//! picture for the model, then fewer outlines per second) until it keeps up, and says so
//! when it cannot.
use super::{
    backdrop::{Library, Painter},
    blend::{render, Matte},
    catalog::{self, Kind, Model},
    install, matte as shaping, preference,
    matte::{Region, Small},
    runtime::{self, Matter},
    settings::{Cutout, Effort, Mode},
};
use crate::recording::{
    clock::{now, SECOND},
    compositor::Frame,
    feed::{lock, VideoFeed},
};
use serde::Serialize;
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Arc, Mutex,
    },
    time::Duration,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum State {
    #[default]
    Starting,
    Ready,
    /// The model or runtime has not been downloaded.
    Missing,
    /// The computer cannot run the model fast enough, even at the lowest setting.
    Slow,
    Failed,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    pub state: State,
    pub message: String,
    pub model: String,
    pub on_card: bool,
    /// Milliseconds a picture takes, smoothed.
    pub ms: f32,
    /// Outlines made per second.
    pub rate: u32,
    /// 0 is the model's best size.
    pub level: u8,
}

#[derive(Default)]
struct Shared {
    settings: Mutex<Cutout>,
    revision: AtomicU64,
    mattes: Mutex<VecDeque<Arc<Matte>>>,
    status: Mutex<Status>,
    stop: AtomicBool,
}

struct Drawn {
    key: (i64, i64, u64, bool),
    frame: Arc<Frame>,
}

pub(crate) struct Stage {
    feed: Arc<VideoFeed>,
    shared: Arc<Shared>,
    painter: Mutex<Painter>,
    drawn: Mutex<Option<Drawn>>,
}

impl Stage {
    pub fn start(feed: Arc<VideoFeed>, settings: Cutout, root: PathBuf, library: Arc<Library>) -> Arc<Self> {
        let shared = Arc::new(Shared { settings: Mutex::new(settings), ..Shared::default() });
        let worker = shared.clone();
        let source = feed.clone();
        let started = std::thread::Builder::new().name("recording-cutout".into()).spawn(move || Worker::new(worker, source, root).run());
        if started.is_err() {
            *lock(&shared.status) = Status { state: State::Failed, message: "The background engine could not start.".into(), ..Status::default() };
        }
        Arc::new(Self { feed, shared, painter: Mutex::new(Painter::new(library)), drawn: Mutex::new(None) })
    }

    /// Whether this works on that camera's feed.
    pub fn uses(&self, feed: &Arc<VideoFeed>) -> bool {
        Arc::ptr_eq(&self.feed, feed)
    }

    pub fn update(&self, settings: Cutout) {
        *lock(&self.shared.settings) = settings;
        self.shared.revision.fetch_add(1, Relaxed);
    }

    pub fn status(&self) -> Status {
        let mut status = lock(&self.shared.status).clone();
        if let Some(problem) = lock(&self.painter).problem.clone() {
            status.message = problem;
        }
        status
    }

    /// The camera's picture with the person laid over the new background. Until there is an
    /// outline, which takes a moment after turning it on, the camera shows as it is.
    pub fn render(&self, frame: &Arc<Frame>, mirror: bool) -> Arc<Frame> {
        let settings = lock(&self.shared.settings).clone();
        if !settings.on() {
            return frame.clone();
        }
        let matte = {
            let mattes = lock(&self.shared.mattes);
            mattes.iter().min_by_key(|matte| (matte.time - frame.time).abs()).cloned()
        };
        let Some(matte) = matte else { return frame.clone() };
        // Too old an outline would put the person where they no longer are.
        if (matte.time - frame.time).abs() > SECOND * 6 / 10 {
            return frame.clone();
        }
        let key = (frame.time, matte.time, self.shared.revision.load(Relaxed), mirror);
        let mut drawn = lock(&self.drawn);
        if let Some(done) = drawn.as_ref().filter(|done| done.key == key && done.frame.width == frame.width) {
            return done.frame.clone();
        }
        let background = lock(&self.painter).paint(&settings.backdrop, frame, mirror);
        let mut data = drawn.take().and_then(|old| Arc::try_unwrap(old.frame).ok()).map(|old| old.data).unwrap_or_default();
        render(frame, &background, &matte, settings.show_mask, &mut data);
        let made = Arc::new(Frame { width: frame.width, height: frame.height, data, time: frame.time, bt709: frame.bt709, full_range: frame.full_range });
        *drawn = Some(Drawn { key, frame: made.clone() });
        made
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        self.shared.stop.store(true, Relaxed);
    }
}

/// What the governor does next.
#[derive(Debug, PartialEq, Eq)]
enum Step {
    Keep,
    /// A smaller model input.
    Smaller,
    /// Outlines less often.
    Rarer,
    /// Outlines more often again.
    Quicker,
    GiveUp,
}

/// Decides from how long an outline takes (`ms`), the time between outlines (`period`, in
/// ten-thousandths of a second), the size level (0 is the model's best) and how long things
/// have been calm. Gives the step to take and the new calm count. It always lowers the size
/// first, then the rate, and only then gives up, so the recording itself is never slowed.
fn judge(ms: f32, period: i64, level: u8, calm: u32) -> (Step, u32) {
    let spare = period as f32 / 10_000.0;
    if ms > spare * 1.15 {
        let step = if level < 2 {
            Step::Smaller
        } else if period < SLOWEST {
            Step::Rarer
        } else if ms > 300.0 {
            Step::GiveUp
        } else {
            Step::Keep
        };
        (step, 0)
    } else if ms < spare * 0.4 {
        if calm + 1 > 60 && period > FASTEST { (Step::Quicker, 0) } else { (Step::Keep, calm + 1) }
    } else {
        (Step::Keep, 0)
    }
}

/// A model that is open, and how.
struct Loaded {
    matter: Matter,
    model: &'static Model,
    level: u8,
}

struct Worker {
    shared: Arc<Shared>,
    feed: Arc<VideoFeed>,
    root: PathBuf,
    cores: usize,
    loaded: Option<Loaded>,
    level: u8,
    /// Time between outlines. 30 a second when the computer can, fewer when it cannot.
    period: i64,
    ms: f32,
    seen: u32,
    calm: u32,
    last_change: i64,
    temporal: shaping::Temporal,
    settle: shaping::Settle,
    guided: shaping::Guided,
    small: Small,
    before: Vec<u8>,
    rgb: Vec<f32>,
    raw: Vec<f32>,
    alpha: Vec<f32>,
    scratch: Vec<f32>,
    labels: Vec<u32>,
    stack: Vec<usize>,
    class: Vec<u8>,
    old: Option<[f32; 3]>,
    region: Region,
    region_runs: u32,
    /// How much of the picture the person usually fills, and how many outlines in a row were
    /// held back because they suddenly showed almost nobody.
    stable: f32,
    held: u32,
    reused: u32,
    history: VecDeque<i64>,
    chosen: (Mode, String, Effort),
    given_up: bool,
}

const FASTEST: i64 = SECOND / 30;
const SLOWEST: i64 = SECOND / 8;

impl Worker {
    fn new(shared: Arc<Shared>, feed: Arc<VideoFeed>, root: PathBuf) -> Self {
        let cores = std::thread::available_parallelism().map_or(2, |count| count.get());
        Self {
            shared,
            feed,
            root,
            cores,
            loaded: None,
            level: 0,
            period: FASTEST,
            ms: 0.0,
            seen: 0,
            calm: 0,
            last_change: 0,
            temporal: Default::default(),
            settle: Default::default(),
            guided: Default::default(),
            small: Default::default(),
            before: Vec::new(),
            rgb: Vec::new(),
            raw: Vec::new(),
            alpha: Vec::new(),
            scratch: Vec::new(),
            labels: Vec::new(),
            stack: Vec::new(),
            class: Vec::new(),
            old: None,
            region: Region::WHOLE,
            region_runs: 0,
            stable: 0.0,
            held: 0,
            reused: 0,
            history: VecDeque::new(),
            chosen: (Mode::Off, String::new(), Effort::Auto),
            given_up: false,
        }
    }

    fn say(&self, state: State, message: &str) {
        let mut status = lock(&self.shared.status);
        status.state = state;
        status.message = message.into();
        status.ms = self.ms;
        status.level = self.level;
        status.rate = (SECOND / self.period.max(1)) as u32;
        status.on_card = self.loaded.as_ref().is_some_and(|loaded| loaded.matter.on_card);
        status.model = self.loaded.as_ref().map(|loaded| loaded.model.id.to_string()).unwrap_or_default();
    }

    /// The model asked for, or the best one that is here: the recommended one for this computer
    /// first, then the others. A camera's own choice must be here; the choice made for every
    /// camera gives way to the others if it has since been removed.
    fn pick(&self, wanted: &str, insist: bool) -> Option<&'static Model> {
        if let Some(model) = catalog::find(wanted) {
            if install::usable(&self.root, model) {
                return Some(model);
            }
            if insist {
                return None;
            }
        }
        let first = catalog::recommended(self.cores, runtime::accelerated() == Some(true));
        let order = [first, "balanced", "fast"];
        order.iter().filter_map(|id| catalog::find(id)).find(|model| install::usable(&self.root, model))
    }

    fn start_level(&self, model: &Model, effort: Effort) -> u8 {
        match effort {
            Effort::Quality => 0,
            Effort::Fast => 2,
            Effort::Auto if model.kind == Kind::Selfie => 0,
            Effort::Auto => u8::from(self.cores < 4 && runtime::accelerated() != Some(true)),
        }
    }

    fn open(&mut self, model: &'static Model, level: u8) -> Result<(), String> {
        let library = install::library(&self.root);
        let environment = runtime::environment(&library)?;
        let path = install::model_path(&self.root, model);
        let size = model.sizes[usize::from(level.min(2))];
        let threads = (self.cores / 2).clamp(1, 4);
        let matter = match Matter::open(environment, model, &path, size, true, threads) {
            Ok(matter) => matter,
            Err(_) if runtime::can_accelerate() && model.gpu => {
                // The card could not run it: remember that, and use the processor.
                runtime::card_failed();
                Matter::open(environment, model, &path, size, false, threads)?
            }
            Err(error) => return Err(error),
        };
        self.loaded = Some(Loaded { matter, model, level });
        self.temporal.reset();
        self.settle.reset();
        self.region = Region::WHOLE;
        self.region_runs = 0;
        self.stable = 0.0;
        self.held = 0;
        Ok(())
    }

    fn run(mut self) {
        let shared = self.shared.clone();
        let mut last_frame = 0i64;
        let mut last_run = 0i64;
        let mut asleep = false;
        while !shared.stop.load(Relaxed) {
            let settings = lock(&shared.settings).clone();
            // A camera left on automatic follows the model chosen for every camera, if any.
            let wanted = if settings.mode == Mode::Ai && settings.model.is_empty() { preference::chosen(&self.root) } else { settings.model.clone() };
            let engine = (settings.mode, wanted, settings.effort);
            if engine != self.chosen {
                self.chosen = engine;
                self.loaded = None;
                self.given_up = false;
                self.temporal.reset();
                self.settle.reset();
                self.old = None;
                self.period = FASTEST;
                self.ms = 0.0;
                lock(&shared.mattes).clear();
            }
            if settings.mode == Mode::Off || self.given_up {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            if settings.mode == Mode::Ai && self.loaded.is_none() {
                let wanted = self.chosen.1.clone();
                let Some(model) = self.pick(&wanted, !settings.model.is_empty()) else {
                    self.say(State::Missing, "Download a background model to use this.");
                    std::thread::sleep(Duration::from_millis(400));
                    continue;
                };
                self.say(State::Starting, "Starting the background engine…");
                self.level = self.start_level(model, settings.effort);
                if let Err(error) = self.open(model, self.level) {
                    self.say(State::Failed, &error);
                    self.given_up = true;
                    continue;
                }
            }
            let Some(frame) = self.feed.frame(None) else {
                std::thread::sleep(Duration::from_millis(10));
                continue;
            };
            let due = now() - last_run >= self.period;
            if frame.time == last_frame || !due {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            }
            // A camera that went away and came back has a new scene, and an old one's memory
            // would show through it.
            if frame.time - last_frame > SECOND && last_frame != 0 {
                self.temporal.reset();
        self.settle.reset();
                if let Some(loaded) = &mut self.loaded {
                    loaded.matter.reset();
                }
            }
            last_frame = frame.time;
            last_run = now();
            let started = std::time::Instant::now();
            let ran = self.process(&frame, &settings);
            match ran {
                Ok(true) => {
                    let spent = started.elapsed().as_secs_f32() * 1000.0;
                    self.ms = if self.ms == 0.0 { spent } else { self.ms * 0.85 + spent * 0.15 };
                    self.govern(&settings);
                    if asleep || self.seen % 15 == 1 {
                        self.say(State::Ready, "");
                        asleep = false;
                    }
                }
                Ok(false) => {}
                Err(error) => {
                    self.say(State::Failed, &error);
                    self.given_up = true;
                }
            }
        }
    }

    /// Steps down when the model takes longer than the time between outlines, and back up
    /// when there is plenty to spare.
    fn govern(&mut self, settings: &Cutout) {
        self.seen += 1;
        if settings.mode != Mode::Ai || settings.effort != Effort::Auto || self.seen % 8 != 0 {
            return;
        }
        let (step, calm) = judge(self.ms, self.period, self.level, self.calm);
        self.calm = calm;
        match step {
            Step::Keep => {}
            Step::Smaller => {
                self.last_change = now();
                self.level += 1;
                if let Some(model) = self.loaded.as_ref().map(|loaded| loaded.model) {
                    if self.open(model, self.level).is_err() {
                        self.given_up = true;
                    }
                    self.ms = 0.0;
                }
            }
            Step::Rarer => {
                self.last_change = now();
                self.period = (self.period * 3 / 2).min(SLOWEST);
            }
            Step::Quicker => self.period = (self.period * 2 / 3).max(FASTEST),
            Step::GiveUp => {
                self.last_change = now();
                self.say(State::Slow, "This computer is too slow for background removal. Try the small model, or turn it off.");
                self.given_up = true;
            }
        }
    }

    /// Makes one outline. `Ok(false)` when nothing needed doing.
    fn process(&mut self, frame: &Frame, settings: &Cutout) -> Result<bool, String> {
        let grid = shaping::grid_for(frame.width, frame.height);
        let (w, h) = grid;
        shaping::sample_yuv(frame, grid, &mut self.small);
        // A still picture has the same outline as a moment ago.
        let steady = self.before.len() == self.small.y.len()
            && self.small.y.iter().zip(&self.before).map(|(a, b)| u32::from(a.abs_diff(*b))).sum::<u32>() < self.small.y.len() as u32 * 9 / 10;
        // Reusing is only for a person who is there: an empty outline is looked at again at once,
        // and even a still picture is looked at afresh a few times a second.
        if steady && settings.mode == Mode::Ai && self.reused < 4 {
            let mut mattes = lock(&self.shared.mattes);
            if let Some(last) = mattes.back().cloned().filter(|last| last.found && frame.time - last.time < SECOND) {
                self.reused += 1;
                let again = Matte { time: frame.time, w: last.w, h: last.h, class: last.class.clone(), a: last.a.clone(), b: last.b.clone(), old: last.old, found: last.found };
                mattes.push_back(Arc::new(again));
                while mattes.len() > 12 {
                    mattes.pop_front();
                }
                return Ok(false);
            }
        }
        self.reused = 0;
        self.before.clear();
        self.before.extend_from_slice(&self.small.y);
        match settings.mode {
            Mode::Ai => {
                let loaded = self.loaded.as_mut().ok_or("The background model is not open.")?;
                let size = loaded.matter.size;
                // Models other than the remembering one are shown only the person's part of the
                // picture, which is both faster and sharper. The whole picture is looked at again
                // every so often, and at once if the person reaches the edge of the part.
                let region = if loaded.model.kind == Kind::Rvm || self.region_runs == 0 { Region::WHOLE } else { self.region };
                shaping::sample_rgb(frame, region, size, &mut self.rgb);
                shaping::lift_dark(&mut self.rgb);
                if let Err(error) = loaded.matter.infer(&self.rgb, &mut self.raw) {
                    // A card that stops working half way through is given up on.
                    if loaded.matter.on_card {
                        runtime::card_failed();
                        let model = loaded.model;
                        let level = loaded.level;
                        self.loaded = None;
                        return self.open(model, level).map(|()| false).map_err(|_| error);
                    }
                    return Err(error);
                }
                shaping::place(&self.raw, size, region, grid, &mut self.alpha, &mut self.scratch);
                self.region_runs = self.region_runs.saturating_sub(1);
            }
            Mode::Key => shaping::key_alpha(&self.small, settings.key, settings.tolerance, &mut self.alpha),
            Mode::Off => return Ok(false),
        }
        self.temporal.apply(&mut self.alpha, &self.small.y);
        shaping::keep_main(&mut self.alpha, w, h, &mut self.labels, &mut self.stack);
        if settings.mode == Mode::Ai {
            let _ = shaping::fill_holes(&mut self.alpha, w, h, &mut self.labels, &mut self.stack);
            shaping::reach_bottom(&mut self.alpha, w, h);
            let area = self.alpha.iter().filter(|&&value| value >= 0.5).count() as f32 / (w * h) as f32;
            // Nobody vanishes between two frames. A sudden near-empty answer is the model
            // failing, so the last good outline stays, and the whole picture is looked at, for
            // up to a second and a half before it is believed.
            if self.stable > 0.02 && area < self.stable * 0.4 && self.held < 45 {
                self.held += 1;
                self.region = Region::WHOLE;
                self.region_runs = 0;
                let mut mattes = lock(&self.shared.mattes);
                if let Some(last) = mattes.back().cloned().filter(|last| last.found) {
                    let again = Matte { time: frame.time, w: last.w, h: last.h, class: last.class.clone(), a: last.a.clone(), b: last.b.clone(), old: last.old, found: true };
                    mattes.push_back(Arc::new(again));
                    while mattes.len() > 12 {
                        mattes.pop_front();
                    }
                    return Ok(true);
                }
            }
            self.stable = if self.held > 0 || self.stable == 0.0 { area } else { self.stable * 0.9 + area * 0.1 };
            self.held = 0;
            self.follow_person(w, h);
        }
        shaping::shape(&mut self.alpha, settings.edge, settings.softness);
        // The cleaning steps above cut at thresholds; this holds the result still wherever the
        // picture is, so nothing flips from one outline to the next.
        self.settle.apply(&mut self.alpha, &self.small.y, w, h);
        shaping::classify(&self.alpha, w, h, &mut self.class);
        let radius = (w / 160).clamp(1, 3);
        self.guided.fit(&self.alpha, &self.small.y, w, h, radius, 1.5e-3);
        self.settle.coefficients(&mut self.guided.a, &mut self.guided.b);
        let found = self.alpha.iter().filter(|&&value| value > 0.5).count() * 400 > w * h;
        let measured = shaping::background_colour(&self.small, &self.class);
        let old = match (self.old, measured) {
            (Some(before), Some(now)) => [0, 1, 2].map(|i| before[i] + (now[i] - before[i]) * 0.15),
            (None, Some(now)) => now,
            (Some(before), None) => before,
            (None, None) => [128.0; 3],
        };
        self.old = Some(old);
        let matte = Matte { time: frame.time, w, h, class: self.class.clone(), a: self.guided.a.clone(), b: self.guided.b.clone(), old, found };
        let mut mattes = lock(&self.shared.mattes);
        mattes.push_back(Arc::new(matte));
        while mattes.len() > 12 {
            mattes.pop_front();
        }
        self.history.clear();
        Ok(true)
    }

    /// Works out the part of the picture to show the model next time.
    fn follow_person(&mut self, w: usize, h: usize) {
        let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
        for y in 0..h {
            for x in 0..w {
                if self.alpha[y * w + x] > 0.5 {
                    x0 = x0.min(x);
                    y0 = y0.min(y);
                    x1 = x1.max(x + 1);
                    y1 = y1.max(y + 1);
                }
            }
        }
        if x1 <= x0 || y1 <= y0 {
            self.region_runs = 0;
            return;
        }
        let share = |value: usize, whole: usize| value as f32 / whole as f32;
        let (bx0, by0, bx1, by1) = (share(x0, w), share(y0, h), share(x1, w), share(y1, h));
        let (margin_x, margin_y) = ((bx1 - bx0) * 0.18 + 0.03, (by1 - by0) * 0.18 + 0.03);
        let next = Region { x0: (bx0 - margin_x).max(0.0), y0: (by0 - margin_y).max(0.0), x1: (bx1 + margin_x).min(1.0), y1: (by1 + margin_y).min(1.0) };
        // Reaching the edge of the part just shown means the person may have more beyond it.
        let touched = |value: f32, edge: f32, limit: f32| (value - edge).abs() < 0.02 && edge != limit;
        let escaped = touched(bx0, self.region.x0, 0.0) || touched(bx1, self.region.x1, 1.0) || touched(by0, self.region.y0, 0.0) || touched(by1, self.region.y1, 1.0);
        // A small blob is no reason to look at only a small part: it could be a fragment.
        let filled = self.alpha.iter().filter(|&&value| value > 0.5).count() as f32 / (w * h) as f32;
        if next.area() > 0.7 || filled < 0.06 || escaped && self.region != Region::WHOLE {
            self.region = Region::WHOLE;
            self.region_runs = 0;
        } else {
            self.region = next;
            if self.region_runs == 0 {
                self.region_runs = 10;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(time: i64, left: u8, right: u8) -> Arc<Frame> {
        let (width, height) = (64, 32);
        let mut data = vec![0u8; width * height];
        for y in 0..height {
            for x in 0..width {
                data[y * width + x] = if x < 32 { left } else { right };
            }
        }
        data.extend(std::iter::repeat(128).take(width * height / 2));
        Arc::new(Frame { width, height, data, time, bt709: true, full_range: false })
    }

    #[test]
    fn until_there_is_an_outline_the_camera_shows_as_it_is() {
        let directory = tempfile::tempdir().unwrap();
        let feed = VideoFeed::new(true);
        let library = Arc::new(Library::open(directory.path().join("library")));
        let key = Cutout { mode: Mode::Key, key: [0, 0, 0], ..Cutout::default() };
        let stage = Stage::start(feed.clone(), key, directory.path().to_path_buf(), library);
        let picture = frame(1, 200, 30);
        let shown = stage.render(&picture, false);
        assert!(Arc::ptr_eq(&shown, &picture));
        let off = Cutout::default();
        stage.update(off);
        assert!(Arc::ptr_eq(&stage.render(&picture, false), &picture));
    }

    #[test]
    fn colour_keying_replaces_the_wall_and_keeps_the_person() {
        let directory = tempfile::tempdir().unwrap();
        let feed = VideoFeed::new(true);
        let library = Arc::new(Library::open(directory.path().join("library")));
        // The right half is a bright wall with no colour; the left half is the person: dark.
        let settings = Cutout {
            mode: Mode::Key,
            backdrop: super::super::settings::Backdrop::Colour { colour: [255, 0, 0] },
            key: [128, 128, 128],
            tolerance: 0.1,
            ..Cutout::default()
        };
        let stage = Stage::start(feed.clone(), settings, directory.path().to_path_buf(), library);
        let mut shown = None;
        for step in 0..200 {
            let picture = frame(now(), 60, 170);
            // Make the left half coloured, so it is not mistaken for the grey key.
            let mut coloured = Frame { data: picture.data.clone(), ..Frame { width: 64, height: 32, data: vec![], time: picture.time, bt709: true, full_range: false } };
            for pair in coloured.data[64 * 32..].chunks_exact_mut(2).enumerate().filter(|(i, _)| i % 32 < 16).map(|(_, pair)| pair) {
                pair.copy_from_slice(&[90, 190]);
            }
            let picture = Arc::new(coloured);
            feed.push(Frame { data: picture.data.clone(), ..Frame { width: 64, height: 32, data: vec![], time: picture.time, bt709: true, full_range: false } });
            std::thread::sleep(Duration::from_millis(20));
            let out = stage.render(&picture, false);
            if !Arc::ptr_eq(&out, &picture) {
                shown = Some(out);
                break;
            }
            assert!(step < 199, "no outline was made");
        }
        let out = shown.unwrap();
        // The person is untouched, and the wall is now red (low blue difference, high red).
        assert_eq!(out.data[16 * 64 + 5], 60);
        let chroma = 64 * 32;
        let right = &out.data[chroma + 16 * 64 / 2 - 64 / 2..][..64];
        assert!(right[60] < 120 && right[61] > 180, "{:?}", &right[56..64]);
    }

    #[test]
    fn the_governor_lowers_the_size_then_the_rate_and_only_then_gives_up() {
        let period = FASTEST;
        let slow = period as f32 / 10_000.0 * 2.0;
        assert_eq!(judge(slow, period, 0, 0).0, Step::Smaller);
        assert_eq!(judge(slow, period, 1, 0).0, Step::Smaller);
        assert_eq!(judge(slow, period, 2, 0).0, Step::Rarer);
        assert_eq!(judge(400.0, SLOWEST, 2, 0).0, Step::GiveUp);
        // Slow but not hopeless at the slowest rate is left alone.
        assert_eq!(judge(120.0, SLOWEST, 2, 0).0, Step::Keep);
    }

    #[test]
    fn the_governor_speeds_up_only_after_a_long_calm_and_never_past_the_fastest_rate() {
        let period = FASTEST * 2;
        let quick = 1.0;
        let mut calm = 0;
        let mut step = Step::Keep;
        for _ in 0..61 {
            (step, calm) = judge(quick, period, 0, calm);
            if step == Step::Quicker {
                break;
            }
        }
        assert_eq!(step, Step::Quicker);
        assert_eq!(calm, 0);
        assert_eq!(judge(quick, FASTEST, 0, 500).0, Step::Keep);
        // A busy moment starts the calm count again.
        assert_eq!(judge(period as f32 / 10_000.0, period, 0, 30), (Step::Keep, 0));
    }
}
