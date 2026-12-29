//! The one recording session. Commands change the state below; a single timed thread
//! reads it once per frame, so every change reaches the file as a whole.
use super::{
    audio::{default_speaker, listen},
    camera,
    clock::{now, tick, RATE, SECOND},
    compositor::{compose, frame_bytes, neutralize, Frame, Layer, Painters},
    cutout::{self, Cutout},
    feed::{lock, AudioFeed, Control, Failure, Status, VideoFeed},
    echo::{self, Canceller},
    live::{Live, LiveView},
    mixer::{decibels, gain, ramp, to_pcm, Leveler, Limiter, Ring, Sample, Verdict},
    monitor::{Channel, Monitor},
    preview::Preview,
    scene::{Look, Scene, Tile},
    screen,
    stream::Stream,
    take::{free_space, keep_marks, prepare_folder, seconds_left, unfinished, Saved, Sealed, Take, Unfinished},
    usage::{timed, Stage, Usage, Watcher},
    voice::{Voice, LATENCY},
    writer::{choose, encoder_name, Container, Profile, Track, Writer},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::Ordering::Relaxed, Arc, Mutex},
    time::Duration,
};
use super::platform::{machine, Following, ScreenTarget};
use super::focus::{Focused, Settle};

/// Every input gets this long to deliver before its moment is written. Webcams in low
/// light were measured up to 120 ms late.
pub(super) const DELAY: i64 = SECOND * 15 / 100;
/// A feed must still be holding what was captured a delay ago, or the picture runs ahead.
const _: () = assert!(DELAY < super::feed::HELD);
const MAX_VIDEO: usize = 4;
const MAX_AUDIO: usize = 4;
/// The top of a microphone's or the system audio's fader, in decibels.
const FADER_MAX: f64 = 24.0;
/// Longer gaps mean the computer slept. The take pauses instead of filling them.
const ASLEEP: i64 = SECOND * 3;
const MAX_MARKS: usize = 99;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Phase {
    Setup,
    Preparing,
    Countdown,
    Recording,
    Paused,
    Finalizing,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Kind {
    Camera,
    Phone,
    Window,
    Display,
    Microphone,
    System,
}

impl Kind {
    fn is_video(self) -> bool {
        matches!(self, Self::Camera | Self::Phone | Self::Window | Self::Display)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Output {
    pub resolution: u32,
    pub portrait: bool,
    pub fps: u32,
    pub quality: String,
    pub container: Container,
    pub folder: PathBuf,
    pub name: String,
    /// Keep every sound on its own track beside the mix, and the played sound with them.
    /// It costs disk and confuses simple players, so it is off unless asked for.
    pub separate_tracks: bool,
}

impl Output {
    fn profile(&self) -> Result<Profile, String> {
        Profile::new(self.resolution, self.portrait, self.fps, &self.quality)
    }
}

/// Where a source comes from, kept so it can be opened again.
#[derive(Clone)]
pub(super) enum Origin {
    Camera(String),
    Phone(Arc<super::phone::Link>),
    /// The microphone of a phone that is also a camera here.
    PhoneSound(Arc<super::phone::Link>),
    Microphone(String),
    System,
    Screen(ScreenTarget, Kind),
    #[cfg(test)]
    FakeVideo(Arc<VideoFeed>),
    #[cfg(test)]
    FakeAudio(Arc<AudioFeed>),
}

#[derive(Clone)]
enum Input {
    Video(Arc<VideoFeed>),
    Audio(Arc<AudioFeed>),
}

impl Origin {
    fn kind(&self) -> Kind {
        match self {
            Self::Camera(_) => Kind::Camera,
            Self::Phone(_) => Kind::Phone,
            Self::Microphone(_) | Self::PhoneSound(_) => Kind::Microphone,
            Self::System => Kind::System,
            Self::Screen(_, kind) => *kind,
            #[cfg(test)]
            Self::FakeVideo(_) => Kind::Camera,
            #[cfg(test)]
            Self::FakeAudio(_) => Kind::Microphone,
        }
    }

    /// The phone this comes from. It holds its own connection, so it is never closed and
    /// opened like a device that is plugged in.
    fn phone(&self) -> Option<&Arc<super::phone::Link>> {
        match self {
            Self::Phone(link) | Self::PhoneSound(link) => Some(link),
            _ => None,
        }
    }

    fn open(&self, output: &Output, cursor: bool, shield: bool) -> Input {
        match self {
            Self::Phone(link) => Input::Video(link.feed.clone()),
            Self::PhoneSound(link) => Input::Audio(link.sound.clone()),
            Self::Camera(path) => Input::Video(camera::open(path.clone(), output.resolution, output.fps)),
            Self::Microphone(path) => Input::Audio(listen(Some(path.clone()), false)),
            Self::System => Input::Audio(listen(None, true)),
            Self::Screen(item, _) => Input::Video(screen::open(item.clone(), output.fps, cursor, shield)),
            #[cfg(test)]
            Self::FakeVideo(feed) => Input::Video(feed.clone()),
            #[cfg(test)]
            Self::FakeAudio(feed) => Input::Audio(feed.clone()),
        }
    }
}

impl Input {
    fn stop(&self) {
        match self {
            Self::Video(feed) => feed.line.stop(),
            Self::Audio(feed) => feed.line.stop(),
        }
    }
    fn wait(&self) {
        let limit = Duration::from_secs(3);
        match self {
            Self::Video(feed) => feed.line.wait(limit),
            Self::Audio(feed) => feed.line.wait(limit),
        };
    }
    fn status(&self) -> Status {
        match self {
            Self::Video(feed) => feed.line.status(feed.steady),
            Self::Audio(feed) => feed.line.status(feed.steady),
        }
    }
    fn failure(&self) -> Option<Failure> {
        match self {
            Self::Video(feed) => feed.line.failure(),
            Self::Audio(feed) => feed.line.failure(),
        }
    }
}

impl Source {
    fn new(id: String, origin: Origin, input: Input, device: String, device_id: String, label: &str) -> Self {
        Self { id, label: short(label, 40), device, device_id, origin, again: false, input: Some(input), look: Look::default(), cutout: Cutout::default(), stage: None, turn: 0, gain: 0.0, boost: 0.0, leveling: false, level_note: None, muted: false, clean: false, cancel: false, heard: true, cursor: true }
    }

    /// Opens the device, turned the way it was turned before.
    fn open(&mut self, output: &Output, shield: bool) {
        self.input = Some(self.origin.open(output, self.cursor, shield));
        self.apply_turn();
    }

    /// A phone's microphone that is muted on the phone, so nothing comes from it.
    fn away(&self) -> bool {
        matches!(&self.origin, Origin::PhoneSound(link) if !link.unmuted.load(Relaxed))
    }

    fn apply_turn(&self) {
        if let Some(Input::Video(feed)) = &self.input {
            feed.turn.store((self.turn / 90) as u8, Relaxed);
        }
    }

    /// Starts the background work when the camera needs it, stops it when it does not, and
    /// starts it afresh when the camera has been replaced by another feed.
    fn tend_stage(&mut self, hub: &Arc<cutout::Hub>) {
        let feed = match &self.input {
            Some(Input::Video(feed)) if self.cutout.on() => feed,
            _ => {
                self.stage = None;
                return;
            }
        };
        if self.stage.as_ref().is_some_and(|stage| stage.uses(feed)) {
            return;
        }
        self.stage = Some(cutout::Stage::start(feed.clone(), self.cutout.clone(), hub.root.clone(), hub.library.clone()));
    }
}

struct Source {
    id: String,
    label: String,
    device: String,
    device_id: String,
    origin: Origin,
    /// A phone that was here before and is being paired again, so giving up on the code keeps it.
    again: bool,
    /// `None` while the Record tab is closed and its devices are released.
    input: Option<Input>,
    look: Look,
    /// Degrees the picture is turned clockwise by hand: 0, 90, 180 or 270.
    turn: u32,
    /// What to do with the background behind the person. Cameras only.
    cutout: Cutout,
    /// Works while `cutout` is on. Made when the frame loop first needs it, and again if the
    /// camera is replaced, so it always belongs to the picture that is showing.
    stage: Option<Arc<cutout::Stage>>,
    gain: f64,
    /// Extra level added ahead of the fader, in decibels: 0, 10 or 20. Microphones only.
    boost: f64,
    /// Listening to this microphone to set its level.
    leveling: bool,
    /// What the last automatic level did, until the level is changed by hand.
    level_note: Option<String>,
    muted: bool,
    /// Removes background noise and evens out the level. Microphones only.
    clean: bool,
    /// Takes the sound the speakers are playing back out of this microphone. Microphones
    /// only.
    cancel: bool,
    /// Plays in the headphones while monitoring. The recording always has it.
    heard: bool,
    cursor: bool,
}

/// Facts about the running take, refreshed twice a second.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Progress {
    pub frames: u64,
    pub seconds: f64,
    pub bytes: u64,
    /// Frames written twice because composing finished late.
    pub late: u64,
    pub waiting: usize,
    /// How many times the encoder was replaced mid-recording, the recording carrying on into a new part.
    pub rolled: u32,
    pub encoder: &'static str,
    pub seconds_left: Option<u64>,
    /// Why a take paused by itself.
    pub paused: Option<String>,
    /// What this is costing the computer, and where the time goes.
    pub usage: Usage,
    #[serde(skip)]
    folder: PathBuf,
    #[serde(skip)]
    reserved_bytes: u64,
    /// Seconds of the recording that the take being written does not hold, because earlier parts do.
    #[serde(skip)]
    offset: f64,
}

struct State {
    phase: Phase,
    /// Set with `Phase::Finalizing` when the take is to be deleted instead of saved.
    canceling: bool,
    sources: Vec<Source>,
    scene: Scene,
    output: Output,
    monitor: Option<Monitor>,
    /// The output that was chosen for it. `None` follows Windows.
    monitor_path: Option<String>,
    /// Samples the headphones play later than they could. Nothing else waits for them.
    monitor_delay: usize,
    /// Trims the headphones alone, so you can turn yourself down and record the same take.
    monitor_level: f64,
    /// Sounds kept on their own tracks for this take, and the loopback the reference comes
    /// from. Both are set when a take starts and dropped when it ends.
    spares: Vec<Spare>,
    reference: Option<Arc<AudioFeed>>,
    /// Which output `reference` is listening to, so a change of output can be noticed.
    reference_path: Option<String>,
    /// One tap of the reference for each microphone taking an echo off itself. Reading a
    /// ring empties it, so they cannot share one.
    echo_taps: HashMap<String, Arc<Mutex<Ring>>>,
    /// Set while this take is writing a track of what was played, which holds the loopback
    /// open for as long as the take lasts.
    reference_track: bool,
    /// Set by a test that has handed in a made-up loopback, so no real output is opened.
    #[cfg(test)]
    pretending: bool,
    /// Level of the whole mix, in decibels.
    master: f64,
    /// Keeps this app's window out of every screen capture.
    shield: bool,
    /// The source the crop tool is showing whole, instead of the layout.
    focus: Option<String>,
    marks: Vec<f64>,
    /// When the last moment was marked, by the shared clock, so a double press is caught
    /// however many frames happened to land between the two.
    marked: i64,
    starts: i64,
    ready: Option<(Take, Writer)>,
    progress: Progress,
    encoder_check: Option<Result<&'static str, String>>,
    /// Why a take is being ended early.
    ending: Option<String>,
    saved: Option<Saved>,
    problem: Option<String>,
    unfinished: Vec<Unfinished>,
    free: Option<u64>,
    looping: bool,
    /// The Record tab is closed. A stream keeps the devices until it ends.
    hidden: bool,
    next: u32,
    sequence: u64,
    /// Watches which window has the keyboard while windows chosen in Windows mode are here.
    following: Option<Following>,
}

const ECHO: &str = "System audio is recorded from that output, so monitoring there would echo. Choose another output, or mute system audio.";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SourceView {
    pub id: String,
    pub kind: Kind,
    label: String,
    device: String,
    pub device_id: String,
    pub status: Status,
    failure: Option<Failure>,
    /// A phone that says it is working hard.
    strained: bool,
    /// A phone's microphone that is muted on the phone itself.
    away: bool,
    /// Degrees the picture is turned clockwise by hand.
    turn: u32,
    mode: String,
    controls: Vec<Control>,
    look: Look,
    cutout: Cutout,
    cutout_status: Option<cutout::Status>,
    gain: f64,
    boost: f64,
    leveling: bool,
    level_note: Option<String>,
    muted: bool,
    clean: bool,
    cancel: bool,
    heard: bool,
    cursor: bool,
    /// A window chosen in Windows mode that is minimized, so it holds its last picture.
    minimized: bool,
    /// Pixels the source delivers, or zero before the first picture.
    width: usize,
    height: usize,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    sequence: u64,
    pub phase: Phase,
    /// The take being closed is thrown away, not saved.
    canceling: bool,
    pub sources: Vec<SourceView>,
    scene: Scene,
    pub output: Output,
    monitoring: bool,
    /// Headphone level in decibels. The recording is never touched by it.
    monitor_level: f64,
    master: f64,
    pub shield: bool,
    marks: Vec<f64>,
    countdown: u32,
    pub progress: Progress,
    encoder_check: Option<Result<&'static str, String>>,
    pub saved: Option<Saved>,
    pub problem: Option<String>,
    pub unfinished: Vec<Unfinished>,
    free: Option<u64>,
    /// The live stream and where it goes. Independent of the take.
    pub live: LiveView,
}

impl Snapshot {
    /// True when a whole display is part of the picture.
    pub fn shows_display(&self) -> bool {
        let displayed = |source: &SourceView| source.kind == Kind::Display && self.scene.tiles.iter().any(|tile| tile.source == source.id);
        self.sources.iter().any(displayed)
    }

    /// True when this app's window has to stay out of captures. Only a display can show it,
    /// and at other times the window behaves like any other.
    pub fn shielded(&self) -> bool {
        self.shield && self.sources.iter().any(|source| source.kind == Kind::Display)
    }
}

impl State {
    fn view(&mut self) -> Snapshot {
        self.sequence += 1;
        let sources = self.sources.iter().map(|source| {
            let video = match &source.input {
                Some(Input::Video(feed)) => Some(feed),
                _ => None,
            };
            let (width, height) = video.and_then(|feed| feed.frame(None)).map_or((0, 0), |frame| (frame.width, frame.height));
            SourceView {
                id: source.id.clone(),
                kind: source.origin.kind(),
                label: source.label.clone(),
                device: source.device.clone(),
                device_id: source.device_id.clone(),
                status: source.input.as_ref().map_or(Status::Released, Input::status),
                failure: source.input.as_ref().and_then(Input::failure),
                strained: matches!(&source.origin, Origin::Phone(link) if link.strained.load(Relaxed)),
                away: source.away(),
                turn: source.turn,
                mode: video.map(|feed| lock(&feed.mode).clone()).unwrap_or_default(),
                controls: video.map(|feed| lock(&feed.controls).clone()).unwrap_or_default(),
                look: source.look,
                cutout: source.cutout.clone(),
                cutout_status: source.stage.as_ref().map(|stage| stage.status()),
                gain: source.gain,
                boost: source.boost,
                leveling: source.leveling,
                level_note: source.level_note.clone(),
                muted: source.muted,
                clean: source.clean,
                cancel: source.cancel,
                heard: source.heard,
                cursor: source.cursor,
                minimized: Engine::chosen(source) && screen::minimized(&source.device_id),
                width,
                height,
            }
        });
        let left = (self.starts - now()).max(0);
        Snapshot {
            sequence: self.sequence,
            phase: self.phase,
            canceling: self.canceling,
            sources: sources.collect(),
            scene: self.scene.clone(),
            output: self.output.clone(),
            monitoring: self.monitor.is_some(),
            monitor_level: self.monitor_level,
            master: self.master,
            shield: self.shield,
            marks: self.marks.clone(),
            countdown: if self.phase == Phase::Countdown { (left + SECOND - 1).div_euclid(SECOND) as u32 } else { 0 },
            progress: self.progress.clone(),
            encoder_check: self.encoder_check.clone(),
            saved: self.saved.clone(),
            problem: self.problem.clone(),
            unfinished: self.unfinished.clone(),
            free: self.free,
            live: LiveView::default(),
        }
    }

    /// True when playing on `path` would be recorded again along with system audio.
    fn echoes(&self, path: Option<&str>) -> bool {
        self.sources.iter().filter(|source| source.origin.kind() == Kind::System && !source.muted).any(|source| {
            let recorded = match &source.input {
                Some(Input::Audio(feed)) => Some(lock(&feed.device).clone()).filter(|device| !device.is_empty()),
                _ => None,
            };
            // The default can move onto the recorded output at any time, so it never mixes with it.
            path.is_none() || recorded.or_else(default_speaker).as_deref() == path
        })
    }

    /// Decides which sounds get a track of their own for the take about to start, and
    /// opens the loopback the reference comes from. Each tap is the sound as it arrived:
    /// no fader, no clean voice, no limiter, so any of it can be redone afterwards.
    ///
    /// The reference follows the output that was being played to when the take began.
    /// Changing that output later leaves the reference on the first one, because the
    /// encoder's inputs cannot be changed once it is running.
    fn open_tracks(&mut self) {
        self.spares.clear();
        self.reference_track = false;
        if !self.output.separate_tracks {
            // Any loopback a canceller is using stays as it is.
            self.tune_reference();
            return;
        }
        for source in &self.sources {
            if let Some(Input::Audio(feed)) = &source.input {
                self.spares.push(Spare { id: source.device_id.as_str().into(), title: source.label.as_str().into(), ring: feed.tap() });
            }
        }
        // A track of what was played, so cancellation can be done again, or differently,
        // after the take. There is nothing to keep when nothing is going to the speakers.
        self.reference_track = self.monitor.is_some() || self.sources.iter().any(|source| source.cancel);
        self.tune_reference();
        if let Some(feed) = &self.reference {
            self.spares.push(Spare { id: "reference:loopback".into(), title: "Reference".into(), ring: feed.tap() });
        }
    }

    /// Lets go of the take's tracks. The taps die with them, and the feed forgets them.
    fn close_tracks(&mut self) {
        self.spares.clear();
        self.reference_track = false;
        self.tune_reference();
    }

    /// Opens, or lets go of, the loopback that both the echo canceller and the reference
    /// track listen to. It follows the output the headphones are on, or the default one,
    /// which is what the room is hearing either way.
    ///
    /// While a take is running the output it listens to is left alone: the encoder's
    /// inputs cannot be changed once it has started, so the reference track would be cut
    /// in half, and the canceller would have to learn the room again from nothing.
    fn tune_reference(&mut self) {
        let cancelling: Vec<String> =
            self.sources.iter().filter(|source| source.cancel && source.input.is_some()).map(|source| source.id.clone()).collect();
        if cancelling.is_empty() && !self.reference_track {
            self.reference = None;
            self.reference_path = None;
            self.echo_taps.clear();
            return;
        }
        let stale = self.reference.is_none() || (self.reference_path != self.monitor_path && !self.capturing());
        #[cfg(test)]
        let stale = stale && !self.pretending;
        if stale {
            self.reference = Some(super::audio::listen(self.monitor_path.clone(), true));
            self.reference_path = self.monitor_path.clone();
            self.echo_taps.clear();
        }
        let feed = self.reference.clone().expect("just opened");
        self.echo_taps.retain(|id, _| cancelling.contains(id));
        for id in cancelling {
            self.echo_taps.entry(id).or_insert_with(|| feed.tap());
        }
    }

    /// How much of the frame's own height a source has to supply, which is what a phone is
    /// then asked for. The crop tool shows one source whole, so that one is asked for
    /// everything; a source in no tile at all is a thumbnail and no more. Otherwise it is the
    /// largest tile the source fills, widened by the crop and the zoom drawn inside it, since
    /// showing a quarter of a picture at full size needs four times the picture.
    fn share(&self, id: &str) -> f64 {
        if self.focus.as_deref() == Some(id) {
            return 1.0;
        }
        self.scene
            .tiles
            .iter()
            .filter(|tile| tile.source == id)
            .map(|tile| {
                let (across, down) = (tile.rect.w / tile.crop.w, tile.rect.h / tile.crop.h);
                // Filling a tile covers it, so the larger side is the one that has to be
                // supplied. A tile set to show the whole picture letterboxes instead, and
                // then the smaller side is all that is ever drawn.
                let need = if tile.fit { across.min(down) } else { across.max(down) };
                need * tile.zoom
            })
            .fold(0.0, f64::max)
    }

    /// Where a phone sits in the layout, which decides what it is asked to send.
    fn need(&self, source: &Source) -> super::phone::Need {
        let phones = self.sources.iter().filter(|other| matches!(other.origin, Origin::Phone(_)) && self.scene.tiles.iter().any(|tile| tile.source == other.id)).count();
        let (w, h) = if self.output.portrait { (9.0, 16.0) } else { (16.0, 9.0) };
        let shape = self.scene.tiles.iter().find(|tile| tile.source == source.id && source.turn == 0).map(|tile| tile.rect.w * w / (tile.rect.h * h));
        super::phone::Need { share: self.share(&source.id), shape, phones }
    }

    /// Gives a phone that was just unmuted its own place in the mixer. It stays there when it
    /// is muted again, with its level, and leaves with the phone.
    fn tend_phone_sounds(&mut self) {
        if matches!(self.phase, Phase::Preparing | Phase::Finalizing) {
            return;
        }
        let known = |link: &Arc<super::phone::Link>| self.sources.iter().any(|source| matches!(&source.origin, Origin::PhoneSound(other) if Arc::ptr_eq(other, link)));
        let new: Vec<_> = self.sources.iter().filter_map(|source| match &source.origin {
            Origin::Phone(link) if link.unmuted.load(Relaxed) && !known(link) => Some((link.clone(), source.label.clone())),
            _ => None,
        }).collect();
        for (link, label) in new {
            if self.sources.iter().filter(|source| !source.origin.kind().is_video()).count() >= MAX_AUDIO {
                link.hush("The recording already has four sounds. Remove one on the computer first.");
                continue;
            }
            let origin = Origin::PhoneSound(link.clone());
            let input = origin.open(&self.output, true, self.shield);
            let id = format!("s{}", self.next);
            self.next += 1;
            self.sources.push(Source::new(id, origin, input, "Phone microphone".into(), sound_id(&link), &format!("{} mic", short(&label, 36))));
        }
    }

    /// Tells the headphones about levels and devices that changed.
    fn tune(&self) {
        for source in &self.sources {
            if let Origin::Phone(link) = &source.origin {
                link.configure(&self.output, self.need(source), self.phase == Phase::Recording);
                link.recording.store(self.phase == Phase::Recording, Relaxed);
            }
        }
        let Some(monitor) = &self.monitor else { return };
        let channels = self.sources.iter().filter(|source| source.heard).filter_map(|source| match &source.input {
            Some(Input::Audio(feed)) => Some(Channel {
                id: source.id.clone(),
                feed: feed.clone(),
                gain: if source.muted { 0.0 } else { gain(source.gain + source.boost + self.master + self.monitor_level) },
                // Heard as it is: cleaning a voice takes 20 ms, and the recording still gets it.
                delay: self.monitor_delay,
            }),
            _ => None,
        });
        monitor.set(channels.collect());
    }

    fn source(&mut self, id: &str) -> Result<&mut Source, String> {
        self.sources.iter_mut().find(|source| source.id == id).ok_or_else(|| "That source is no longer available.".into())
    }

    fn capturing(&self) -> bool {
        matches!(self.phase, Phase::Recording | Phase::Paused)
    }

    /// Nothing about the file may change from the countdown until it is saved.
    fn unlocked(&self) -> Result<(), String> {
        (self.phase == Phase::Setup).then_some(()).ok_or_else(|| "Finish this recording first.".into())
    }

    /// Only a running take pauses. One that was just stopped or canceled stays that way.
    fn pause(&mut self, reason: Option<String>) {
        if self.phase != Phase::Recording {
            return;
        }
        self.phase = Phase::Paused;
        self.progress.paused = reason;
    }

    fn end(&mut self, reason: Option<String>) {
        self.phase = Phase::Finalizing;
        self.ending = self.ending.take().or(reason);
        // The writer keeps queueing until it is finished, so the taps stay until then.
    }
}

/// How a phone's microphone is named, apart from the phone itself.
fn sound_id(link: &super::phone::Link) -> String {
    format!("phone-mic:{}", link.room())
}

pub(crate) enum Event {
    State(Box<Snapshot>),
    Levels(Meters),
    /// A window chosen in Windows mode, or one that was not, has settled in front.
    Focus(Focused),
}

/// What the mixer shows about each sound, several times a second.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Meters {
    /// Peak of each audio source since the last report, in decibels.
    pub peaks: HashMap<String, f64>,
    /// How much of the echo is coming back off each microphone that asked for it, in
    /// decibels. A readout only: nothing depends on it.
    pub echo: HashMap<String, f64>,
}

/// One sound as the frame loop takes it: where it comes from, how loud it should end up,
/// and what is done to it on the way there.
#[derive(Clone)]
struct Taken {
    id: String,
    feed: Arc<AudioFeed>,
    target: f32,
    leveling: bool,
    clean: bool,
    /// What the speakers were given, for taking its echo back off this microphone.
    reference: Option<Arc<Mutex<Ring>>>,
}

pub(crate) struct Engine {
    state: Mutex<State>,
    pub preview: Preview,
    /// Streaming has its own lock: it never waits on the session, and the session never on it.
    pub live: Live,
    /// Where background removal keeps its files. Set once the app knows its folders.
    hub: std::sync::OnceLock<Arc<cutout::Hub>>,
    notify: Box<dyn Fn(Event) + Send + Sync>,
    /// Remembers which folders hold takes, so recovery finds them after a crash.
    index: PathBuf,
    /// Held while marks are changed and written, so the file always has the newest ones.
    marking: Mutex<()>,
    /// Makes the next push fail as if the encoder had died.
    #[cfg(test)]
    crash: std::sync::atomic::AtomicBool,
    /// Makes the next push fail as if the encoder were full but still alive.
    #[cfg(test)]
    slow: std::sync::atomic::AtomicBool,
}

/// One extra track of a take: a sound kept beside the mix, read from its own tap so the
/// recorded mix is not touched. The slots are fixed when the take starts, because FFmpeg's
/// inputs are, and every one is written every frame, silence included.
#[derive(Clone)]
struct Spare {
    id: Arc<str>,
    title: Arc<str>,
    ring: Arc<Mutex<Ring>>,
}

impl Spare {
    /// Moves a track to the feed that replaced its sound, so it goes on after a reconnect.
    fn follow(spares: &mut [Spare], before: &str, after: &str, feed: &AudioFeed) {
        if let Some(spare) = spares.iter_mut().find(|spare| *spare.id == *before) {
            (spare.id, spare.ring) = (after.into(), feed.tap());
        }
    }
}

/// What one frame is made from, copied out so the state is never held while drawing.
struct Plan {
    delay: i64,
    phone_visible: bool,
    phase: Phase,
    profile: Option<Profile>,
    layers: Vec<(Tile, Arc<VideoFeed>, Look, Option<Arc<cutout::Stage>>)>,
    sounds: Vec<Taken>,
    spares: Vec<Spare>,
    master: f32,
    focus: Option<(Arc<VideoFeed>, Look)>,
    /// The live stream's encoder, while live.
    stream: Option<Arc<Stream>>,
}

impl Engine {
    pub fn new(folder: PathBuf, index: PathBuf, notify: Box<dyn Fn(Event) + Send + Sync>) -> Arc<Self> {
        let output = Output {
            resolution: 1080,
            portrait: false,
            fps: 30,
            quality: "high".into(),
            container: Container::Mp4,
            folder,
            name: "Recording".into(),
            separate_tracks: false,
        };
        let state = State {
            phase: Phase::Setup,
            sources: Vec::new(),
            scene: Scene::default(),
            free: free_space(&output.folder),
            output,
            monitor: None,
            monitor_path: None,
            monitor_level: 0.0,
            monitor_delay: 0,
            spares: Vec::new(),
            reference: None,
            reference_path: None,
            echo_taps: HashMap::new(),
            reference_track: false,
            #[cfg(test)]
            pretending: false,
            master: 0.0,
            shield: true,
            focus: None,
            marks: Vec::new(),
            marked: 0,
            starts: 0,
            ready: None,
            progress: Progress::default(),
            encoder_check: None,
            ending: None,
            canceling: false,
            saved: None,
            problem: None,
            unfinished: Vec::new(),
            looping: false,
            hidden: false,
            next: 1,
            sequence: 0,
            following: None,
        };
        #[cfg(not(test))]
        let vault: Box<dyn super::live::Vault> = Box::new(super::live::KeyringVault);
        #[cfg(test)]
        let vault: Box<dyn super::live::Vault> = Box::new(super::live::MemoryVault::default());
        let live = Live::new(index.with_file_name("live.json"), vault);
        Arc::new(Self { state: Mutex::new(state), preview: Preview::default(), live, hub: Default::default(), notify, index, marking: Mutex::new(()), #[cfg(test)] crash: Default::default(), #[cfg(test)] slow: Default::default() })
    }

    /// Applies one change and reports the result to the window. Nothing is reported on failure.
    fn change(&self, change: impl FnOnce(&mut State) -> Result<(), String>) -> Result<Snapshot, String> {
        let view = {
            let mut state = lock(&self.state);
            change(&mut state)?;
            state.tend_phone_sounds();
            state.tune_reference();
            state.tune();
            state.view()
        };
        let mut view = view;
        view.live = self.live.view();
        (self.notify)(Event::State(Box::new(view.clone())));
        Ok(view)
    }

    pub fn snapshot(&self) -> Snapshot {
        let mut view = lock(&self.state).view();
        view.live = self.live.view();
        view
    }

    /// True while closing the app would lose or interrupt a take or a live stream.
    pub fn busy(&self) -> bool {
        lock(&self.state).phase != Phase::Setup || self.live.busy()
    }

    /// True while a take is counting down, running or being finished.
    pub fn taking(&self) -> bool {
        lock(&self.state).phase != Phase::Setup
    }

    /// Starts streaming to every destination that is on. A take is neither needed nor touched.
    pub fn go_live(self: &Arc<Self>) -> Result<Snapshot, String> {
        let (portrait, open) = {
            let state = lock(&self.state);
            (state.output.portrait, state.sources.iter().any(|source| source.input.is_some()))
        };
        if !open {
            return Err("Add a camera, screen or microphone before going live.".into());
        }
        self.live.start(portrait)?;
        self.wake();
        self.change(|_| Ok(()))
    }

    /// Ends the stream everywhere. The take, if there is one, goes on.
    pub fn end_live(&self) -> Result<Snapshot, String> {
        self.live.end();
        self.change(|_| Ok(()))
    }

    /// Changes the destinations or the stream's settings and reports the result.
    pub fn with_live(&self, change: impl FnOnce(&Live) -> Result<(), String>) -> Result<Snapshot, String> {
        change(&self.live)?;
        self.change(|_| Ok(()))
    }

    pub(super) fn add(self: &Arc<Self>, origin: Origin, device: String, device_id: String, label: String) -> Result<Snapshot, String> {
        let view = self.change(|state| {
            if matches!(state.phase, Phase::Preparing | Phase::Finalizing) {
                return Err("Wait until this recording is saved.".into());
            }
            let video = origin.kind().is_video();
            let (limit, what) = if video { (MAX_VIDEO, "pictures") } else { (MAX_AUDIO, "sounds") };
            if state.sources.iter().filter(|source| source.origin.kind().is_video() == video).count() >= limit {
                return Err(format!("You can use up to {limit} {what} at once."));
            }
            if !device_id.is_empty() && state.sources.iter().any(|source| source.device_id == device_id) {
                return Err("That device is already in use here.".into());
            }
            let id = format!("s{}", state.next);
            state.next += 1;
            let input = origin.open(&state.output, true, state.shield);
            state.sources.push(Source::new(id, origin, input, device, device_id, &label));
            if state.echoes(state.monitor_path.as_deref()) {
                state.monitor = None;
            }
            state.problem = None;
            Ok(())
        })?;
        self.wake();
        self.tend_following();
        Ok(view)
    }

    /// How many more pictures fit before the limit.
    pub(super) fn picture_room(&self) -> usize {
        let state = lock(&self.state);
        MAX_VIDEO.saturating_sub(state.sources.iter().filter(|source| source.origin.kind().is_video()).count())
    }

    /// Windows chosen in Windows mode carry the system's key for them; a window shared
    /// through the system picker does not, and is never followed.
    fn chosen(source: &Source) -> bool {
        source.origin.kind() == Kind::Window && !source.device_id.is_empty()
    }

    /// Starts watching the keyboard when the first chosen window arrives, and stops when the
    /// last one goes.
    fn tend_following(self: &Arc<Self>) {
        // Adding and removing run on worker threads; one decision at a time, so a window
        // removed while another is added never leaves a watch running for nothing.
        static TENDING: Mutex<()> = Mutex::new(());
        let _tending = lock(&TENDING);
        let wanted = lock(&self.state).sources.iter().any(Self::chosen);
        if wanted == lock(&self.state).following.is_some() {
            return;
        }
        if !wanted {
            let stopped = lock(&self.state).following.take();
            drop(stopped);
            return;
        }
        let (sender, changes) = std::sync::mpsc::channel::<(String, bool, i64)>();
        let started = screen::follow(Box::new(move |key, ours| {
            let _ = sender.send((key, ours, now()));
        }));
        let following = match started {
            Ok(following) => following,
            Err(problem) => {
                let _ = self.change(|state| {
                    state.problem = Some(problem);
                    Ok(())
                });
                return;
            }
        };
        let engine = Arc::downgrade(self);
        let worker = std::thread::Builder::new().name("recording-follow".into()).spawn(move || {
            let mut settle = Settle::default();
            loop {
                let change = match settle.wait(now()) {
                    Some(wait) => changes.recv_timeout(wait).map_err(|error| error == std::sync::mpsc::RecvTimeoutError::Disconnected),
                    None => changes.recv().map_err(|_| true),
                };
                match change {
                    Ok((key, ours, at)) => settle.push(key, ours, at),
                    Err(true) => return,
                    Err(false) => {}
                }
                let Some(key) = settle.due(now()) else { continue };
                let Some(engine) = engine.upgrade() else { return };
                let source = lock(&engine.state).sources.iter().find(|source| Self::chosen(source) && source.device_id == key).map(|source| source.id.clone());
                (engine.notify)(Event::Focus(Focused { source }));
            }
        });
        if worker.is_ok() {
            lock(&self.state).following = Some(following);
        }
    }

    pub(super) fn phone(&self, room: &str) -> Result<Arc<super::phone::Link>, String> {
        lock(&self.state).sources.iter().find_map(|source| match &source.origin {
            Origin::Phone(link) if link.room() == room => Some(link.clone()),
            _ => None,
        }).ok_or_else(|| "This pairing is no longer active.".into())
    }

    pub(super) fn replace_phone(self: &Arc<Self>, id: &str, next: Arc<super::phone::Link>) -> Result<Snapshot, String> {
        let view = self.change(|state| {
            let source = state.source(id)?;
            let Origin::Phone(old) = &source.origin else { return Err("Select a phone camera.".into()) };
            old.feed.line.stop();
            source.device_id = next.room().into();
            source.again = true;
            source.input = Some(Input::Video(next.feed.clone()));
            let gone = std::mem::replace(&mut source.origin, Origin::Phone(next.clone()));
            source.apply_turn();
            // Its microphone keeps its place and its level, and stays muted until the phone unmutes it.
            for sound in &mut state.sources {
                if matches!((&sound.origin, &gone), (Origin::PhoneSound(a), Origin::Phone(b)) if Arc::ptr_eq(a, b)) {
                    Spare::follow(&mut state.spares, &sound.device_id, sound_id(&next).as_ref(), &next.sound);
                    sound.device_id = sound_id(&next);
                    sound.input = Some(Input::Audio(next.sound.clone()));
                    sound.origin = Origin::PhoneSound(next.clone());
                }
            }
            Ok(())
        })?;
        self.wake();
        Ok(view)
    }

    pub(super) fn cancel_pairing(&self, room: &str) -> Result<Snapshot, String> {
        self.change(|state| {
            if let Some(index) = state.sources.iter().position(|s| matches!(&s.origin, Origin::Phone(link) if link.room() == room && link.feed.line.status(true) != Status::Live)) {
                if let (true, Origin::Phone(link)) = (state.sources[index].again, &state.sources[index].origin) {
                    // Only the new code is given up. The phone keeps its place until it is
                    // paired again or removed.
                    link.feed.line.stop();
                    link.feed.line.fail(Failure { reason: super::feed::Reason::Lost, message: "This phone is not connected.".into() });
                    return Ok(());
                }
                let gone = state.sources.remove(index);
                state.sources.retain(|sound| !matches!((&sound.origin, &gone.origin), (Origin::PhoneSound(a), Origin::Phone(b)) if Arc::ptr_eq(a, b)));
                if let Some(input) = gone.input { input.stop(); }
                state.scene.tiles.retain(|tile| tile.source != gone.id);
            }
            Ok(())
        })
    }

    pub fn remove(self: &Arc<Self>, id: &str) -> Result<Snapshot, String> {
        let mut gone = Vec::new();
        let view = self.change(|state| {
            let origin = state.source(id)?.origin.clone();
            if let Origin::PhoneSound(link) = &origin {
                link.hush("The computer turned your microphone off.");
            }
            state.scene.tiles.retain(|tile| tile.source != id);
            // A phone takes its microphone with it.
            state.sources.retain_mut(|source| {
                let leaves = source.id == id || matches!((&source.origin, &origin), (Origin::PhoneSound(a), Origin::Phone(b)) if Arc::ptr_eq(a, b));
                if leaves {
                    gone.extend(source.input.take());
                }
                !leaves
            });
            Ok(())
        });
        for input in gone {
            input.stop();
        }
        self.tend_following();
        view
    }

    /// Opens a source again, optionally on another device. Its place and settings stay.
    pub(super) fn reopen(self: &Arc<Self>, id: &str, device: Option<(Origin, String, String)>) -> Result<Snapshot, String> {
        let old = {
            let mut state = lock(&self.state);
            if let Some((_, _, wanted)) = &device {
                if state.sources.iter().any(|source| source.id != id && source.device_id == *wanted) {
                    return Err("That device is already in use here.".into());
                }
            }
            if state.source(id)?.origin.phone().is_some() { return Err("Pair this phone with a new QR code.".into()); }
            state.source(id)?.input.take()
        };
        if let Some(input) = old {
            input.stop();
            input.wait();
        }
        let view = self.change(|state| {
            let output = state.output.clone();
            let shield = state.shield;
            let source = state.source(id)?;
            let before = source.device_id.clone();
            if let Some((origin, name, device_id)) = device {
                (source.origin, source.device, source.device_id) = (origin, name, device_id);
            }
            source.open(&output, shield);
            if let Some(Input::Audio(feed)) = &source.input {
                let (device_id, feed) = (source.device_id.clone(), feed.clone());
                Spare::follow(&mut state.spares, &before, &device_id, &feed);
            }
            Ok(())
        })?;
        self.wake();
        Ok(view)
    }

    /// Releases every device when the tab is left, and opens them again on return. A take or a
    /// stream keeps them.
    pub fn show(self: &Arc<Self>, visible: bool) -> Result<Snapshot, String> {
        let streaming = self.live.busy();
        let view = self.change(|state| {
            state.hidden = !visible;
            if state.phase != Phase::Setup || (streaming && !visible) {
                return Ok(());
            }
            let output = state.output.clone();
            for source in &mut state.sources {
                if source.origin.phone().is_some() { continue; }
                if !visible {
                    if let Some(input) = source.input.take() {
                        input.stop();
                    }
                } else if source.input.is_none() {
                    source.open(&output, state.shield);
                }
            }
            if !visible {
                state.monitor = None;
            }
            Ok(())
        })?;
        self.wake();
        Ok(view)
    }

    pub fn rename(&self, id: &str, label: &str) -> Result<Snapshot, String> {
        self.change(|state| {
            let label = short(label.trim(), 40);
            if !label.is_empty() {
                state.source(id)?.label = label;
            }
            Ok(())
        })
    }

    pub fn set_scene(&self, scene: Scene) -> Result<Snapshot, String> {
        self.change(|state| {
            if scene.revision <= state.scene.revision {
                return Err("A newer layout is already showing.".into());
            }
            scene.validate(|id| state.sources.iter().any(|source| source.id == id && source.origin.kind().is_video()))?;
            state.scene = scene;
            Ok(())
        })
    }

    pub fn attach_cutout(&self, hub: Arc<cutout::Hub>) {
        let _ = self.hub.set(hub);
    }

    pub fn set_cutout(&self, id: &str, cutout: Cutout) -> Result<Snapshot, String> {
        cutout.validate()?;
        if cutout.on() && self.hub.get().is_none() {
            return Err("Background removal is not available here.".into());
        }
        self.change(|state| {
            let source = state.source(id)?;
            if !matches!(source.origin.kind(), Kind::Camera | Kind::Phone) {
                return Err("Background removal works on cameras.".into());
            }
            match (&source.stage, cutout.on()) {
                (Some(stage), true) => stage.update(cutout.clone()),
                (_, false) => source.stage = None,
                _ => {}
            }
            source.cutout = cutout;
            Ok(())
        })
    }

    /// Turns a picture by hand. Everything that shows it, and the file, follows at once.
    pub fn set_turn(&self, id: &str, turn: u32) -> Result<Snapshot, String> {
        if ![0, 90, 180, 270].contains(&turn) {
            return Err("A picture turns by a quarter at a time.".into());
        }
        self.change(|state| {
            let source = state.source(id)?;
            if !source.origin.kind().is_video() {
                return Err("This source has no picture.".into());
            }
            source.turn = turn;
            source.apply_turn();
            Ok(())
        })
    }

    pub fn set_look(&self, id: &str, look: Look) -> Result<Snapshot, String> {
        look.validate()?;
        self.change(|state| {
            state.source(id)?.look = look;
            Ok(())
        })
    }

    pub fn set_mix(&self, id: &str, gain: f64, muted: bool) -> Result<Snapshot, String> {
        if !(-60.0..=FADER_MAX).contains(&gain) {
            return Err("That level is out of range.".into());
        }
        self.change(|state| {
            let source = state.source(id)?;
            if source.gain != gain {
                (source.leveling, source.level_note) = (false, None);
            }
            (source.gain, source.muted) = (gain, muted);
            if state.echoes(state.monitor_path.as_deref()) {
                state.monitor = None;
            }
            Ok(())
        })
    }

    /// Level of the whole mix. It is applied before the limiter, so raising it never distorts.
    pub fn set_master(&self, gain: f64) -> Result<Snapshot, String> {
        if !(-60.0..=12.0).contains(&gain) {
            return Err("That level is out of range.".into());
        }
        self.change(|state| {
            state.master = gain;
            Ok(())
        })
    }

    /// Level of the headphones alone. The file keeps the levels the faders show.
    pub fn set_monitor_level(&self, gain: f64) -> Result<Snapshot, String> {
        if !(-40.0..=12.0).contains(&gain) {
            return Err("That level is out of range.".into());
        }
        self.change(|state| {
            state.monitor_level = gain;
            state.tune();
            Ok(())
        })
    }

    /// How much later the headphones play, in milliseconds. The picture and the file never wait.
    pub fn set_monitor_delay(&self, milliseconds: f64) -> Result<Snapshot, String> {
        if !milliseconds.is_finite() || milliseconds < 0.0 {
            return Err("That delay is out of range.".into());
        }
        self.change(|state| {
            state.monitor_delay = (milliseconds * f64::from(RATE) / 1000.0) as usize;
            state.tune();
            Ok(())
        })
    }

    /// Adds a fixed amount ahead of the fader, for a microphone that is simply too quiet.
    pub fn set_boost(&self, id: &str, boost: f64) -> Result<Snapshot, String> {
        if ![0.0, 10.0, 20.0].contains(&boost) {
            return Err("That boost is not one of the choices.".into());
        }
        self.change(|state| {
            let source = state.source(id)?;
            if source.origin.kind() != Kind::Microphone {
                return Err("Only a microphone can be boosted.".into());
            }
            (source.boost, source.leveling, source.level_note) = (boost, false, None);
            state.tune();
            Ok(())
        })
    }

    /// Starts, or cancels, listening to a microphone for a few seconds to set its level.
    pub fn set_leveling(&self, id: &str, on: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            let source = state.source(id)?;
            if source.origin.kind() != Kind::Microphone {
                return Err("Only a microphone can be levelled.".into());
            }
            if on && source.input.is_none() {
                return Err("Turn this microphone on first.".into());
            }
            (source.leveling, source.level_note) = (on, None);
            Ok(())
        })
    }

    /// Applies what listening concluded. A microphone that was changed meanwhile, or removed,
    /// is left alone.
    fn leveled(&self, id: &str, verdict: Verdict) {
        let _ = self.change(|state| {
            let source = state.source(id)?;
            if !source.leveling {
                return Ok(());
            }
            source.leveling = false;
            match verdict {
                Verdict::Level(total) => {
                    // The fader goes to +24 dB. Past that, a boost carries the rest.
                    let boost = if total > FADER_MAX + 10.0 { 20.0 } else if total > FADER_MAX { 10.0 } else { 0.0 };
                    (source.boost, source.gain) = (boost, total - boost);
                    source.level_note = Some(format!("Set to {}{:.0} dB{}.", if total > 0.5 { "+" } else { "" }, total, if boost > 0.0 { format!(", with a +{boost:.0} boost") } else { String::new() }));
                }
                Verdict::Quiet => source.level_note = Some("No one was heard talking. Speak for a few seconds and try again.".into()),
            }
            state.tune();
            Ok(())
        });
    }

    pub fn set_clean(&self, id: &str, on: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            let source = state.source(id)?;
            if source.origin.kind() != Kind::Microphone {
                return Err("Only a microphone can be cleaned up.".into());
            }
            source.clean = on;
            Ok(())
        })
    }

    /// Takes the sound the speakers are playing back out of this microphone, so a guest
    /// coming out of the room is not recorded twice.
    pub fn set_cancel(&self, id: &str, on: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            let source = state.source(id)?;
            if source.origin.kind() != Kind::Microphone {
                return Err("Only a microphone can have an echo taken off it.".into());
            }
            source.cancel = on;
            Ok(())
        })
    }

    /// Hands the cancellers a made-up loopback, so a test can decide what the room is
    /// hearing without opening a real output. Turn cancellation on first: a reference
    /// nothing is asking for is let go of again.
    #[cfg(test)]
    pub(super) fn pretend_played(&self, feed: Arc<AudioFeed>) {
        let mut state = lock(&self.state);
        state.reference = Some(feed);
        state.reference_path = state.monitor_path.clone();
        state.pretending = true;
        state.tune_reference();
    }

    /// How many microphones are listening to what was played. Nothing depends on it.
    #[cfg(test)]
    pub(super) fn echo_taps(&self) -> usize {
        lock(&self.state).echo_taps.len()
    }

    pub fn set_shield(&self, on: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            state.shield = on;
            for source in &state.sources {
                if let Some(Input::Video(feed)) = &source.input {
                    feed.shield.store(on, Relaxed);
                }
            }
            Ok(())
        })
    }

    /// Shows one whole source in the preview, or the layout again. The file never changes.
    pub fn focus(&self, id: Option<String>) -> Result<Snapshot, String> {
        self.change(|state| {
            if let Some(id) = &id {
                state.source(id)?;
            }
            state.focus = id;
            Ok(())
        })
    }

    /// Finds the correction that makes what a camera sees right now neutral.
    pub fn balance(&self, id: &str) -> Result<Snapshot, String> {
        let (frame, look) = {
            let mut state = lock(&self.state);
            let source = state.source(id)?;
            let Some(Input::Video(feed)) = &source.input else { return Err("This source has no picture.".into()) };
            (feed.frame(None).ok_or("Wait for a picture first.")?, source.look)
        };
        let look = neutralize(&frame.view(), look).ok_or("This picture is too dark or too bright to correct automatically.")?;
        self.set_look(id, look)
    }

    /// Remembers this moment of the take, or forgets the last one.
    pub fn mark(&self, undo: bool) -> Result<Snapshot, String> {
        let _order = lock(&self.marking);
        let mut changed = None;
        let view = self.change(|state| {
            if !state.capturing() {
                return Err("Moments can be marked while recording.".into());
            }
            let at = state.progress.seconds;
            let offset = state.progress.offset;
            if undo {
                state.marks.pop();
                // Undoing frees the next press, which may well be putting it back.
                state.marked = 0;
            } else if now() - state.marked < SECOND || state.marks.last().is_some_and(|last| *last == at) {
                // A second press right away, or at the very same moment, is the same moment.
                return Ok(());
            } else if state.marks.len() >= MAX_MARKS {
                return Err(format!("A recording can hold up to {MAX_MARKS} moments."));
            } else {
                state.marks.push(at);
                state.marked = now();
            }
            changed = Some((state.progress.folder.clone(), state.marks.iter().filter(|at| **at >= offset).map(|at| at - offset).collect::<Vec<_>>()));
            Ok(())
        })?;
        if let Some((folder, marks)) = changed {
            keep_marks(&folder, &marks).map_err(|_| "That moment could not be saved.")?;
        }
        Ok(view)
    }

    pub fn set_control(&self, id: &str, control: String, value: Option<i32>) -> Result<Snapshot, String> {
        self.change(|state| match &state.source(id)?.input {
            Some(Input::Video(feed)) if lock(&feed.controls).iter().any(|known| known.id == control) => {
                lock(&feed.requests).push((control, value));
                Ok(())
            }
            _ => Err("This camera does not offer that setting.".into()),
        })
    }

    pub fn set_cursor(&self, id: &str, shown: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            let source = state.source(id)?;
            source.cursor = shown;
            if let Some(Input::Video(feed)) = &source.input {
                feed.cursor.store(shown, Relaxed);
            }
            Ok(())
        })
    }

    /// Lets people hear the mix on `path`, or on the default output.
    pub fn set_monitor(&self, on: bool, path: Option<String>) -> Result<Snapshot, String> {
        self.change(|state| {
            if on && state.echoes(path.as_deref()) {
                return Err(ECHO.into());
            }
            state.monitor = on.then(|| Monitor::start(path.clone()));
            state.monitor_path = path;
            Ok(())
        })
    }

    /// Leaves a sound out of the headphones without changing the recording.
    pub fn set_heard(&self, id: &str, on: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            state.source(id)?.heard = on;
            Ok(())
        })
    }

    /// Stops monitoring when its output is gone, or turned out to be the one being recorded.
    fn check_monitor(&self) {
        let reason = {
            let state = lock(&self.state);
            let Some(monitor) = &state.monitor else { return };
            let playing = monitor.playing();
            if let Some(failure) = monitor.failure() {
                format!("Monitoring stopped. {}", failure.message)
            } else if !playing.is_empty() && state.echoes(Some(&playing)) {
                format!("Monitoring stopped. {ECHO}")
            } else {
                return;
            }
        };
        let _ = self.change(|state| {
            state.monitor = None;
            state.problem = Some(reason);
            Ok(())
        });
    }

    pub fn set_output(self: &Arc<Self>, output: Output) -> Result<Snapshot, String> {
        let profile = output.profile()?;
        let mut reopen = Vec::new();
        let mut probe = false;
        let view = self.change(|state| {
            let name_only = Output { name: output.name.clone(), ..state.output.clone() } == output;
            if !name_only {
                state.unlocked()?;
            }
            probe = state.output.profile().ok() != Some(profile) || state.encoder_check.is_none();
            if probe { state.encoder_check = None; }
            for source in &state.sources {
                let changed = match source.origin {
                    Origin::Camera(_) => state.output.resolution != output.resolution || state.output.fps != output.fps,
                    Origin::Screen(_, _) => state.output.fps != output.fps,
                    _ => false,
                };
                if changed && source.input.is_some() { reopen.push(source.id.clone()); }
            }
            state.free = free_space(&output.folder);
            state.output = Output { name: short(&output.name, 80), ..output };
            Ok(())
        })?;
        // Finding a working encoder takes a moment, so do it before it is needed.
        if probe {
            let engine = Arc::downgrade(self);
            std::thread::spawn(move || {
                let result = choose(&profile).map(encoder_name);
                if let Some(engine) = engine.upgrade() {
                    let _ = engine.change(|state| {
                        if state.output.profile().ok() == Some(profile) { state.encoder_check = Some(result); }
                        Ok(())
                    });
                }
            });
        }
        let mut latest = view;
        for id in reopen { latest = self.reopen(&id, None)?; }
        Ok(latest)
    }

    /// Gets everything ready, then records after `countdown` seconds.
    #[cfg(test)]
    pub fn start(self: &Arc<Self>, countdown: u32, silent: bool) -> Result<Snapshot, String> {
        self.start_take(countdown, silent, None)
    }

    pub fn start_take(self: &Arc<Self>, countdown: u32, silent: bool, continue_from: Option<String>) -> Result<Snapshot, String> {
        let mut previous = None;
        let mut output = None;
        let mut tracks: Vec<Track> = Vec::new();
        self.change(|state| {
            state.unlocked()?;
            if countdown > 10 {
                return Err("Choose a shorter countdown.".into());
            }
            let live = |source: &Source| source.input.as_ref().is_some_and(|input| input.status() == Status::Live);
            let shown = |source: &&Source| state.scene.tiles.iter().any(|tile| tile.source == source.id);
            let mut pictures = state.sources.iter().filter(shown).peekable();
            if pictures.peek().is_none() {
                return Err("Add a camera or share a screen first.".into());
            }
            if let Some(source) = pictures.find(|source| !live(source)) {
                return Err(format!("{} is not ready. Reconnect or remove it first.", source.label));
            }
            let mut sounds = state.sources.iter().filter(|source| !source.origin.kind().is_video() && !source.muted && !source.away()).peekable();
            if sounds.peek().is_none() && !silent {
                return Err("This recording has no sound. Confirm to record without it.".into());
            }
            // A phone's microphone may join or drop out at any time, so a take never waits for one.
            if let Some(source) = sounds.find(|source| !live(source) && source.origin.phone().is_none()) {
                return Err(format!("{} is not ready. Reconnect, mute or remove it first.", source.label));
            }
            if let Some(path) = continue_from {
                let saved = state.saved.as_ref().filter(|saved| saved.path == PathBuf::from(&path))
                    .ok_or("That recording is no longer selected.")?;
                let profile = state.output.profile()?;
                if (saved.width, saved.height, saved.fps) != (profile.width, profile.height, profile.fps)
                    || saved.path.extension().and_then(|e| e.to_str()) != Some(state.output.container.extension()) {
                    return Err(format!("To continue, restore {} × {} at {} fps and the original file format.", saved.width, saved.height, saved.fps));
                }
                previous = Some(saved.clone());
            }
            // FFmpeg's inputs are fixed once it starts, so the tracks are decided here and
            // stay for the whole take. A source added later is still in the mix.
            state.open_tracks();
            tracks = state.spares.iter().map(|spare| Track { title: spare.title.to_string() }).collect();
            // Joining two recordings needs the same streams in both.
            if previous.as_ref().is_some_and(|saved| saved.tracks != tracks.len()
                || saved.track_sources.iter().zip(&state.spares).any(|((id, _), spare)| id != spare.id.as_ref())) {
                state.close_tracks();
                return Err("To continue, record the same sounds on their own tracks as the first part.".into());
            }
            state.phase = Phase::Preparing;
            (state.problem, state.ending) = (None, None);
            state.progress = Progress::default();
            state.marks.clear();
            state.marked = 0;
            output = Some(state.output.clone());
            Ok(())
        })?;
        let Some(output) = output else { return Ok(self.snapshot()) };
        match self.prepare(&output, previous, &tracks) {
            Ok((take, writer, encoder)) => {
                let mut unused = None;
                let view = self.change(|state| {
                    if state.phase != Phase::Preparing {
                        unused = Some((take, writer));
                        return Ok(());
                    }
                    state.progress.encoder = encoder;
                    state.progress.reserved_bytes = take.previous.as_ref().map_or(0, |saved| saved.bytes);
                    state.progress.folder = take.folder.clone();
                    state.ready = Some((take, writer));
                    state.starts = now() + i64::from(countdown) * SECOND;
                    state.phase = Phase::Countdown;
                    Ok(())
                });
                if let Some((take, writer)) = unused {
                    writer.abort();
                    take.discard();
                }
                self.wake();
                view
            }
            Err(error) => {
                let _ = self.change(|state| {
                    state.phase = Phase::Setup;
                    Ok(())
                });
                Err(error)
            }
        }
    }

    fn prepare(&self, output: &Output, previous: Option<Saved>, tracks: &[Track]) -> Result<(Take, Writer, &'static str), String> {
        let profile = output.profile()?;
        prepare_folder(&output.folder)?;
        let free = free_space(&output.folder).unwrap_or(u64::MAX);
        if let Some(saved) = &previous {
            if !std::fs::symlink_metadata(&saved.path).is_ok_and(|f| f.is_file() && f.len() == saved.bytes) {
                return Err("The original file was moved or changed. Start a new recording instead.".into());
            }
        }
        let reserve = previous.as_ref().map_or(0, |saved| saved.bytes);
        if seconds_left(free.saturating_sub(reserve), 0, &profile) < 60 {
            return Err("There is less than a minute of free space in that folder. Choose another one.".into());
        }
        self.remember(&output.folder);
        let encoder = choose(&profile)?;
        let mut take = Take::create(&output.folder, &output.name, output.container, profile, encoder_name(encoder))?;
        take.previous = previous;
        take.tracks = tracks.len();
        match Writer::start(&take.folder, &profile, encoder, tracks) {
            Ok(writer) => Ok((take, writer, encoder_name(encoder))),
            Err(error) => {
                take.discard();
                Err(error)
            }
        }
    }

    /// Stops a countdown before anything was recorded.
    pub fn cancel(&self) -> Result<Snapshot, String> {
        let mut ready = None;
        let view = self.change(|state| {
            if matches!(state.phase, Phase::Preparing | Phase::Countdown) {
                state.phase = Phase::Setup;
                ready = state.ready.take();
            }
            Ok(())
        });
        if let Some((take, writer)) = ready {
            writer.abort();
            take.discard();
        }
        view
    }

    pub fn pause(&self, paused: bool) -> Result<Snapshot, String> {
        self.change(|state| {
            match (state.phase, paused) {
                (Phase::Recording, true) => state.pause(None),
                (Phase::Paused, false) => {
                    state.phase = Phase::Recording;
                    state.progress.paused = None;
                }
                _ => {}
            }
            Ok(())
        })
    }

    /// Safe to call more than once. A countdown is canceled instead.
    pub fn stop(&self) -> Result<Snapshot, String> {
        if !lock(&self.state).capturing() {
            return self.cancel();
        }
        self.change(|state| {
            if state.capturing() {
                state.end(None);
            }
            Ok(())
        })
    }

    /// Throws the running take away: nothing is encoded, joined or saved. A recording that was
    /// being continued stays as it was. Does nothing to a take that is already being saved.
    pub fn cancel_take(&self) -> Result<Snapshot, String> {
        if !lock(&self.state).capturing() {
            return self.cancel();
        }
        self.change(|state| {
            if state.capturing() {
                state.canceling = true;
                state.end(None);
            }
            Ok(())
        })
    }

    pub fn dismiss(&self) -> Result<Snapshot, String> {
        self.change(|state| {
            (state.saved, state.problem) = (None, None);
            Ok(())
        })
    }

    fn remember(&self, folder: &Path) {
        let mut folders = self.folders();
        if !folders.iter().any(|known| known == folder) {
            folders.push(folder.into());
            let recent = &folders[folders.len().saturating_sub(20)..];
            if let Some(parent) = self.index.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = serde_json::to_vec(recent).map(|text| super::writer::replace(&self.index, &text));
        }
    }

    fn folders(&self) -> Vec<PathBuf> {
        std::fs::read(&self.index).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default()
    }

    /// Looks for takes that were interrupted.
    pub fn refresh_unfinished(&self) -> Result<Snapshot, String> {
        let found = unfinished(&self.folders());
        self.change(|state| {
            state.unfinished = found;
            Ok(())
        })
    }

    fn unfinished_take(&self, id: &str) -> Result<Take, String> {
        let folder = lock(&self.state).unfinished.iter().find(|take| take.id == id).map(|take| take.folder.clone());
        Take::open(&folder.ok_or("That recording is no longer there.")?)
    }

    pub fn recover(&self, id: &str) -> Result<Snapshot, String> {
        let saved = self.unfinished_take(id)?.publish(None)?;
        let _ = self.change(|state| {
            state.saved = Some(saved);
            Ok(())
        });
        self.refresh_unfinished()
    }

    pub fn discard(&self, id: &str) -> Result<Snapshot, String> {
        self.unfinished_take(id)?.discard();
        self.refresh_unfinished()
    }

    /// Makes sure the frame loop runs while there is anything to show or record.
    fn wake(self: &Arc<Self>) {
        let mut state = lock(&self.state);
        if state.looping {
            return;
        }
        state.looping = true;
        drop(state);
        let engine = self.clone();
        let started = std::thread::Builder::new().name("recording-frames".into()).spawn(move || engine.run());
        if started.is_err() {
            lock(&self.state).looping = false;
            return;
        }
        let engine = self.clone();
        let _ = std::thread::Builder::new().name("recording-watch".into()).spawn(move || engine.watch());
    }

    /// Reports progress and disk space. Kept off the frame loop because disks can stall.
    fn watch(&self) {
        let mut round = 0u64;
        let mut watcher = Watcher::default();
        while lock(&self.state).looping {
            std::thread::sleep(Duration::from_millis(250));
            let (folder, output, capturing) = {
                let state = lock(&self.state);
                (state.progress.folder.clone(), state.output.clone(), state.capturing())
            };
            let bytes = if capturing { size_of_parts(&folder) } else { 0 };
            let free = free_space(&output.folder);
            let usage = watcher.sample(bytes);
            self.live.check();
            let _ = self.change(|state| {
                state.free = free;
                state.progress.usage = usage;
                if !state.capturing() {
                    return Ok(());
                }
                state.progress.bytes = bytes;
                if let (Some(free), Ok(profile)) = (free, state.output.profile()) {
                    let left = seconds_left(free.saturating_sub(state.progress.reserved_bytes), bytes, &profile);
                    state.progress.seconds_left = Some(left);
                    if left < 10 {
                        state.end(Some("Stopped because the disk was almost full.".into()));
                    }
                }
                Ok(())
            });
            if round % 8 == 0 {
                self.preview.thumbnails(&self.pictures());
            }
            round += 1;
        }
        let _ = self.change(|_| Ok(()));
    }

    fn pictures(&self) -> Vec<(String, Arc<VideoFeed>, Look)> {
        let video = |source: &Source| match &source.input {
            Some(Input::Video(feed)) => Some((source.id.clone(), feed.clone(), source.look)),
            _ => None,
        };
        lock(&self.state).sources.iter().filter_map(video).collect()
    }

    fn plan(&self) -> Option<Plan> {
        let stream = self.live.stream();
        let mut state = lock(&self.state);
        let open = state.sources.iter().any(|source| source.input.is_some());
        if !open && state.phase == Phase::Setup && stream.is_none() {
            state.looping = false;
            return None;
        }
        if let Some(hub) = self.hub.get() {
            for source in &mut state.sources {
                source.tend_stage(hub);
            }
        }
        // Every phone in the scene, because one frame holds all of them and the moment it is
        // written has to be late enough for the slowest.
        let phones: Vec<_> = state.sources.iter().filter_map(|source| match &source.origin {
            Origin::Phone(link) if state.scene.tiles.iter().any(|tile| tile.source == source.id) => Some(link),
            _ => None,
        }).collect();
        let delay = phones.iter().filter(|link| link.feed.line.status(true) == Status::Live)
            .map(|link| link.latency.load(Relaxed)).max()
            .map_or(DELAY, |latency| (latency + SECOND / 20).clamp(DELAY, super::phone::SLOWEST + SECOND / 20));
        let layers = state.scene.tiles.iter().filter_map(|tile| {
            let source = state.sources.iter().find(|source| source.id == tile.source)?;
            match &source.input {
                Some(Input::Video(feed)) => {
                    feed.hold(delay);
                    Some((tile.clone(), feed.clone(), source.look, source.stage.clone()))
                },
                _ => None,
            }
        });
        let sounds = state.sources.iter().filter_map(|source| match &source.input {
            Some(Input::Audio(feed)) => Some(Taken {
                id: source.id.clone(),
                feed: feed.clone(),
                target: if source.muted { 0.0 } else { gain(source.gain + source.boost) },
                leveling: source.leveling,
                clean: source.clean,
                reference: source.cancel.then(|| state.echo_taps.get(&source.id).cloned()).flatten(),
            }),
            _ => None,
        });
        let focus = state.focus.as_ref().and_then(|id| state.sources.iter().find(|source| source.id == *id));
        let focus = focus.and_then(|source| match &source.input {
            Some(Input::Video(feed)) => Some((feed.clone(), source.look)),
            _ => None,
        });
        Some(Plan {
            delay,
            phone_visible: !phones.is_empty(),
            phase: state.phase,
            profile: state.output.profile().ok(),
            layers: layers.collect(),
            sounds: sounds.collect(),
            spares: state.spares.clone(),
            master: gain(state.master),
            focus,
            stream,
        })
    }

    fn run(self: Arc<Self>) {
        machine::prioritize();
        // Made once for the whole take: the same threads paint every frame.
        let painters = Painters::new(std::thread::available_parallelism().map_or(2, |count| count.get() / 2).clamp(1, 6));
        let mut sound = Sound::default();
        let mut active: Option<(Take, Writer)> = None;
        // Parts of this recording already closed behind it, and how long the open one is.
        let (mut earlier, mut taken): (Vec<Earlier>, u64) = (Vec::new(), 0);
        // A new encoder being opened, with the frames that arrived meanwhile, and how long the
        // current encoder has been going, so one that fails at once is not replaced forever.
        let mut roll: Option<Roll> = None;
        let (mut born, mut quick) = (std::time::Instant::now(), 0u32);
        let mut pool = Pool::default();
        let (mut base, mut count, mut total, mut late) = (now(), 0u64, 0u64, 0u64);
        // Change the wait, never the source timestamps. A new delay must not duplicate audio.
        let mut interval_delay = DELAY;
        let mut before = Phase::Setup;
        let (mut streaming, mut awake) = (false, false);
        let mut last: Option<Arc<Vec<u8>>> = None;
        // The last picture made for the stream at its own size, repeated for a frame that was missed.
        let mut streamed: Option<Arc<Vec<u8>>> = None;
        // Its own buffers, because a pool keeps only one size and the stream's is usually not the take's.
        let mut stream_pool = Pool::default();
        // And the preview's, which is smaller than either.
        let mut preview_pool = Pool::default();
        while let Some(plan) = self.plan() {
            let recording = plan.phase == Phase::Recording;
            let fps = plan.profile.filter(|_| recording).map_or(30, |profile| profile.fps);
            if plan.phase != before {
                if recording || before == Phase::Recording {
                    // Start counting again from here, so paused time leaves no trace.
                    (base, count) = (now(), 0);
                    interval_delay = plan.delay;
                }
                before = plan.phase;
            }
            if plan.stream.is_some() != streaming {
                streaming = plan.stream.is_some();
                if !recording {
                    (base, count) = (now(), 0);
                    interval_delay = plan.delay;
                }
                if !streaming && lock(&self.state).hidden {
                    // The stream was what kept the devices open behind a closed tab.
                    let _ = self.show(false);
                }
            }
            let busy = plan.phase != Phase::Setup || streaming;
            if busy != awake {
                machine::awake(busy);
                awake = busy;
            }
            if plan.phase == Phase::Finalizing && active.is_some() && lock(&self.state).canceling {
                last = None;
                (total, late, taken) = (0, 0, 0);
                (born, quick) = (std::time::Instant::now(), 0);
                let (current, opening, before) = (active.take(), roll.take(), std::mem::take(&mut earlier));
                let engine = self.clone();
                let _ = std::thread::Builder::new().name("recording-cancel".into()).spawn(move || engine.throw_away(current, opening, before));
            } else if plan.phase == Phase::Finalizing {
                // A new encoder still opening is waited for, so what was held goes into it.
                if let Some(open) = roll.take() {
                    if let Ok(Ok(next)) = open.opened.recv_timeout(Duration::from_secs(15)) {
                        let _ = self.swap_part(next, &mut active, &mut taken, &mut earlier, open.held, open.offset);
                    }
                }
                if let Some((take, writer)) = active.take() {
                    last = None;
                    let engine = self.clone();
                    let frames = std::mem::take(&mut taken);
                    let before = std::mem::take(&mut earlier);
                    (total, late) = (0, 0);
                    (born, quick) = (std::time::Instant::now(), 0);
                    let _ = std::thread::Builder::new().name("recording-save".into()).spawn(move || engine.save(take, writer, frames, before));
                }
            }
            let adjustment = if recording || streaming { plan.delay - interval_delay } else { 0 };
            let wait = tick(base, count, fps) + adjustment - now();
            if wait > 0 {
                std::thread::sleep(Duration::from_nanos(wait as u64 * 100));
            }
            if plan.phase == Phase::Countdown {
                let mut state = lock(&self.state);
                if state.phase == Phase::Countdown && now() >= state.starts {
                    active = state.ready.take();
                    if active.is_some() { state.saved = None; }
                    state.phase = if active.is_some() { Phase::Recording } else { Phase::Setup };
                    drop(state);
                    let _ = self.change(|_| Ok(()));
                    continue;
                }
            }
            let due = ((now() - base - adjustment).max(0) * i64::from(fps) / SECOND) as u64;
            let missed = due.saturating_sub(count);
            if recording && missed as i64 * SECOND / i64::from(fps) > ASLEEP {
                let _ = self.change(|state| {
                    state.pause(Some("The computer went to sleep. Resume when you are ready.".into()));
                    Ok(())
                });
                continue;
            }
            let Some(profile) = plan.profile.filter(|_| recording) else {
                if let Some(stream) = &plan.stream {
                    // Live without a take: the stream sets the pace, and every frame is made as
                    // it would be for a recording, so its sound and picture stay level.
                    let samples = (RATE / fps) as usize;
                    let first = if missed > u64::from(fps) * 3 { due } else { count };
                    let bytes = frame_bytes(stream.width, stream.height);
                    for number in first..=due {
                        let time = tick(base, number, fps) - interval_delay;
                        let pcm = timed(Stage::Sound, || self.sounds(&mut sound, &plan, time, samples));
                        let frame = match &streamed {
                            Some(frame) if number < due && frame.len() == bytes => frame.clone(),
                            _ => {
                                let mut frame = stream_pool.get(bytes);
                                let half = SECOND / i64::from(fps) / 2;
                                timed(Stage::Stream, || draw(&plan, Some(time + half), Arc::make_mut(&mut frame).as_mut_slice(), stream.width, stream.height, &painters));
                                stream_pool.keep(&frame);
                                streamed = Some(frame.clone());
                                frame
                            }
                        };
                        stream.push(Some(frame), &pcm);
                    }
                    count = count.max(due + 1);
                    if self.preview.wants(now(), SECOND / 30) {
                        self.show_now(&plan, &mut preview_pool, &painters);
                    }
                    continue;
                }
                // Setup, countdown and pause only feed the preview and the meters.
                count = due + 1;
                timed(Stage::Sound, || self.sounds(&mut sound, &plan, now() - SECOND / 20, 1600));
                if self.preview.wants(now(), SECOND / 30) {
                    self.show_now(&plan, &mut preview_pool, &painters);
                }
                continue;
            };
            if active.is_none() { continue }
            let samples = (RATE / fps) as usize;
            let blank = !plan.phone_visible && !plan.layers.is_empty() && plan.layers.iter().all(|(_, feed, _, _)| feed.line.status(feed.steady) == Status::Lost);
            if blank {
                let _ = self.change(|state| {
                    state.pause(Some("Every picture was lost. Reconnect one or finish the recording.".into()));
                    Ok(())
                });
                continue;
            }
            let mut result = Ok(());
            for number in count..=due {
                let time = tick(base, number, fps) - interval_delay;
                let pcm = timed(Stage::Sound, || self.sounds(&mut sound, &plan, time, samples));
                // A missed frame repeats the one before it, so sound and picture stay level.
                let frame = match &last {
                    Some(frame) if number < due => frame.clone(),
                    _ => {
                        let mut frame = pool.get(frame_bytes(profile.width, profile.height));
                        let half = SECOND / i64::from(fps) / 2;
                        timed(Stage::Compose, || draw(&plan, Some(time + half), Arc::make_mut(&mut frame).as_mut_slice(), profile.width, profile.height, &painters));
                        pool.keep(&frame);
                        last = Some(frame.clone());
                        frame
                    }
                };
                if let Some(stream) = &plan.stream {
                    // The stream gets the same moment. It has its own size and rate, so it is given
                    // every frame it has room for and draws its own picture only when the sizes differ.
                    let every = u64::from((fps / stream.fps).max(1));
                    let picture = (number % every == 0).then(|| {
                        if (stream.width, stream.height) == (profile.width, profile.height) {
                            return frame.clone();
                        }
                        let bytes = frame_bytes(stream.width, stream.height);
                        match &streamed {
                            Some(picture) if number < due && picture.len() == bytes => picture.clone(),
                            _ => {
                                let mut picture = stream_pool.get(bytes);
                                let half = SECOND / i64::from(fps) / 2;
                                timed(Stage::Stream, || {
                                    let out = Arc::make_mut(&mut picture).as_mut_slice();
                                    if !recording_picture::shrink::shrink(&frame, profile.width, profile.height, out, stream.width, stream.height) {
                                        draw(&plan, Some(time + half), out, stream.width, stream.height, &painters);
                                    }
                                });
                                stream_pool.keep(&picture);
                                streamed = Some(picture.clone());
                                picture
                            }
                        }
                    });
                    stream.push(picture, &pcm);
                }
                let spares = timed(Stage::Sound, || self.spares(&plan, time, samples));
                #[cfg(test)]
                if self.crash.swap(false, Relaxed) {
                    if let Some((_, writer)) = &active { writer.crash(); }
                }
                let moment: Moment = (frame, pcm, spares);
                if let Some(mut open) = roll.take() {
                    // The recording goes on while the new encoder opens: frames wait for it, in order.
                    match open.opened.try_recv() {
                        Ok(Ok(next)) => {
                            open.held.push(moment);
                            result = self.swap_part(next, &mut active, &mut taken, &mut earlier, open.held, open.offset);
                            (born, quick) = (std::time::Instant::now(), quick);
                        }
                        Ok(Err(_)) | Err(std::sync::mpsc::TryRecvError::Disconnected) => result = Err(open.error),
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            open.bytes += moment.0.len();
                            if open.bytes > BACKLOG_HELD {
                                result = Err(open.error.clone());
                            } else {
                                open.held.push(moment);
                                roll = Some(open);
                            }
                        }
                    }
                } else {
                    result = match &active {
                        Some((_, writer)) => timed(Stage::Push, || writer.push(moment.0.clone(), moment.1.clone(), moment.2.clone())),
                        None => Ok(()),
                    };
                    #[cfg(test)]
                    if self.slow.swap(false, Relaxed) { result = Err(super::writer::SLOW.into()); }
                    if let Err(error) = &result {
                        // The encoder gave out. Rather than end the recording, open a new one and carry
                        // on into it. Only an encoder that fails again at once, or a full disk, ends it.
                        quick = if born.elapsed() < Duration::from_secs(5) { quick + 1 } else { 0 };
                        if quick < 3 && taken > 0 && !error.contains("disk is full") {
                            let offset = total as f64 / f64::from(fps);
                            let (tx, opened) = std::sync::mpsc::channel();
                            let engine = self.clone();
                            if std::thread::Builder::new().name("recording-part".into()).spawn(move || {
                                // Twice in a row is the encoder itself, so another one is looked for.
                                if quick == 2 { super::writer::forget(); }
                                let _ = tx.send(engine.open_part());
                            }).is_ok() {
                                roll = Some(Roll { opened, bytes: moment.0.len(), held: vec![moment], offset, error: error.clone() });
                                result = Ok(());
                            }
                        }
                    } else {
                        taken += 1;
                    }
                }
                if result.is_err() {
                    break;
                }
                total += 1;
            }
            late += missed;
            count = due + 1;
            {
                let mut state = lock(&self.state);
                state.progress.frames = total;
                state.progress.seconds = total as f64 / f64::from(fps);
                state.progress.late = late;
                state.progress.waiting = active.as_ref().map_or(0, |(_, writer)| writer.waiting())
                    + roll.as_ref().map_or(0, |open| open.held.len());
                if let Err(error) = result {
                    state.end(Some(format!("{error} Everything up to that point was kept.")));
                }
            }
            if self.preview.wants(now(), SECOND / 30) {
                self.show_now(&plan, &mut preview_pool, &painters);
            }
        }
    }

    /// Sends the layout as it looks now, drawn from each source's newest picture. The take and
    /// the stream are drawn a moment in the past so sound and picture line up; shown that way,
    /// a hand raised in front of the camera would appear late.
    fn show_now(&self, plan: &Plan, pool: &mut Pool, painters: &Painters) {
        if self.show_whole(plan) {
            return;
        }
        let portrait = lock(&self.state).output.portrait;
        let (width, height) = if portrait { (720, 1280) } else { (1280, 720) };
        let mut frame = pool.get(frame_bytes(width, height));
        timed(Stage::Compose, || draw(plan, None, Arc::make_mut(&mut frame).as_mut_slice(), width, height, painters));
        pool.keep(&frame);
        self.preview.send(frame, width, height);
    }

    /// Sends the source being cropped instead of the layout. False when there is none.
    fn show_whole(&self, plan: &Plan) -> bool {
        let Some((feed, look)) = &plan.focus else { return false };
        let Some(frame) = feed.frame(None) else { return false };
        self.preview.send_whole(frame, *look);
        true
    }

    /// Mixes one block and reports levels about fifteen times a second.
    fn sounds(&self, sound: &mut Sound, plan: &Plan, time: i64, samples: usize) -> Vec<u8> {
        sound.mix.clear();
        sound.mix.resize(samples, [0.0; 2]);
        let mut block = vec![[0.0; 2]; samples];
        sound.voices.retain(|id, _| plan.sounds.iter().any(|taken| taken.id == *id && taken.clean));
        sound.cancellers.retain(|id, _| plan.sounds.iter().any(|taken| taken.id == *id && taken.reference.is_some()));
        let mut played = vec![[0.0; 2]; samples];
        sound.levelers.retain(|id, _| plan.sounds.iter().any(|taken| taken.id == *id && taken.leveling));
        let mut leveled = Vec::new();
        for Taken { id, feed, target, leveling, clean, reference } in &plan.sounds {
            // Everything done on the way through has its own lag, so the sound is taken
            // from that much further ahead and comes out where it belongs. The echo
            // canceller goes first: the clean voice is not a straight line, and the filter
            // can only learn a straight one.
            let ahead = if *clean { LATENCY } else { 0 } + if reference.is_some() { echo::DELAY } else { 0 } + Limiter::DELAY;
            lock(&feed.ring).read(time + ahead, &mut block);
            if let Some(reference) = reference {
                lock(reference).read(time + ahead, &mut played);
                let canceller = sound.cancellers.entry(id.clone()).or_default();
                canceller.cancel(&mut block, &played);
                sound.echo.insert(id.clone(), canceller.removed());
            }
            if *clean {
                sound.voices.entry(id.clone()).or_default().clean(&mut block);
            }
            if *leveling {
                // What is heard here is the sound before any level is applied, so the answer
                // does not depend on where the fader happens to be.
                if let Some(verdict) = sound.levelers.entry(id.clone()).or_default().push(&block) {
                    leveled.push((id.clone(), verdict));
                }
            }
            let level = sound.gains.insert(id.clone(), *target).unwrap_or(*target);
            let peak = ramp(&mut block, level, *target);
            let held = sound.peaks.entry(id.clone()).or_default();
            *held = held.max(peak);
            for (mix, sample) in sound.mix.iter_mut().zip(&block) {
                mix[0] += sample[0];
                mix[1] += sample[1];
            }
        }
        for (id, verdict) in leveled {
            sound.levelers.remove(&id);
            self.leveled(&id, verdict);
        }
        let level = sound.master.replace(plan.master).unwrap_or(plan.master);
        let peak = ramp(&mut sound.mix, level, plan.master);
        if !plan.sounds.is_empty() {
            let held = sound.peaks.entry("mix".into()).or_default();
            *held = held.max(peak);
        }
        self.check_monitor();
        if now() - sound.reported > SECOND / 15 {
            sound.reported = now();
            let peaks: HashMap<_, _> = sound.peaks.drain().map(|(id, peak)| (id, decibels(peak))).collect();
            if !peaks.is_empty() {
                (self.notify)(Event::Levels(Meters { peaks, echo: sound.echo.clone() }));
            }
        }
        let mut pcm = Vec::with_capacity(samples * 4);
        sound.limiter.apply(&sound.mix, &mut pcm);
        pcm
    }

    /// One block for each extra track, in the order the encoder opened them. A source that
    /// has gone gives silence rather than nothing, because the streams would drift apart.
    fn spares(&self, plan: &Plan, time: i64, samples: usize) -> Vec<Vec<u8>> {
        let mut block = vec![[0.0; 2]; samples];
        plan.spares
            .iter()
            .map(|spare| {
                block.iter_mut().for_each(|sample| *sample = [0.0; 2]);
                lock(&spare.ring).read(time, &mut block);
                let mut pcm = Vec::with_capacity(samples * 4);
                to_pcm(&block, &mut pcm);
                pcm
            })
            .collect()
    }

    /// Opens an encoder and a take for the next part of a recording whose encoder could not go on.
    fn open_part(&self) -> Result<(Take, Writer), String> {
        let (output, tracks) = {
            let state = lock(&self.state);
            (state.output.clone(), state.spares.iter().map(|spare| Track { title: spare.title.to_string() }).collect::<Vec<_>>())
        };
        let (take, writer, _) = self.prepare(&output, None, &tracks)?;
        Ok((take, writer))
    }

    /// Makes the new part the one being written, hands the old one to be closed in the
    /// background, and sends the new one everything that arrived while it opened.
    /// `offset` is how many seconds of the recording the earlier parts hold.
    fn swap_part(&self, next: (Take, Writer), active: &mut Option<(Take, Writer)>, taken: &mut u64, earlier: &mut Vec<Earlier>,
        held: Vec<Moment>, offset: f64) -> Result<(), String> {
        let (take, writer) = next;
        let marks = lock(&self.state).marks.clone();
        let _ = keep_marks(&take.folder, &marks.iter().filter(|at| **at >= offset).map(|at| at - offset).collect::<Vec<_>>());
        let _ = self.change(|state| {
            state.progress.folder = take.folder.clone();
            state.progress.offset = offset;
            state.progress.rolled += 1;
            Ok(())
        });
        if let Some((old, finished)) = active.replace((take, writer)) {
            let frames = std::mem::take(taken);
            let job = std::thread::Builder::new().name("recording-part".into()).spawn(move || close_part(old, finished, frames));
            if let Ok(job) = job { earlier.push(job); }
        }
        let Some((_, writer)) = active else { return Ok(()) };
        for (frame, pcm, spares) in held {
            writer.push(frame, pcm, spares)?;
            *taken += 1;
        }
        Ok(())
    }

    /// Stops the encoder where it is and deletes everything the canceled take wrote.
    fn throw_away(&self, current: Option<(Take, Writer)>, opening: Option<Roll>, earlier: Vec<Earlier>) {
        let mut previous = None;
        if let Some((mut take, writer)) = current {
            writer.abort();
            previous = take.previous.take();
            take.discard();
        }
        let _ = self.change(|state| {
            state.canceling = false;
            state.ending = None;
            state.saved = previous;
            state.progress = Progress::default();
            state.marks.clear();
            state.close_tracks();
            state.phase = Phase::Setup;
            Ok(())
        });
        // Parts from an encoder that gave out may still be opening or closing. Nobody has to wait for them.
        if let Some(Ok(Ok((take, writer)))) = opening.map(|open| open.opened.recv_timeout(Duration::from_secs(60))) {
            writer.abort();
            take.discard();
        }
        for closed in earlier.into_iter().filter_map(|job| job.join().ok()) {
            match closed.result {
                Ok(part) => part.discard(),
                Err(_) => if let Ok(take) = Take::open(&closed.folder) { take.discard() },
            }
        }
    }

    fn save(&self, take: Take, writer: Writer, frames: u64, earlier: Vec<Earlier>) {
        // Whatever the encoder had not reached when the recording stopped is encoded now, and
        // the window is told how much is left. It gives up only if it stops making headway.
        let ended = writer.finish_with(Duration::from_secs(120), |left| {
            let _ = self.change(|state| {
                state.progress.waiting = left;
                Ok(())
            });
        }).err();
        // The parts closed behind this one, in order. The recording is one file again.
        let (mut sealed, mut layout, mut lost) = (Vec::new(), Vec::new(), false);
        for job in earlier {
            match job.join() {
                Ok(Closed { expected, result, .. }) => match result {
                    Ok(part) => { layout.push((expected, part.frames)); sealed.push(part); }
                    Err(_) => { layout.push((expected, 0)); lost = true; }
                },
                Err(_) => lost = true,
            }
        }
        let (rolled, state_marks) = { let state = lock(&self.state); (!layout.is_empty() || lost, state.marks.clone()) };
        let fps = f64::from(lock(&self.state).output.fps);
        let lead = take.previous.as_ref().map_or(0.0, |saved| saved.duration);
        let leading_marks = take.previous.as_ref().map_or_else(Vec::new, |saved| saved.marks.clone());
        layout.push((frames, frames));
        let mut saved = take.publish_after(Some(frames), sealed);
        if let Ok(saved) = &mut saved {
            if rolled {
                // Moments are kept as the timeline of the recording, so undoing one in a part that
                // was closed long ago works too. Each is moved back by whatever its part lost.
                let (mut start, mut kept) = (0.0, 0.0);
                let mut placed = Vec::new();
                let count = layout.len();
                for (index, &(expected, actual)) in layout.iter().enumerate() {
                    let (span, real) = (expected as f64 / fps, actual as f64 / fps);
                    let end = if index + 1 == count { f64::INFINITY } else { start + span };
                    placed.extend(state_marks.iter().filter(|at| **at >= start && **at < end).map(|at| (lead + kept + (at - start).min(real)).min(saved.duration)));
                    start += span;
                    kept += real;
                }
                saved.marks = leading_marks.into_iter().chain(placed).collect();
            }
            if lost {
                let more = saved.note.take().map(|note| format!(" {note}")).unwrap_or_default();
                saved.note = Some(format!("A part of this recording could not be saved. It is kept for recovery.{more}"));
            }
        }
        let failed = saved.is_err();
        let _ = self.change(|state| {
            let reason = state.ending.take().or(ended);
            match saved {
                Ok(mut saved) => {
                    if let Some(reason) = reason {
                        saved.note = Some(match saved.note {
                            Some(detail) => format!("{reason} {detail}"),
                            None => reason,
                        });
                    }
                    saved.track_sources = state.spares.iter().map(|spare| (spare.id.to_string(), spare.title.to_string())).collect();
                    state.saved = Some(saved);
                }
                Err(error) => state.problem = Some(error),
            }
            state.close_tracks();
            state.phase = Phase::Setup;
            Ok(())
        });
        if failed {
            let _ = self.refresh_unfinished();
        }
    }
}

/// One moment of a recording: the picture and the sound of every track for one frame.
type Moment = (Arc<Vec<u8>>, Vec<u8>, Vec<Vec<u8>>);

/// The most frames that may be held while a new encoder opens. Past it the recording ends,
/// because holding more would only move the failure somewhere else.
const BACKLOG_HELD: usize = 1_500_000_000;

/// A new encoder opening in the background while the recording goes on.
struct Roll {
    opened: std::sync::mpsc::Receiver<Result<(Take, Writer), String>>,
    /// Frames that arrived since the old encoder gave out, waiting for the new one.
    held: Vec<Moment>,
    bytes: usize,
    /// Seconds of the recording the earlier parts hold.
    offset: f64,
    /// What went wrong with the old encoder, said if the new one cannot be opened.
    error: String,
}

/// A part that was closed behind the recording, with the frames it was sent.
struct Closed {
    folder: PathBuf,
    expected: u64,
    result: Result<Sealed, String>,
}

type Earlier = std::thread::JoinHandle<Closed>;

/// Lets a part whose encoder gave out finish, as far as it can, and seals what it holds.
fn close_part(take: Take, writer: Writer, frames: u64) -> Closed {
    let _ = writer.finish_with(Duration::from_secs(120), |_| {});
    Closed { folder: take.folder.clone(), expected: frames, result: take.seal(frames) }
}

#[derive(Default)]
struct Sound {
    gains: HashMap<String, f32>,
    peaks: HashMap<String, f32>,
    voices: HashMap<String, Voice>,
    cancellers: HashMap<String, Canceller>,
    levelers: HashMap<String, Leveler>,
    /// What each canceller is taking off, for the mixer to show.
    echo: HashMap<String, f64>,
    master: Option<f32>,
    mix: Vec<Sample>,
    limiter: Limiter,
    reported: i64,
}

/// Reuses frame buffers once the encoder and the preview are done with them.
#[derive(Default)]
struct Pool(Vec<Arc<Vec<u8>>>);

impl Pool {
    fn get(&mut self, bytes: usize) -> Arc<Vec<u8>> {
        self.0.retain(|frame| frame.len() == bytes);
        match self.0.iter().position(|frame| Arc::strong_count(frame) == 1) {
            Some(index) => self.0.swap_remove(index),
            None => Arc::new(vec![0; bytes]),
        }
    }
    fn keep(&mut self, frame: &Arc<Vec<u8>>) {
        if self.0.len() < (120_000_000 / frame.len().max(1)).clamp(2, 24) {
            self.0.push(frame.clone());
        }
    }
}

fn draw(plan: &Plan, time: Option<i64>, out: &mut [u8], width: usize, height: usize, painters: &Painters) {
    // A camera with its background removed is made into one picture first, so everything
    // below treats it like any other camera.
    let frames: Vec<Option<Arc<Frame>>> = plan
        .layers
        .iter()
        .map(|(tile, feed, _, stage)| {
            let frame = feed.frame(time)?;
            Some(match stage {
                Some(stage) => stage.render(&frame, tile.mirror),
                None => frame,
            })
        })
        .collect();
    let layers: Vec<_> = plan
        .layers
        .iter()
        .zip(&frames)
        .filter_map(|((tile, _, look, _), frame)| Some(Layer { frame: frame.as_ref()?.view(), tile, look: *look }))
        .collect();
    compose(out, width, height, &layers, painters);
}

fn size_of_parts(folder: &Path) -> u64 {
    let parts = std::fs::read_dir(folder).into_iter().flatten().flatten();
    parts.filter_map(|entry| entry.metadata().ok()).map(|data| data.len()).sum()
}

fn short(text: &str, limit: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(limit).collect()
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
