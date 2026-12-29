//! Whole sessions with generated cameras and microphones. No real device is opened
//! unless a test says so and is ignored by default.
use super::super::{
    compositor::Frame,
    feed::{Failure, Reason},
    fixtures::{render, tone},
    scene::Rect,
    take::tests::markers,
};
use super::*;
use std::{
    sync::atomic::{AtomicBool, AtomicI64},
    time::Instant,
};

struct Studio {
    engine: Arc<Engine>,
    folder: tempfile::TempDir,
    running: Arc<AtomicBool>,
    /// Silences and blanks every generated input while set.
    muted: Arc<AtomicBool>,
    video: Vec<Arc<VideoFeed>>,
    revision: u64,
    /// The moment every generated device counts from.
    origin: i64,
    /// The most any generated device overslept, to tell a slow computer from a fault in the engine.
    overslept: Arc<AtomicI64>,
    /// The app only ever has one session, and timing means little with several at once.
    _alone: std::sync::MutexGuard<'static, ()>,
}

use super::super::usage::ALONE;

/// Runs a generated device. A real one is driven by its hardware, but an ordinary sleeping thread
/// on a Mac can wake up to 170 ms late, longer than the engine waits for a picture or a sound, and
/// the take then rightly goes without it. So these wake the way the engine's own thread does.
fn device(work: impl FnOnce() + Send + 'static) {
    std::thread::spawn(move || {
        machine::prioritize();
        work();
    });
}

/// Sleeps until `due`, and notes in `overslept` how far past it that went.
fn sleep_until(due: i64, overslept: &AtomicI64) {
    let wait = due - now();
    if wait > 0 {
        std::thread::sleep(Duration::from_nanos(wait as u64 * 100));
        overslept.fetch_max(now() - due, Relaxed);
    }
}

/// Generated devices share one flash and tone per second, each on its own clock.
impl Studio {
    fn new(cameras: usize, microphones: usize, size: (usize, usize)) -> Self {
        let _alone = lock(&ALONE);
        let folder = tempfile::tempdir().unwrap();
        let engine = Engine::new(folder.path().join("out"), folder.path().join("index.json"), Box::new(|_| {}));
        let (running, muted) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicBool::new(false)));
        let (origin, overslept) = (now(), Arc::new(AtomicI64::new(0)));
        let mut video = Vec::new();
        for index in 0..cameras {
            let feed = VideoFeed::new(true);
            let (target, run, overslept) = (feed.clone(), running.clone(), overslept.clone());
            device(move || {
                for number in 0u64.. {
                    // Each camera delivers a little later than it captured.
                    let captured = tick(origin, number, 30);
                    sleep_until(captured + SECOND / 25 + index as i64 * SECOND / 100, &overslept);
                    if !run.load(Relaxed) || target.line.stopping() {
                        return;
                    }
                    let mut data = target.buffer();
                    data.resize(frame_bytes(size.0, size.1), 0);
                    render(&mut data, size.0, size.1, number as u32);
                    target.push(Frame { width: size.0, height: size.1, data, time: captured, bt709: true, full_range: false });
                }
            });
            engine.add(Origin::FakeVideo(feed.clone()), "Fixture".into(), format!("camera{index}"), format!("Camera {index}")).unwrap();
            video.push(feed);
        }
        for index in 0..microphones {
            let feed = Arc::new(AudioFeed { steady: true, ..AudioFeed::default() });
            let (target, run, overslept) = (feed.clone(), running.clone(), overslept.clone());
            device(move || {
                for number in 0u64.. {
                    let captured = tick(origin, number, 30);
                    sleep_until(captured + SECOND / 20, &overslept);
                    if !run.load(Relaxed) {
                        return;
                    }
                    let packet: Vec<Sample> = tone(number as u32)
                        .chunks_exact(4)
                        .map(|pair| [0, 2].map(|at| f32::from(i16::from_le_bytes([pair[at], pair[at + 1]])) / 32_768.0))
                        .collect();
                    target.push(captured, &packet);
                }
            });
            engine.add(Origin::FakeAudio(feed), "Fixture".into(), format!("mic{index}"), format!("Mic {index}")).unwrap();
        }
        let mut studio = Self { engine, folder, running, muted, video, revision: 0, origin, overslept, _alone };
        studio.output(720, false, 30, Container::Mp4);
        studio.side_by_side();
        until(|| studio.engine.snapshot().sources.iter().all(|source| source.status == Status::Live));
        studio
    }

    fn output(&self, resolution: u32, portrait: bool, fps: u32, container: Container) {
        self.record_output(resolution, portrait, fps, container, false);
    }

    /// `separate` keeps each sound on its own track beside the mix.
    /// The same as `output`, but says so rather than panicking when nothing on this
    /// computer can encode that size at that rate.
    fn try_output(&self, resolution: u32, fps: u32) -> Result<(), String> {
        let folder = self.folder.path().join("out");
        let output = Output {
            resolution,
            portrait: false,
            fps,
            quality: "standard".into(),
            container: Container::Mp4,
            folder,
            name: "Take".into(),
            separate_tracks: false,
        };
        choose(&output.profile()?)?;
        self.engine.set_output(output).map(|_| ())
    }

    fn record_output(&self, resolution: u32, portrait: bool, fps: u32, container: Container, separate: bool) {
        let folder = self.folder.path().join("out");
        let output = Output {
            resolution, portrait, fps, quality: "standard".into(), container, folder,
            name: "Take".into(), separate_tracks: separate,
        };
        choose(&output.profile().unwrap()).unwrap();
        self.engine.set_output(output).unwrap();
    }

    fn scene(&mut self, tiles: Vec<Tile>) {
        self.revision += 1;
        self.engine.set_scene(Scene { revision: self.revision, tiles }).unwrap();
    }

    fn side_by_side(&mut self) {
        let count = self.video.len() as f64;
        let tiles = (0..self.video.len()).map(|i| Tile { rect: Rect { x: i as f64 / count, y: 0.0, w: 1.0 / count, h: 1.0 }, ..Tile::new(&format!("s{}", i + 1)) });
        let tiles = tiles.collect();
        self.scene(tiles);
    }

    fn record(&self, time: Duration) -> Saved {
        self.engine.start(0, false).unwrap();
        self.phase(Phase::Recording);
        std::thread::sleep(time);
        self.finish()
    }

    fn phase(&self, phase: Phase) {
        until(|| self.engine.snapshot().phase == phase);
    }

    fn overslept_ms(&self) -> i64 {
        self.overslept.load(Relaxed) * 1000 / SECOND
    }

    fn finish(&self) -> Saved {
        self.engine.stop().unwrap();
        self.phase(Phase::Setup);
        let view = self.engine.snapshot();
        view.saved.unwrap_or_else(|| panic!("{:?}", view.problem))
    }

    fn leftovers(&self) -> usize {
        let entries = std::fs::read_dir(self.folder.path().join("out")).unwrap().flatten();
        entries.filter(|entry| entry.path().is_dir()).count()
    }
}

impl Drop for Studio {
    fn drop(&mut self) {
        self.running.store(false, Relaxed);
        self.muted.store(false, Relaxed);
        let _ = self.engine.show(false);
    }
}

fn until(ready: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(40);
    while !ready() {
        assert!(Instant::now() < end, "timed out");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// The largest distance between a flash and the tone that belongs to it, in seconds.
fn worst_sync(path: &Path, fps: f64) -> (usize, f64) {
    let (seen, heard) = markers(path, fps);
    let near = |flash: &f64| heard.iter().map(|click| (click - flash).abs()).fold(f64::MAX, f64::min);
    // The first and last marker can be cut in half by the ends of the file.
    let inner: Vec<_> = seen[..seen.len().saturating_sub(1)].iter().filter(|flash| **flash > 0.1).collect();
    // A tone the fixture never emitted is not a sync error, but the nearest click is then the one
    // a second away, which reads as a second of drift and says nothing about sync. Measure the
    // offset over the flashes that found a partner within half the spacing between markers, and
    // return how many did. Sound that has really slipped leaves every flash unpartnered, so the
    // caller's count falls to nothing and still fails.
    let matched: Vec<_> = inner.into_iter().map(near).filter(|gap| *gap < 0.5).collect();
    (matched.len(), matched.iter().copied().fold(0.0, f64::max))
}

#[test]
fn two_cameras_and_two_microphones_stay_in_sync() {
    let studio = Studio::new(2, 2, (640, 360));
    let saved = studio.record(Duration::from_secs(9));
    let (seen, heard) = markers(&saved.path, 30.0);
    let (markers, worst) = worst_sync(&saved.path, 30.0);
    eprintln!(
        "{:.2} s, {markers} markers, worst offset {:.1} ms, {} flashes at {:.2?}, {} clicks at {:.2?}, {:?}",
        saved.duration, worst * 1000.0, seen.len(), seen, heard.len(), heard, studio.engine.snapshot().progress
    );
    // Other tests can starve this debug build, and a repeated frame hides a flash. `sustained_load` counts them all.
    assert!((saved.width, saved.height) == (1280, 720) && markers >= 4, "{markers} markers, devices overslept {} ms, {:?}", studio.overslept_ms(), saved.note);
    assert!(worst < 0.05, "{worst}");
    assert!(saved.note.is_none() && studio.leftovers() == 0);
}

#[test]
fn repeated_commands_and_stale_layouts_are_harmless() {
    let mut studio = Studio::new(1, 1, (320, 180));
    let engine = studio.engine.clone();
    let race = std::thread::spawn(move || engine.start(0, false).is_ok());
    let second = studio.engine.start(0, false).is_ok();
    assert!(race.join().unwrap() ^ second);
    studio.phase(Phase::Recording);
    let larger = Output { resolution: 1080, ..studio.engine.snapshot().output };
    assert!(studio.engine.set_output(larger).is_err());
    assert!(studio.engine.set_scene(Scene { revision: 1, tiles: vec![] }).is_err());
    studio.scene(vec![Tile::new("s1")]);
    std::thread::sleep(Duration::from_millis(1200));
    studio.engine.stop().unwrap();
    studio.engine.stop().unwrap();
    studio.phase(Phase::Setup);
    let saved = studio.engine.snapshot().saved.unwrap();
    assert!(saved.duration > 0.9 && saved.duration < 2.5);
    assert!(studio.engine.stop().is_ok() && studio.engine.snapshot().phase == Phase::Setup);
}

#[test]
fn a_canceled_countdown_leaves_nothing_behind() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(5, false).unwrap();
    assert_eq!(studio.engine.snapshot().countdown, 5);
    studio.engine.stop().unwrap();
    let view = studio.engine.snapshot();
    assert!(view.phase == Phase::Setup && view.saved.is_none() && studio.leftovers() == 0);
}

#[test]
fn a_canceled_recording_is_not_saved_and_the_next_one_is() {
    let studio = Studio::new(1, 1, (320, 180));
    for paused in [false, true] {
        studio.engine.start(0, false).unwrap();
        studio.phase(Phase::Recording);
        std::thread::sleep(Duration::from_millis(1200));
        studio.engine.mark(false).unwrap();
        if paused { studio.engine.pause(true).unwrap(); }
        studio.engine.cancel_take().unwrap();
        // Late or repeated commands change nothing.
        studio.engine.pause(true).unwrap();
        studio.engine.stop().unwrap();
        studio.phase(Phase::Setup);
        let view = studio.engine.snapshot();
        assert!(view.saved.is_none() && view.problem.is_none() && view.marks.is_empty() && !view.canceling);
        let out = studio.folder.path().join("out");
        assert_eq!(std::fs::read_dir(out).unwrap().count(), 0, "files were left behind");
    }
    let saved = studio.record(Duration::from_millis(1200));
    assert!(saved.duration > 0.9 && saved.duration < 2.5 && saved.note.is_none(), "{saved:?}");
}

#[test]
fn canceling_a_continued_recording_keeps_the_first_part() {
    let studio = Studio::new(1, 1, (320, 180));
    let original = studio.record(Duration::from_millis(1200));
    studio.engine.start_take(0, false, Some(original.path.to_string_lossy().into_owned())).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(800));
    studio.engine.cancel_take().unwrap();
    studio.phase(Phase::Setup);
    assert_eq!(studio.engine.snapshot().saved.unwrap().path, original.path);
    only_file(&studio, &original);
}

#[test]
fn canceling_after_the_encoder_restarted_removes_every_part() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.crash.store(true, Relaxed);
    until(|| studio.engine.snapshot().progress.rolled == 1);
    studio.engine.cancel_take().unwrap();
    studio.phase(Phase::Setup);
    assert!(studio.engine.snapshot().saved.is_none());
    until(|| studio.leftovers() == 0);
}

#[test]
fn pausing_ten_times_leaves_no_gaps() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    // A busy machine sleeps for longer than asked, so measure how long the take really ran.
    let mut resumed = Instant::now();
    let mut ran = 0.0;
    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(1100));
        studio.engine.pause(true).unwrap();
        ran += resumed.elapsed().as_secs_f64();
        // The frame being drawn when the pause arrives still belongs to the take.
        std::thread::sleep(Duration::from_millis(150));
        let frames = studio.engine.snapshot().progress.frames;
        std::thread::sleep(Duration::from_millis(250));
        assert!(studio.engine.snapshot().progress.frames == frames);
        studio.engine.pause(false).unwrap();
        resumed = Instant::now();
    }
    ran += resumed.elapsed().as_secs_f64();
    let saved = studio.finish();
    let (markers, worst) = worst_sync(&saved.path, 30.0);
    eprintln!("{:.2} s, {markers} markers, worst offset {:.1} ms", saved.duration, worst * 1000.0);
    assert!((saved.duration - ran).abs() < 0.8, "saved {:.2} s of {ran:.2} s, {:?}", saved.duration, saved.note);
    // A pause can fall between a flash and its tone, so allow for cut markers.
    let (seen, heard) = super::super::take::tests::markers(&saved.path, 30.0);
    let matched = seen.iter().filter(|flash| heard.iter().any(|click| (*click - **flash).abs() < 0.05)).count();
    assert!(matched + 2 >= seen.len().min(heard.len()), "{seen:?} {heard:?}");
}

#[test]
fn a_lost_phone_blanks_without_pausing_the_take() {
    let studio = Studio::new(1, 1, (320, 180));
    let link = super::super::phone::Link::fake(studio.video[0].clone(), &studio.engine.snapshot().output);
    let engine = &studio.engine;
    lock(&engine.state).sources[0].origin = Origin::Phone(link.clone());
    engine.show(false).unwrap();
    assert!(!link.feed.line.stopping());
    engine.show(true).unwrap();
    assert!(engine.plan().unwrap().delay > DELAY);
    engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(500));
    link.feed.line.fail(Failure { reason: Reason::Lost, message: "Phone stopped".into() });
    assert!(link.feed.frame(None).is_none());
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(engine.snapshot().phase, Phase::Recording);
    assert!(studio.finish().duration > 0.8);
    engine.remove("s1").unwrap();
    assert!(link.feed.line.stopping());
}

#[test]
fn giving_up_on_a_new_code_keeps_the_phone_that_was_here() {
    let studio = Studio::new(1, 0, (320, 180));
    let engine = &studio.engine;
    let output = engine.snapshot().output;
    let link = super::super::phone::Link::fake(studio.video[0].clone(), &output);
    lock(&engine.state).sources[0].origin = Origin::Phone(link.clone());
    link.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    let tiles = engine.snapshot().scene.tiles.len();
    let next = super::super::phone::Link::fake(VideoFeed::new(true), &output);
    engine.replace_phone("s1", next.clone()).unwrap();
    let view = engine.cancel_pairing(next.room()).unwrap();
    assert_eq!((view.sources.len(), view.scene.tiles.len()), (2, tiles));
    assert_eq!(view.sources[0].status, Status::Lost);
    assert!(next.feed.line.stopping());
    // A phone that was never here goes away with its code.
    let new = super::super::phone::Link::fake(VideoFeed::new(true), &output);
    engine.add(Origin::Phone(new.clone()), "Phone".into(), new.room().into(), "New".into()).unwrap();
    assert_eq!(engine.cancel_pairing(new.room()).unwrap().sources.len(), 2);
}

#[test]
fn a_sound_kept_on_its_own_track_goes_on_after_a_reconnect() {
    let studio = Studio::new(1, 0, (320, 180));
    let engine = &studio.engine;
    let output = engine.snapshot().output;
    let link = super::super::phone::Link::fake(studio.video[0].clone(), &output);
    lock(&engine.state).sources[0].origin = Origin::Phone(link.clone());
    link.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    {
        let mut state = lock(&engine.state);
        state.output.separate_tracks = true;
        state.open_tracks();
        assert_eq!(state.spares.len(), 1);
    }
    let next = super::super::phone::Link::fake(VideoFeed::new(true), &output);
    engine.replace_phone("s1", next.clone()).unwrap();
    assert_eq!((link.sound.heard(), next.sound.heard()), (0, 1));
}

#[test]
fn several_phones_are_asked_for_their_tile_and_never_less_than_720p() {
    let mut studio = Studio::new(0, 0, (320, 180));
    studio.output(1080, false, 30, Container::Mkv);
    let output = studio.engine.snapshot().output;
    let phones: Vec<_> = (1..=4)
        .map(|number| {
            let link = super::super::phone::Link::fake(VideoFeed::new(true), &output);
            let room = format!("room{number}");
            studio.engine.add(Origin::Phone(link.clone()), "Phone".into(), room, format!("Phone {number}")).unwrap();
            let mut data = link.feed.buffer();
            data.resize(frame_bytes(320, 180), 0);
            link.feed.push(Frame { width: 320, height: 180, data, time: now(), bt709: true, full_range: false });
            link
        })
        .collect();
    let quarter = |id: &str, x: f64, y: f64| Tile { rect: Rect { x, y, w: 0.5, h: 0.5 }, ..Tile::new(id) };
    // Four phones in a grid. Each fills a quarter of the frame, which needs only a
    // half-height picture, but no phone in the picture is asked for less than 720p.
    studio.scene(vec![quarter("s1", 0.0, 0.0), quarter("s2", 0.5, 0.0), quarter("s3", 0.0, 0.5), quarter("s4", 0.5, 0.5)]);
    for link in &phones {
        assert_eq!(link.asked(), (1280, 720, 30));
        // A phone set to its best may send more, but four of them share one computer.
        assert_eq!(link.offered(), (1080, "landscape"));
    }
    // One of them across the whole frame is asked for the whole frame, and a phone in no
    // tile at all drops to a thumbnail until it is put back.
    studio.scene(vec![Tile::new("s1"), quarter("s2", 0.5, 0.5)]);
    assert_eq!(phones[0].asked(), (1920, 1080, 30));
    assert_eq!(phones[1].asked(), (1280, 720, 30));
    assert_eq!(phones[2].asked(), (640, 360, 30));
    assert_eq!(phones[2].offered().0, 360);
    // Two phones may each send more than four, and one on its own as much as it can.
    assert_eq!(phones[0].offered().0, 1440);
    // A quarter of the frame showing a quarter of the picture needs all of the picture.
    let close = Tile { crop: Rect { x: 0.0, y: 0.0, w: 0.5, h: 0.5 }, ..quarter("s3", 0.0, 0.0) };
    studio.scene(vec![close]);
    assert_eq!(phones[2].asked(), (1920, 1080, 30));
    assert_eq!(phones[2].offered().0, 2160);
    // While a take is running the ask only grows, so a layout being played with cannot
    // soften what is already being written. The phone keeps sending, because a phone
    // that has put nothing into the take has nothing to soften.
    studio.engine.start(0, true).unwrap();
    studio.phase(Phase::Recording);
    let fresh = || {
        let mut data = phones[2].feed.buffer();
        data.resize(frame_bytes(320, 180), 0);
        phones[2].feed.push(Frame { width: 320, height: 180, data, time: now(), bt709: true, full_range: false });
    };
    fresh();
    studio.scene(vec![quarter("s3", 0.0, 0.0)]);
    assert_eq!(phones[2].asked(), (1920, 1080, 30));
    // A stall does not reopen the guard either.
    studio.scene(vec![quarter("s3", 0.5, 0.5)]);
    assert_eq!(phones[2].asked(), (1920, 1080, 30));
}

#[test]
fn an_unmuted_phone_gets_its_own_place_in_the_mixer() {
    let studio = Studio::new(1, 0, (320, 180));
    let engine = &studio.engine;
    let output = engine.snapshot().output;
    let link = super::super::phone::Link::fake(studio.video[0].clone(), &output);
    lock(&engine.state).sources[0].origin = Origin::Phone(link.clone());
    let sounds = || engine.snapshot().sources.into_iter().filter(|source| source.kind == Kind::Microphone).collect::<Vec<_>>();
    engine.set_master(0.0).unwrap();
    assert!(sounds().is_empty());
    link.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    let mic = sounds().remove(0);
    assert!(!mic.away);
    engine.set_mix(&mic.id, 6.0, false).unwrap();
    // A take runs whether it speaks or not, and leaving the tab does not close it.
    engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    link.sound.push(now(), &[[0.5; 2]; 960]);
    std::thread::sleep(Duration::from_millis(400));
    link.unmuted.store(false, Relaxed);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(engine.snapshot().phase, Phase::Recording);
    let quiet = sounds().remove(0);
    assert!(quiet.away);
    assert_eq!((quiet.status, quiet.gain), (Status::Live, 6.0));
    assert!(studio.finish().duration > 1.5);
    engine.show(false).unwrap();
    assert!(!link.sound.line.stopping());
    engine.show(true).unwrap();
    // Paired again, it is the same sound with the same level, on the new connection.
    let next = super::super::phone::Link::fake(VideoFeed::new(true), &output);
    engine.replace_phone("s1", next.clone()).unwrap();
    assert_eq!(sounds().len(), 1);
    assert_eq!(sounds()[0].gain, 6.0);
    next.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    assert_eq!(sounds().len(), 1);
    // Taken out of the mixer, the phone is muted too, so it does not come straight back.
    engine.remove(&mic.id).unwrap();
    assert!(!next.unmuted.load(Relaxed));
    assert!(sounds().is_empty());
    next.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    assert_eq!(sounds().len(), 1);
    // And the phone takes its microphone with it.
    engine.remove("s1").unwrap();
    assert!(engine.snapshot().sources.is_empty());
}

#[test]
fn a_fifth_sound_mutes_the_phone_instead_of_joining() {
    let studio = Studio::new(1, 4, (320, 180));
    let engine = &studio.engine;
    let link = super::super::phone::Link::fake(studio.video[0].clone(), &engine.snapshot().output);
    lock(&engine.state).sources[0].origin = Origin::Phone(link.clone());
    link.unmuted.store(true, Relaxed);
    engine.set_master(0.0).unwrap();
    assert!(!link.unmuted.load(Relaxed));
    assert_eq!(engine.snapshot().sources.len(), 5);
}

#[test]
fn a_source_turned_by_hand_stays_turned() {
    let studio = Studio::new(1, 0, (320, 180));
    let engine = &studio.engine;
    assert_eq!(engine.snapshot().sources[0].turn, 0);
    assert!(engine.set_turn("s1", 45).is_err());
    engine.set_turn("s1", 90).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let view = engine.snapshot().sources.remove(0);
    assert_eq!((view.turn, view.width, view.height), (90, 180, 320));
    let next = super::super::phone::Link::fake(VideoFeed::new(true), &engine.snapshot().output);
    lock(&engine.state).sources[0].origin = Origin::Phone(next.clone());
    let again = super::super::phone::Link::fake(VideoFeed::new(true), &engine.snapshot().output);
    engine.replace_phone("s1", again.clone()).unwrap();
    assert_eq!(again.feed.turn.load(Relaxed), 1);
}

#[test]
fn the_frame_waits_for_the_slowest_phone_in_the_scene() {
    let mut studio = Studio::new(0, 0, (320, 180));
    let output = studio.engine.snapshot().output;
    let phones: Vec<_> = (1..=2)
        .map(|number| {
            let link = super::super::phone::Link::fake(VideoFeed::new(true), &output);
            let room = format!("room{number}");
            studio.engine.add(Origin::Phone(link.clone()), "Phone".into(), room, format!("Phone {number}")).unwrap();
            let mut data = link.feed.buffer();
            data.resize(frame_bytes(320, 180), 0);
            link.feed.push(Frame { width: 320, height: 180, data, time: now(), bt709: true, full_range: false });
            link
        })
        .collect();
    phones[0].latency.store(SECOND / 10, Relaxed);
    phones[1].latency.store(SECOND * 3 / 10, Relaxed);
    let half = |id: &str, y: f64| Tile { rect: Rect { x: 0.0, y, w: 1.0, h: 0.5 }, ..Tile::new(id) };
    studio.scene(vec![half("s1", 0.0), half("s2", 0.5)]);
    assert_eq!(studio.engine.plan().unwrap().delay, SECOND * 3 / 10 + SECOND / 20);
    // Taking the slow one out of the scene lets the frame go back to the quick one.
    studio.scene(vec![half("s1", 0.0)]);
    assert_eq!(studio.engine.plan().unwrap().delay, DELAY);
}

/// A phone whose pictures take most of a second to arrive, beside a microphone that is quick.
#[test]
fn a_very_slow_phone_stays_with_the_sound() {
    let mut studio = Studio::new(0, 1, (640, 360));
    let link = super::super::phone::Link::fake(VideoFeed::new(true), &studio.engine.snapshot().output);
    let late = SECOND * 7 / 10;
    link.latency.store(late, Relaxed);
    let (phone, feed, run, origin) = (link.clone(), link.feed.clone(), studio.running.clone(), studio.origin);
    let overslept = studio.overslept.clone();
    device(move || {
        for number in ((now() - origin) * 30 / SECOND) as u64.. {
            let captured = tick(origin, number, 30);
            // A few in every second take longer still, the ones that flash among them.
            let extra = if number * 7 % 30 < 6 { SECOND / 10 } else { 0 };
            sleep_until(captured + late + extra, &overslept);
            if !run.load(Relaxed) || feed.line.stopping() {
                return;
            }
            let mut data = feed.buffer();
            data.resize(frame_bytes(640, 360), 0);
            render(&mut data, 640, 360, number as u32);
            feed.push(Frame { width: 640, height: 360, data, time: captured, bt709: true, full_range: false });
            // Measured as a real one is, so the frame waits for the late ones too.
            phone.measure(captured);
        }
    });
    studio.engine.add(Origin::Phone(link), "Phone".into(), "room".into(), "Phone".into()).unwrap();
    studio.scene(vec![Tile::new("s2")]);
    until(|| studio.engine.snapshot().sources.iter().all(|source| source.status == Status::Live));
    let saved = studio.record(Duration::from_secs(7));
    let (seen, heard) = markers(&saved.path, 30.0);
    let (markers, worst) = worst_sync(&saved.path, 30.0);
    eprintln!(
        "{:.2} s, {markers} markers, worst offset {:.1} ms, flashes at {seen:.2?}, clicks at {heard:.2?}, {} frames late",
        saved.duration, worst * 1000.0, studio.engine.snapshot().progress.late
    );
    assert!(markers >= 3 && worst < 0.05, "{markers} markers, {worst}, devices overslept {} ms", studio.overslept_ms());
}

#[test]
fn a_lost_camera_goes_blank_then_the_take_pauses_by_itself() {
    let studio = Studio::new(2, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_secs(1));
    let gone = || Failure { reason: Reason::Lost, message: "gone".into() };
    studio.video[0].line.fail(gone());
    std::thread::sleep(Duration::from_secs(1));
    assert_eq!(studio.engine.snapshot().phase, Phase::Recording);
    studio.video[1].line.fail(gone());
    studio.phase(Phase::Paused);
    assert!(studio.engine.snapshot().progress.paused.is_some());
    let saved = studio.finish();
    assert!(saved.duration > 1.8, "{}", saved.duration);
}

#[test]
fn live_layout_changes_reach_the_file_whole() {
    let mut studio = Studio::new(2, 1, (320, 180));
    studio.output(720, true, 30, Container::Mkv);
    let half = |id: &str, y: f64| Tile { rect: Rect { x: 0.0, y, w: 1.0, h: 0.5 }, ..Tile::new(id) };
    studio.scene(vec![half("s1", 0.0), half("s2", 0.5)]);
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    for step in 0..40 {
        let x = f64::from(step) / 100.0;
        studio.scene(vec![Tile::new("s1"), Tile { rect: Rect { x, y: 0.6, w: 0.5, h: 0.3 }, circle: true, border: true, ..Tile::new("s2") }]);
        studio.engine.set_look("s2", Look { brightness: f64::from(step), ..Look::default() }).unwrap();
        std::thread::sleep(Duration::from_millis(30));
    }
    let saved = studio.finish();
    assert_eq!((saved.width, saved.height), (720, 1280));
    assert!(saved.path.extension().is_some_and(|kind| kind == "mkv"));
}

#[test]
fn the_sound_of_the_room_can_be_taken_off_a_microphone() {
    let studio = Studio::new(1, 1, (320, 180));
    // The camera is s1 and the microphone s2. Only a microphone hears a room.
    assert!(studio.engine.set_cancel("s1", true).is_err_and(|error| error.contains("microphone")));
    assert_eq!(studio.engine.echo_taps(), 0);

    studio.engine.set_cancel("s2", true).unwrap();
    // A made-up loopback, so the test opens no real output. It plays nothing, which is the
    // case that has to leave the microphone exactly as it was.
    let played = Arc::new(AudioFeed { steady: true, ..AudioFeed::default() });
    studio.engine.pretend_played(played);
    assert_eq!(studio.engine.echo_taps(), 1, "the microphone is not listening to the room");

    // The chain reads further ahead to pay for the filter's lag, so a take has to come out
    // the length it should, with its sound still against its picture.
    let saved = studio.record(Duration::from_millis(1600));
    assert!(saved.note.is_none(), "{saved:?}");
    assert!(saved.duration > 1.2, "{saved:?}");
    assert!(studio.engine.snapshot().sources.iter().any(|source| source.id == "s2" && source.cancel));

    // Turning it off lets go of the loopback rather than leaving it open for nothing.
    studio.engine.set_cancel("s2", false).unwrap();
    assert_eq!(studio.engine.echo_taps(), 0);
}

#[test]
fn every_sound_can_be_kept_on_its_own_track() {
    let studio = Studio::new(1, 2, (320, 180));
    studio.record_output(720, false, 30, Container::Mkv, true);
    let saved = studio.record(Duration::from_millis(1500));
    // One track for each microphone. Nothing is being monitored, so there is no reference.
    assert_eq!(saved.tracks, 2);
    assert_eq!(saved.track_sources.iter().map(|t| t.0.as_str()).collect::<Vec<_>>(), ["mic0", "mic1"]);
    assert!(saved.note.is_none(), "{saved:?}");
    // Continuing needs the same tracks in both files, or the two could not be joined.
    studio.record_output(720, false, 30, Container::Mkv, false);
    let refused = studio.engine.start_take(0, false, Some(saved.path.display().to_string()));
    assert!(refused.is_err_and(|error| error.contains("same sounds")), "a mismatch was allowed");
    // Refusing leaves nothing behind and the session usable.
    assert_eq!(studio.engine.snapshot().phase, Phase::Setup);
    studio.record_output(720, false, 30, Container::Mkv, true);
    studio.engine.start_take(0, false, Some(saved.path.display().to_string())).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1200));
    let combined = studio.finish();
    assert_eq!(combined.tracks, 2);
    assert_eq!(combined.track_sources, saved.track_sources);
    assert!(combined.duration > saved.duration + 0.9, "{combined:?}");
}

#[test]
fn moments_are_saved_with_the_take() {
    let studio = Studio::new(1, 1, (320, 180));
    assert!(studio.engine.mark(false).is_err());
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    for _ in 0..2 {
        std::thread::sleep(Duration::from_millis(1300));
        studio.engine.mark(false).unwrap();
        // Pressed twice by accident.
        assert_eq!(studio.engine.mark(false).unwrap().marks.len() as u64, studio.engine.snapshot().marks.len() as u64);
    }
    std::thread::sleep(Duration::from_millis(1300));
    assert_eq!(studio.engine.mark(false).unwrap().marks.len(), 3);
    assert_eq!(studio.engine.mark(true).unwrap().marks.len(), 2);
    let saved = studio.finish();
    assert_eq!(saved.marks.len(), 2);
    assert!((0.8..1.8).contains(&saved.marks[0]) && saved.marks[1] - saved.marks[0] > 1.0, "{:?}", saved.marks);
    assert_eq!(studio.leftovers(), 0);
}

#[test]
fn the_crop_preview_and_the_mixer_never_disturb_a_take() {
    let mut studio = Studio::new(2, 2, (640, 360));
    assert!(studio.engine.set_clean("s1", true).is_err() && studio.engine.set_master(40.0).is_err());
    assert!(studio.engine.set_monitor_level(-80.0).is_err());
    assert!(studio.engine.focus(Some("gone".into())).is_err());
    let sent = Arc::new(Mutex::new(Vec::new()));
    let seen = sent.clone();
    studio.engine.preview.connect(Some(Arc::new(move |data: Vec<u8>| lock(&seen).push(data[1..=data[0] as usize].to_vec()))));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    studio.engine.focus(Some("s2".into())).unwrap();
    studio.engine.set_clean("s4", true).unwrap();
    until(|| lock(&sent).iter().any(|id| id == b"whole"));
    studio.scene(vec![Tile { crop: Rect { x: 0.5, y: 0.5, w: 0.25, h: 0.25 }, ..Tile::new("s1") }]);
    studio.engine.set_master(-6.0).unwrap();
    // Turning the headphones down mid-take leaves the recording's own level alone.
    studio.engine.set_monitor_level(-18.0).unwrap();
    assert!(studio.engine.set_monitor_delay(-1.0).is_err() && studio.engine.set_monitor_delay(f64::NAN).is_err());
    studio.engine.set_monitor_delay(5000.0).unwrap();
    studio.engine.focus(None).unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    let view = studio.engine.snapshot();
    assert!(view.master == -6.0 && view.monitor_level == -18.0, "levels: {} {}", view.master, view.monitor_level);
    assert!(view.shield && !view.shielded());
    // Separate, because this one depends on what else the machine is doing.
    assert!(view.progress.late < 10, "{} frames were late out of {}. Stage timings {:#?}", view.progress.late, view.progress.frames, view.progress.usage.stages);
    assert!(studio.finish().duration > 1.4);
}

#[test]
fn a_cleaned_microphone_stays_level_with_the_picture() {
    // The generated beeps are not speech, so only the delay is checked: what goes in comes out on time.
    let mut voice = Voice::default();
    let mut block = vec![[0.0f32; 2]; 4800];
    voice.clean(&mut block);
    let mut block: Vec<Sample> = (0..9600).map(|i| [if i >= 4800 { (i as f32 * 0.06).sin() * 0.5 } else { 0.0 }; 2]).collect();
    voice.clean(&mut block);
    let first = block.iter().position(|sample| sample[0].abs() > 0.02).unwrap_or(9600) as i64;
    let expected = 4800 + LATENCY * i64::from(RATE) / SECOND;
    assert!((first - expected).abs() <= 720, "{first} {expected}");
}

#[test]
fn recording_needs_a_picture_and_confirms_silence() {
    let mut studio = Studio::new(1, 0, (320, 180));
    assert!(studio.engine.start(0, false).err().unwrap().contains("no sound"));
    studio.scene(vec![]);
    assert!(studio.engine.start(0, true).err().unwrap().contains("camera"));
    studio.scene(vec![Tile::new("s1")]);
    studio.engine.start(0, true).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1100));
    assert!(studio.finish().duration > 0.8);
}

#[test]
fn leaving_the_tab_releases_devices_but_never_a_take() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    studio.engine.show(false).unwrap();
    std::thread::sleep(Duration::from_secs(1));
    assert_eq!(studio.engine.snapshot().phase, Phase::Recording);
    assert!(studio.finish().duration > 0.8);
    let view = studio.engine.show(false).unwrap();
    assert!(view.sources.iter().all(|source| source.status == Status::Released));
    until(|| !lock(&studio.engine.state).looping);
}

fn soak(seconds: u64, resolution: u32, fps: u32) {
    let mut studio = Studio::new(3, 2, (1920, 1080));
    studio.output(resolution, false, fps, Container::Mp4);
    let inset = |id: &str, x: f64| Tile { rect: Rect { x, y: 0.6, w: 0.22, h: 0.39 }, circle: true, border: true, ..Tile::new(id) };
    studio.scene(vec![Tile::new("s1"), inset("s2", 0.5), inset("s3", 0.75)]);
    let seen = Arc::new(AtomicI64::new(0));
    let count = seen.clone();
    let engine = Arc::downgrade(&studio.engine);
    studio.engine.preview.connect(Some(Arc::new(move |_| {
        count.fetch_add(1, Relaxed);
        if let Some(engine) = engine.upgrade() {
            engine.preview.confirm();
        }
    })));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    let start = Instant::now();
    let mut waiting = 0;
    while start.elapsed() < Duration::from_secs(seconds) {
        std::thread::sleep(Duration::from_millis(500));
        let view = studio.engine.snapshot();
        assert_eq!(view.phase, Phase::Recording, "{:?}", view.progress);
        waiting = waiting.max(view.progress.waiting);
        if start.elapsed().as_secs() % 60 == 0 {
            eprintln!("{:?} {} frames, {} late, {} MB working set", start.elapsed(), view.progress.frames, view.progress.late, memory() / 1_000_000);
        }
    }
    let saved = studio.finish();
    let progress = studio.engine.snapshot().progress;
    let (markers, worst) = worst_sync(&saved.path, 30.0);
    let percent = progress.late as f64 / progress.frames as f64 * 100.0;
    eprintln!(
        "{resolution}p{fps} with {}: {} frames, {} late ({percent:.2}%), deepest queue {waiting}, {:.1} preview fps, {markers} markers, worst offset {:.1} ms, {:.1} Mbps",
        progress.encoder, progress.frames, progress.late, seen.load(Relaxed) as f64 / seconds as f64, worst * 1000.0, saved.bytes as f64 * 8.0 / saved.duration / 1e6
    );
    assert!(percent < 0.5 && worst < 0.05 && markers as u64 + 2 >= seconds);
}

/// Working set of this process, from the same counter Task Manager shows.
fn memory() -> u64 {
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &format!("(Get-Process -Id {}).WorkingSet64", std::process::id())])
        .output();
    output.ok().and_then(|output| String::from_utf8_lossy(&output.stdout).trim().parse().ok()).unwrap_or(0)
}

#[test]
#[ignore = "one minute at 1080p30 and one at 1080p60, full load"]
fn sustained_load() {
    soak(60, 1080, 30);
}

#[test]
#[ignore = "one minute at 1080p60, full load"]
fn sustained_load_60() {
    soak(60, 1080, 60);
}

#[test]
#[ignore = "ten-minute 1080p30 soak"]
fn ten_minute_soak() {
    soak(600, 1080, 30);
}

/// Records this computer's own cameras and microphones into a temporary folder that
/// is deleted when the test ends.
#[test]
#[ignore = "records real cameras and microphones for twenty seconds, then deletes the file"]
fn real_devices() {
    let folder = tempfile::tempdir().unwrap();
    let engine = Engine::new(folder.path().into(), folder.path().join("index.json"), Box::new(|_| {}));
    let mut tiles = Vec::new();
    for input in super::super::devices::scan().unwrap().inputs {
        let camera = input.kind == "camera";
        // Virtual cameras have no USB path and would hide problems with real ones.
        if camera && !input.path.to_lowercase().contains("usb#") {
            continue;
        }
        let origin = if camera { Origin::Camera(input.path) } else { Origin::Microphone(input.path) };
        let view = engine.add(origin, input.name.clone(), input.id, input.name).unwrap();
        if camera {
            let x = tiles.len() as f64 * 0.5;
            tiles.push(Tile { rect: Rect { x, y: 0.0, w: 0.5, h: 1.0 }, ..Tile::new(&view.sources.last().unwrap().id) });
        }
    }
    eprintln!("{} real cameras", tiles.len());
    let output = Output { folder: folder.path().into(), ..lock(&engine.state).output.clone() };
    engine.set_output(output).unwrap();
    engine.set_scene(Scene { revision: 1, tiles }).unwrap();
    until(|| engine.snapshot().sources.iter().all(|source| source.status == Status::Live));
    std::thread::sleep(Duration::from_secs(1));
    engine.start(0, false).unwrap();
    until(|| engine.snapshot().phase == Phase::Recording);
    std::thread::sleep(Duration::from_secs(20));
    engine.stop().unwrap();
    until(|| engine.snapshot().phase == Phase::Setup);
    let view = engine.snapshot();
    for source in &view.sources {
        eprintln!("{:?} {} {:?}", source.kind, source.mode, source.status);
    }
    let saved = view.saved.unwrap_or_else(|| panic!("{:?}", view.problem));
    eprintln!("{:.2} s, {} bytes, {:?}, {:?}", saved.duration, saved.bytes, saved.note, view.progress);
    engine.show(false).unwrap();
    assert!(saved.duration > 19.0);
}


#[test]
fn continuing_after_cancel_keeps_the_original_and_new_takes_are_independent() {
    let studio = Studio::new(1, 1, (320, 180));
    let original = studio.record(Duration::from_millis(1250));
    let engine = &studio.engine;
    assert!(engine.start_take(0, false, Some("unrelated.mp4".into())).is_err());
    let path = original.path.to_string_lossy().into_owned();
    engine.start_take(5, false, Some(path.clone())).unwrap();
    assert_eq!(engine.cancel().unwrap().saved.unwrap().path, original.path);
    engine.start_take(0, false, Some(path)).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1250));
    let combined = studio.finish();
    assert!(combined.duration > original.duration + 0.8, "{combined:?}");
    let fresh = studio.record(Duration::from_millis(600));
    assert!(fresh.duration < combined.duration);
    assert!(original.path.exists() && combined.path.exists() && fresh.path.exists());
}

/// Where the frame time goes at the sizes that made the GPU question worth asking again.
///
/// Today a display frame crosses the bus twice: down from the card so it can be converted
/// and composed here, and back up into the encoder. Composing in a shader would save both
/// trips, and it is a large change that fails in ways this path does not. So the numbers
/// come first: build it only if getting the picture and composing it are what fill the
/// frame, and not the encoder, which is on the card already.
///
/// The cameras are made up, so Capture reads nothing here — that trip is measured on a
/// real display by `screen_tests`. What this measures is Compose, which is the work a
/// shader would take over, and Push, which it would not.
#[test]
#[ignore = "needs a hardware encoder that keeps up at 4K; prints numbers and checks little"]
fn where_the_time_goes_at_large_sizes() {
    for (resolution, fps) in [(1080, 60), (2160, 30), (2160, 60), (4320, 30)] {
        let mut studio = Studio::new(2, 1, (1920, 1080));
        if let Err(why) = studio.try_output(resolution, fps) {
            eprintln!("\n{resolution}p{fps}: {why}");
            continue;
        }
        let inset = |id: &str| Tile { rect: Rect { x: 0.7, y: 0.65, w: 0.28, h: 0.34 }, border: true, ..Tile::new(id) };
        studio.scene(vec![Tile::new("s1"), inset("s2")]);
        studio.engine.start(0, false).unwrap();
        studio.phase(Phase::Recording);
        std::thread::sleep(Duration::from_secs(10));
        let progress = studio.engine.snapshot().progress;
        let saved = studio.finish();
        let budget = 1000.0 / f64::from(fps);
        let late = progress.late as f64 / progress.frames.max(1) as f64 * 100.0;
        eprintln!(
            "\n{resolution}p{fps} on {} — {:.1} ms a frame to spend, {} frames, {} late ({late:.2}%), {:.0}% of one core, {} MB",
            progress.encoder, budget, progress.frames, progress.late, progress.usage.cpu, progress.usage.memory / 1_000_000
        );
        for stage in &progress.usage.stages {
            if stage.rate <= 0.0 {
                continue;
            }
            eprintln!(
                "  {:<8} {:6.2} ms mean  {:6.2} ms worst  {:6.1} a second  = {:5.1}% of the frame",
                stage.name,
                stage.mean,
                stage.worst,
                stage.rate,
                stage.mean * stage.rate / 10.0
            );
        }
        eprintln!("  saved {} × {}, {:.1} s, {:.1} Mbps", saved.width, saved.height, saved.duration, saved.bytes as f64 * 8.0 / saved.duration / 1e6);
    }
}

#[test]
#[ignore = "requires a real-time 4K encoder"]
fn uhd_recording() {
    let studio = Studio::new(1, 1, (1920, 1080));
    studio.output(2160, false, 30, Container::Mp4);
    let saved = studio.record(Duration::from_secs(6));
    let progress = studio.engine.snapshot().progress;
    eprintln!("4K: {progress:?} {saved:?}");
    assert_eq!((saved.width, saved.height), (3840, 2160));
    assert!(saved.duration > 5.5 && saved.note.is_none());
}

#[test]
fn sounds_can_be_left_out_of_the_headphones() {
    let studio = Studio::new(1, 1, (320, 180));
    let heard = |view: Snapshot| view.sources.iter().find(|source| source.kind == Kind::Microphone).map(|source| source.heard);
    assert_eq!(heard(studio.engine.snapshot()), Some(true));
    assert_eq!(heard(studio.engine.set_heard("s2", false).unwrap()), Some(false));
    assert!(studio.engine.set_heard("gone", false).is_err());
}

/// Plays and keeps nothing: the only sound in the session is what the computer already plays.
#[test]
#[ignore = "opens the speaker loopback and every output"]
fn monitoring_never_feeds_the_recorded_speaker() {
    let folder = tempfile::tempdir().unwrap();
    let engine = Engine::new(folder.path().join("out"), folder.path().join("index.json"), Box::new(|_| {}));
    let speakers = super::super::platform::devices::speakers().unwrap();
    let usual = speakers.iter().find(|speaker| speaker.default).unwrap();
    assert!(engine.set_monitor(true, None).unwrap().monitoring);
    // Recording the same output ends it.
    assert!(!engine.add(Origin::System, "System".into(), "system".into(), "System audio".into()).unwrap().monitoring);
    assert!(engine.set_monitor(true, None).is_err());
    assert!(engine.set_monitor(true, Some(usual.key.clone())).is_err());
    for other in speakers.iter().filter(|speaker| !speaker.default) {
        assert!(engine.set_monitor(true, Some(other.key.clone())).unwrap().monitoring);
        std::thread::sleep(Duration::from_secs(1));
        assert!(engine.snapshot().monitoring, "{:?}", engine.snapshot().problem);
        eprintln!("also listened on {}", other.label);
    }
    engine.set_mix("s1", 0.0, true).unwrap();
    assert!(engine.set_monitor(true, None).unwrap().monitoring);
    assert!(!engine.set_mix("s1", 0.0, false).unwrap().monitoring);
    // An output that is gone is reported instead of staying silent.
    engine.remove("s1").unwrap();
    engine.add(Origin::FakeAudio(Arc::default()), "Fixture".into(), "mic".into(), "Mic".into()).unwrap();
    engine.set_monitor(true, Some("{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}".into())).unwrap();
    until(|| !engine.snapshot().monitoring);
    assert!(engine.snapshot().problem.unwrap().contains("Monitoring stopped"));
    engine.show(false).unwrap();
}

/// What the finished recording is made of: files beside it in the folder, and the leftover takes.
fn only_file(studio: &Studio, saved: &Saved) {
    let out = studio.folder.path().join("out");
    let files: Vec<_> = std::fs::read_dir(&out).unwrap().flatten().filter(|entry| entry.path().is_file()).map(|entry| entry.path()).collect();
    assert_eq!(files, vec![saved.path.clone()], "the recording should be one file");
    assert_eq!(studio.leftovers(), 0, "parts were left behind");
    assert!(!saved.name.contains(" - "), "{}", saved.name);
}

#[test]
fn a_full_encoder_moves_on_without_a_gap_and_leaves_one_file() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.mark(false).unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.slow.store(true, Relaxed);
    until(|| studio.engine.snapshot().progress.rolled == 1);
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.mark(false).unwrap();
    // A moment from the first part can still be undone after the new part has begun.
    assert_eq!(studio.engine.mark(true).unwrap().marks.len(), 1);
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.mark(false).unwrap();
    assert_eq!(studio.engine.snapshot().phase, Phase::Recording);
    let elapsed = studio.engine.snapshot().progress.seconds;
    let saved = studio.finish();
    // Every frame sent is in the file: the old encoder finished what it was given and the new one
    // was given everything that arrived while it opened.
    assert!((saved.duration - elapsed).abs() < 1.0, "{} s kept of {elapsed} s", saved.duration);
    assert!(saved.note.is_none(), "{:?}", saved.note);
    assert_eq!(saved.marks.len(), 2, "{:?}", saved.marks);
    assert!(saved.marks[0] < 2.0 && saved.marks[1] > 4.0, "{:?}", saved.marks);
    only_file(&studio, &saved);
}

#[test]
fn a_dead_encoder_carries_on_and_says_what_it_lost() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1500));
    studio.engine.mark(false).unwrap();
    // Long enough for the first four-second part to close, as a recording this long would have.
    std::thread::sleep(Duration::from_millis(4000));
    studio.engine.crash.store(true, Relaxed);
    until(|| studio.engine.snapshot().progress.rolled == 1);
    std::thread::sleep(Duration::from_millis(2500));
    studio.engine.mark(false).unwrap();
    assert_eq!(studio.engine.snapshot().phase, Phase::Recording, "the recording ended instead of carrying on");
    let saved = studio.finish();
    assert!(saved.duration > 6.5, "only {} s were kept", saved.duration);
    assert_eq!(saved.marks.len(), 2, "{:?}", saved.marks);
    assert!(saved.marks[1] > saved.marks[0] + 1.0);
    only_file(&studio, &saved);
}

#[test]
fn an_encoder_that_keeps_failing_ends_the_recording_with_the_reason() {
    let studio = Studio::new(1, 1, (320, 180));
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_millis(1500));
    // Each new encoder is broken as soon as it takes over, however long this computer needs to open it.
    for rolled in 1..=4 {
        studio.engine.crash.store(true, Relaxed);
        until(|| {
            let view = studio.engine.snapshot();
            view.phase != Phase::Recording || view.progress.rolled >= rolled
        });
    }
    studio.phase(Phase::Setup);
    let view = studio.engine.snapshot();
    assert!(view.saved.is_some(), "what was recorded is kept: {:?}", view.problem);
}

/// Puts one destination in the Live list, pointed at a test server on this computer, and turns it on.
fn destination(studio: &Studio, server: &super::super::live::tests::Listener) {
    studio.engine.with_live(|live| live.add(&server.link)).unwrap();
    let id = studio.engine.snapshot().live.destinations().last().unwrap().id().to_string();
    studio.engine.with_live(|live| live.toggle(&id, true)).unwrap();
}

/// Seconds of stream the frame loop skipped because the computer was short of time. A slow
/// machine encoding take and stream in software skips some, by design, and the server then
/// gets that much less; what it got plus what was skipped is how long the stream ran.
fn skipped(studio: &Studio) -> f64 {
    studio.engine.snapshot().live.dropped_frames() as f64 / f64::from(super::super::live::FPS)
}

fn live_state(studio: &Studio) -> String {
    studio.engine.snapshot().live.destinations().first().map_or("none".into(), |d| d.state().to_string())
}

#[test]
fn a_stream_without_a_take_writes_no_file() {
    use super::super::live::tests::{probe, Listener};
    let studio = Studio::new(1, 1, (320, 180));
    let server = Listener::open(studio.folder.path(), "alone");
    destination(&studio, &server);
    studio.engine.go_live().unwrap();
    until(|| live_state(&studio) == "live");
    assert!(studio.engine.busy(), "closing the app now would end the stream");
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(studio.engine.snapshot().phase, Phase::Setup);
    let lost = skipped(&studio);
    studio.engine.end_live().unwrap();
    assert!(!studio.engine.busy());
    let (seconds, both) = probe(&server.wait());
    assert!(both && seconds > 1.0 && seconds + lost > 2.5, "{seconds:.1} s arrived, {lost:.1} s skipped");
    let out = studio.folder.path().join("out");
    let written = std::fs::read_dir(&out).map(|entries| entries.count()).unwrap_or(0);
    assert_eq!(written, 0, "streaming alone wrote something to the recordings folder");
}

#[test]
fn a_take_and_a_stream_run_side_by_side_and_neither_stops_the_other() {
    use super::super::live::tests::{probe, Listener};
    let studio = Studio::new(2, 2, (320, 180));
    let server = Listener::open(studio.folder.path(), "beside");
    destination(&studio, &server);
    studio.engine.go_live().unwrap();
    until(|| live_state(&studio) == "live");
    // A take starts and stops while live, and the stream goes on through both. Long enough
    // for a slow computer that drops frames to show several sync marks.
    let saved = studio.record(Duration::from_secs(8));
    let (count, worst) = worst_sync(&saved.path, f64::from(saved.fps));
    assert!(count >= 2 && worst < 0.05, "the take drifted while streaming: {count} markers, {worst:.3} s, devices overslept {} ms", studio.overslept_ms());
    assert_eq!(live_state(&studio), "live", "stopping the take touched the stream");
    // Ending the stream mid-take leaves the take alone.
    studio.engine.start(0, false).unwrap();
    studio.phase(Phase::Recording);
    std::thread::sleep(Duration::from_secs(1));
    let lost = skipped(&studio);
    studio.engine.end_live().unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(studio.engine.snapshot().phase, Phase::Recording);
    let second = studio.finish();
    assert!(second.duration > 2.0, "{}", second.duration);
    let (seconds, both) = probe(&server.wait());
    assert!(both && seconds > 3.0 && seconds + lost > 6.0, "the stream did not run through the take: {seconds:.1} s arrived, {lost:.1} s skipped");
}

/// Step 1 of going live: the cost of a second encode beside a take, on this computer.
#[test]
#[ignore = "measures this computer; prints numbers"]
fn what_a_stream_costs_beside_a_take() {
    use super::super::live::tests::Listener;
    for (resolution, fps, streaming) in [(1080, 30, false), (1080, 30, true), (1080, 60, false), (1080, 60, true), (2160, 30, false), (2160, 30, true)] {
        let mut studio = Studio::new(2, 1, (1920, 1080));
        if let Err(why) = studio.try_output(resolution, fps) {
            eprintln!("\n{resolution}p{fps}: {why}");
            continue;
        }
        let inset = |id: &str| Tile { rect: Rect { x: 0.7, y: 0.65, w: 0.28, h: 0.34 }, border: true, ..Tile::new(id) };
        studio.scene(vec![Tile::new("s1"), inset("s2")]);
        let server = streaming.then(|| Listener::open(studio.folder.path(), "cost"));
        if let Some(server) = &server {
            destination(&studio, server);
            studio.engine.go_live().unwrap();
            until(|| live_state(&studio) == "live");
        }
        studio.engine.start(0, false).unwrap();
        studio.phase(Phase::Recording);
        std::thread::sleep(Duration::from_secs(15));
        let view = studio.engine.snapshot();
        let progress = view.progress;
        let late = progress.late as f64 / progress.frames.max(1) as f64 * 100.0;
        eprintln!(
            "\n{resolution}p{fps} take on {}{} — {} frames, {} late ({late:.2}%), {:.0}% CPU, {} MB",
            progress.encoder,
            if streaming { format!(" + 1080p30 stream on {}, {} stream frames skipped", view.live.encoder_name().unwrap_or("?"), view.live.dropped_frames()) } else { " alone".into() },
            progress.frames, progress.late, progress.usage.cpu, progress.usage.memory / 1_000_000
        );
        for stage in progress.usage.stages.iter().filter(|stage| stage.rate > 0.0) {
            eprintln!("  {:<8} {:6.2} ms mean  {:6.2} ms worst  {:6.1} a second", stage.name, stage.mean, stage.worst, stage.rate);
        }
        studio.finish();
        let _ = studio.engine.end_live();
    }
}
