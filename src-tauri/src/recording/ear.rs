//! One microphone, heard for a spoken request or a voiceover. It uses the same capture as a recording, so
//! nothing depends on the web view or its permissions, and what was heard is never lost: a
//! microphone that is pulled out ends the take instead of throwing it away.
use super::{
    clock::{now, RATE, SECOND},
    devices,
    feed::{lock, AudioFeed},
    platform::audio,
};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Arc, Mutex,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};

/// Long enough for any request, short enough that a forgotten microphone does not run all day.
const REQUEST: Duration = Duration::from_secs(120);
/// Less than this before a microphone fails is not a take. The next one is tried instead.
const TAKE: usize = RATE as usize / 4;
const POLL: Duration = Duration::from_millis(40);
/// The last word is still on its way through the driver when the button is pressed.
const TAIL: Duration = Duration::from_millis(200);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub(crate) enum Heard {
    /// Sound is arriving: how loud, from 0 to 1, and how long so far.
    #[serde(rename_all = "camelCase")]
    Sound { level: f32, seconds: f64 },
    /// Nothing has arrived yet, most often because the computer is asking for permission.
    Waiting,
    /// The microphone delivers nothing but digital silence, as a muted one does.
    Silent { name: String, others: Vec<String> },
    /// It ended by itself. `kept` says whether there is something to write down.
    Ended { message: String, kept: bool },
}

/// A microphone as the person knows it, and as the system does. No key is the default one.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Choice {
    key: Option<String>,
    name: String,
}

/// What a microphone comes from. Tests put generated sound here.
pub(super) struct Room {
    pub open: Box<dyn Fn(Option<String>) -> Arc<AudioFeed> + Send>,
    pub list: Box<dyn Fn() -> Vec<Choice> + Send>,
    /// How long a microphone may take to deliver its first sound.
    pub patience: Duration,
}

impl Room {
    fn real() -> Self {
        let list = || {
            let found = devices::scan().map(|found| found.inputs).unwrap_or_default();
            found.into_iter().filter(|input| input.kind == "microphone").map(|input| Choice { key: Some(input.path), name: input.name }).collect()
        };
        // Long enough to answer a permission question.
        Self { open: Box::new(|key| audio::listen(key, false)), list: Box::new(list), patience: Duration::from_secs(30) }
    }
}

#[derive(Default)]
struct Shared {
    stop: AtomicBool,
    canceled: AtomicBool,
    take: Mutex<Vec<f32>>,
    /// How many samples it listens for at most.
    longest: usize,
}

/// Listens until it is finished or dropped.
pub(crate) struct Ear {
    shared: Arc<Shared>,
    worker: Option<JoinHandle<()>>,
}

impl Ear {
    /// `wanted` is the name of the microphone that worked last time, if it is not the default.
    pub fn open(wanted: Option<String>, report: impl Fn(Heard) + Send + 'static) -> Result<Self, String> {
        Self::within(Room::real(), wanted, REQUEST, report)
    }

    /// The same for a take of up to `longest`.
    pub fn open_for(longest: Duration, wanted: Option<String>, report: impl Fn(Heard) + Send + 'static) -> Result<Self, String> {
        Self::within(Room::real(), wanted, longest, report)
    }

    /// Forgets what was heard so far, for a take that starts after a countdown.
    pub fn restart(&self) {
        lock(&self.shared.take).clear();
    }

    fn within(room: Room, wanted: Option<String>, longest: Duration, report: impl Fn(Heard) + Send + 'static) -> Result<Self, String> {
        let shared = Arc::new(Shared { longest: longest.as_secs() as usize * RATE as usize, ..Shared::default() });
        let ours = shared.clone();
        let worker = std::thread::Builder::new()
            .name("dictation".into())
            .spawn(move || hear(&room, wanted, &ours, &report))
            .map_err(|_| "The microphone could not be opened. Try again.".to_string())?;
        Ok(Self { shared, worker: Some(worker) })
    }

    /// Everything that was heard: one channel at `RATE`.
    pub fn finish(mut self) -> Vec<f32> {
        self.shared.stop.store(true, Relaxed);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        std::mem::take(&mut *lock(&self.shared.take))
    }
}

impl Drop for Ear {
    fn drop(&mut self) {
        self.shared.canceled.store(true, Relaxed);
        self.shared.stop.store(true, Relaxed);
    }
}

fn hear(room: &Room, wanted: Option<String>, shared: &Shared, report: &impl Fn(Heard)) {
    let mut left = VecDeque::from([Choice::default()]);
    if let Some(name) = wanted {
        left.extend((room.list)().into_iter().filter(|choice| choice.name == name));
        // The one asked for comes first, and the default is still there if it is gone.
        left.rotate_left(1);
    }
    let mut looked = false;
    let mut problem = None;
    loop {
        if left.is_empty() && !looked {
            looked = true;
            left.extend((room.list)());
        }
        if shared.stop.load(Relaxed) {
            return;
        }
        let Some(choice) = left.pop_front() else {
            let message = problem.unwrap_or_else(|| "No microphone found. Connect one and try again.".into());
            return report(Heard::Ended { message, kept: false });
        };
        let feed = (room.open)(choice.key.clone());
        let end = listen(room, &feed, &choice, shared, report);
        feed.line.stop();
        match end {
            End::Asked => {
                feed.line.wait(Duration::from_millis(500));
                return;
            }
            End::Kept(message) => return report(Heard::Ended { message, kept: true }),
            // The first reason is the one about the microphone the person expects to be used.
            End::Failed(message) => {
                problem.get_or_insert(message);
                lock(&shared.take).clear();
            }
        }
    }
}

enum End {
    Asked,
    /// It stopped by itself, with something to write down.
    Kept(String),
    Failed(String),
}

fn listen(room: &Room, feed: &AudioFeed, choice: &Choice, shared: &Shared, report: &impl Fn(Heard)) -> End {
    let ring = feed.tap();
    let opened = Instant::now();
    let (mut count, mut sound, mut warned, mut waiting) = (0, false, false, false);
    let mut stopping: Option<Instant> = None;
    loop {
        std::thread::sleep(POLL);
        let block = lock(&ring).take();
        let closed = feed.line.failure().is_some() || feed.line.closed();
        if !block.is_empty() {
            let mut level = 0f32;
            let mut take = lock(&shared.take);
            take.extend(block.iter().map(|[left, right]| {
                let sample = (left + right) / 2.0;
                let sample = if sample.is_finite() { sample } else { 0.0 };
                level = level.max(sample.abs());
                sample
            }));
            count = take.len();
            drop(take);
            sound |= level > 0.0;
            report(Heard::Sound { level: level.min(1.0), seconds: count as f64 / f64::from(RATE) });
        }
        if shared.canceled.load(Relaxed) {
            return End::Asked;
        }
        if shared.stop.load(Relaxed) && (count == 0 || closed || stopping.get_or_insert_with(Instant::now).elapsed() >= TAIL) {
            return End::Asked;
        }
        // A microphone always delivers, silence included. One that went quiet for good is gone.
        let quiet = count > 0 && now() - feed.line.latest() > SECOND * 3;
        if closed || quiet {
            let reason = feed.line.failure().map_or_else(|| "The microphone stopped working.".to_string(), |failure| failure.message);
            return if count >= TAKE { End::Kept(reason) } else { End::Failed(reason) };
        }
        if count >= shared.longest {
            return End::Kept("That is as long as one take can be.".into());
        }
        if count == 0 && opened.elapsed() > room.patience {
            return End::Failed("The microphone did not answer. Unplug it and connect it again, or choose another one in your computer’s sound settings.".into());
        }
        if count == 0 && !waiting && opened.elapsed() > Duration::from_secs(2).min(room.patience / 2) {
            waiting = true;
            report(Heard::Waiting);
        }
        if !sound && !warned && count > RATE as usize * 3 / 2 {
            warned = true;
            report(silence((room.list)(), feed, choice));
        }
    }
}

/// Which microphone is silent, and the others, starting with the one after it.
fn silence(mut found: Vec<Choice>, feed: &AudioFeed, choice: &Choice) -> Heard {
    let device = lock(&feed.device).to_lowercase();
    let same = |other: &Choice| match (&choice.key, &other.key) {
        (Some(ours), Some(key)) => ours == key,
        (None, Some(key)) => !device.is_empty() && key.to_lowercase().contains(&device),
        _ => false,
    };
    let at = found.iter().position(same);
    if let Some(at) = at {
        found.rotate_left(at);
    }
    let name = at.map(|_| found.remove(0).name).unwrap_or_default();
    Heard::Silent { name, others: found.into_iter().map(|other| other.name).collect() }
}

/// What the speech model hears: 16 kHz, and loud enough however far away the microphone is.
/// `None` when there was no sound at all.
pub(crate) fn for_speech(take: &[f32]) -> Option<Vec<f32>> {
    // Every third sample, after taking out what would fold back into the voice.
    const STEP: usize = RATE as usize / 16_000;
    const SIDE: isize = 24;
    let cutoff = 7_200.0 / f64::from(RATE);
    let weights: Vec<f64> = (-SIDE..=SIDE)
        .map(|at| {
            let x = at as f64;
            let ideal = if at == 0 { 2.0 * cutoff } else { (std::f64::consts::TAU * cutoff * x).sin() / (std::f64::consts::PI * x) };
            ideal * (0.5 + 0.5 * (std::f64::consts::PI * x / (SIDE + 1) as f64).cos())
        })
        .collect();
    let total: f64 = weights.iter().sum();
    // Some microphones sit off centre, which would count as sound.
    let centre = take.iter().map(|sample| f64::from(*sample)).sum::<f64>() / take.len().max(1) as f64;
    let mut out: Vec<f32> = (0..take.len())
        .step_by(STEP)
        .map(|at| {
            let sum: f64 = weights
                .iter()
                .enumerate()
                .filter_map(|(index, weight)| take.get(at.checked_add_signed(index as isize - SIDE)?).map(|sample| weight * (f64::from(*sample) - centre)))
                .sum();
            (sum / total) as f32
        })
        .collect();
    let peak = out.iter().fold(0f32, |peak, sample| peak.max(sample.abs()));
    if peak < 0.000_5 {
        return None;
    }
    let gain = (0.5 / peak).clamp(1.0, 60.0);
    out.iter_mut().for_each(|sample| *sample *= gain);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recording::feed::{Failure, Reason};
    use std::sync::mpsc;

    /// A made-up microphone: a tone of `level` for `seconds`, then what `end` says.
    fn microphone(level: f32, seconds: f64, end: Option<Failure>) -> Arc<AudioFeed> {
        let feed = Arc::new(AudioFeed { steady: true, ..Default::default() });
        let shared = feed.clone();
        std::thread::spawn(move || {
            let start = now();
            let block = RATE as usize / 100;
            for number in 0.. {
                let time = start + number as i64 * SECOND / 100;
                while now() < time {
                    std::thread::sleep(Duration::from_millis(1));
                }
                if shared.line.stopping() {
                    return shared.line.close(Ok(()));
                }
                if number as f64 / 100.0 >= seconds {
                    return shared.line.close(end.map_or(Ok(()), Err));
                }
                let tone = |at: usize| level * (((number * block + at) as f32) * 0.0576).sin();
                shared.push(time, &(0..block).map(|at| [tone(at); 2]).collect::<Vec<_>>());
            }
        });
        feed
    }

    fn gone() -> Option<Failure> {
        Some(Failure { reason: Reason::Lost, message: "This microphone was disconnected.".into() })
    }

    fn room(open: impl Fn(Option<&str>) -> Arc<AudioFeed> + Send + 'static, names: &'static [&'static str]) -> Room {
        Room {
            open: Box::new(move |key| open(key.as_deref())),
            list: Box::new(move || names.iter().map(|name| Choice { key: Some((*name).into()), name: (*name).into() }).collect()),
            patience: Duration::from_millis(400),
        }
    }

    fn start(room: Room, wanted: Option<&str>) -> (Ear, mpsc::Receiver<Heard>) {
        let (send, events) = mpsc::channel();
        (Ear::within(room, wanted.map(str::to_owned), REQUEST, move |event| { let _ = send.send(event); }).unwrap(), events)
    }

    /// The first event that is not about how loud it is.
    fn next(events: &mpsc::Receiver<Heard>) -> Heard {
        loop {
            match events.recv_timeout(Duration::from_secs(8)).expect("an event") {
                Heard::Sound { .. } => {}
                event => return event,
            }
        }
    }

    #[test]
    fn everything_said_until_the_button_is_kept() {
        let (ear, events) = start(room(|_| microphone(0.4, 60.0, None), &[]), None);
        let begun = Instant::now();
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)), Ok(Heard::Sound { level, .. }) if level > 0.3));
        std::thread::sleep(Duration::from_millis(900));
        let take = ear.finish();
        let heard = take.len() as f64 / f64::from(RATE);
        assert!(heard > 0.9 && heard < begun.elapsed().as_secs_f64() + 0.1, "{heard}");
    }

    #[test]
    fn a_microphone_that_is_pulled_out_keeps_what_was_said() {
        let (ear, events) = start(room(|_| microphone(0.4, 0.6, gone()), &["a"]), None);
        assert_eq!(next(&events), Heard::Ended { message: "This microphone was disconnected.".into(), kept: true });
        assert!(ear.finish().len() > RATE as usize / 2);
    }

    #[test]
    fn another_microphone_takes_over_when_the_usual_one_does_not_open() {
        let (ear, events) = start(room(|key| if key == Some("b") { microphone(0.4, 60.0, None) } else { microphone(0.4, 0.0, gone()) }, &["a", "b"]), None);
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)), Ok(Heard::Sound { .. })));
        std::thread::sleep(Duration::from_millis(400));
        assert!(ear.finish().len() > TAKE);
    }

    #[test]
    fn the_first_reason_is_given_when_none_opens() {
        let blocked = || Some(Failure { reason: Reason::Denied, message: "Blocked.".into() });
        let (_ear, events) = start(room(move |key| microphone(0.4, 0.0, if key.is_none() { blocked() } else { gone() }), &["a"]), None);
        assert_eq!(next(&events), Heard::Ended { message: "Blocked.".into(), kept: false });
        let (_ear, events) = start(room(|_| Arc::new(AudioFeed { steady: true, ..Default::default() }), &[]), None);
        assert_eq!(next(&events), Heard::Waiting);
        assert!(matches!(next(&events), Heard::Ended { message, kept: false } if message.contains("did not answer")));
    }

    #[test]
    fn a_muted_microphone_is_named_and_another_can_be_asked_for() {
        let open = |key: Option<&str>| microphone(if key == Some("b") { 0.4 } else { 0.0 }, 60.0, None);
        let (ear, events) = start(room(open, &["a", "b", "c"]), Some("a"));
        assert_eq!(next(&events), Heard::Silent { name: "a".into(), others: vec!["b".into(), "c".into()] });
        assert_eq!(for_speech(&ear.finish()), None);
        let (_ear, events) = start(room(open, &["a", "b", "c"]), Some("b"));
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)), Ok(Heard::Sound { level, .. }) if level > 0.3));
    }

    #[test]
    fn a_dropped_ear_lets_go_of_the_microphone() {
        let feed = microphone(0.4, 60.0, None);
        let held = feed.clone();
        let (ear, events) = start(room(move |_| held.clone(), &[]), None);
        events.recv_timeout(Duration::from_secs(5)).unwrap();
        drop(ear);
        assert!(feed.line.wait(Duration::from_secs(2)));
    }

    #[test]
    fn speech_is_made_loud_enough_and_nothing_folds_back_into_it() {
        let tone = |hertz: f32, level: f32| -> Vec<f32> { (0..RATE).map(|at| level * (std::f32::consts::TAU * hertz * at as f32 / RATE as f32).sin() + 0.02).collect() };
        let peak = |sound: &[f32]| sound[200..15_800].iter().fold(0f32, |peak, sample| peak.max(sample.abs()));
        let quiet = for_speech(&tone(300.0, 0.01)).unwrap();
        assert_eq!(quiet.len(), 16_000);
        assert!(peak(&quiet) > 0.3, "{}", peak(&quiet));
        // 12 kHz cannot exist at 16 kHz. Left in, it would sound like 4 kHz.
        let mixed: Vec<f32> = tone(300.0, 0.4).iter().zip(tone(12_000.0, 0.4)).map(|(a, b)| a + b).collect();
        let clean = for_speech(&tone(300.0, 0.4)).unwrap();
        let folded = for_speech(&mixed).unwrap();
        assert!(clean[200..15_800].iter().zip(&folded[200..15_800]).all(|(a, b)| (a - b).abs() < 0.02));
    }

    #[test]
    #[ignore = "opens the default microphone for a second and keeps nothing"]
    fn the_real_microphone_delivers() {
        let (ear, events) = {
            let (send, events) = mpsc::channel();
            (Ear::open(None, move |event| { let _ = send.send(event); }).unwrap(), events)
        };
        let begun = Instant::now();
        eprintln!("first event {:?} after {:?}", std::mem::discriminant(&events.recv_timeout(Duration::from_secs(10)).unwrap()), begun.elapsed());
        std::thread::sleep(Duration::from_secs(1));
        let take = ear.finish();
        let peak = take.iter().fold(0f32, |peak, sample| peak.max(sample.abs()));
        eprintln!("{} samples, loudest {peak}", take.len());
        assert!(take.len() > RATE as usize / 2);
    }
}
