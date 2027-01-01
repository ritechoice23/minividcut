//! The webview composites one frame at a time and, where it can, encodes it on the
//! graphics card; FFmpeg then copies that video into the file. Otherwise the frames come
//! as pictures and FFmpeg encodes them. Either way it mixes the original audio. A cancelled or invalid stream never replaces a file.
use crate::edit_master::{Master, Masters};
use crate::video;
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    process::{Child, Stdio},
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{InvokeBody, Request},
    Manager,
};
use tempfile::NamedTempFile;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Sound {
    path: PathBuf,
    start: f64,
    source_start: f64,
    length: f64,
    gain: f64,
    fade_in: f64,
    fade_out: f64,
    rate: f64,
    /// Plays the sound backwards.
    #[serde(default)]
    reverse: bool,
    enhance: bool,
    /// Treats the voice as in a studio.
    #[serde(default)]
    studio: bool,
    /// How much noise is taken out, in dB.
    #[serde(default = "default_noise")]
    noise: f64,
    #[serde(default)]
    repeats: u32,
    duck: Vec<[f64; 2]>,
    /// The level the sound drops to under speech, as a multiplier.
    #[serde(default = "default_duck_level")]
    duck_level: f64,
    /// Seconds to dip and to recover on each side of a speech region.
    #[serde(default = "default_duck_fade")]
    duck_fade: f64,
    /// Volume points: seconds into the sound, and dB on top of `gain`.
    #[serde(default)]
    levels: Vec<[f64; 2]>,
    /// Speed points: seconds into the sound, and the speed there. They take the place of `rate`.
    #[serde(default)]
    speeds: Vec<[f64; 2]>,
}

impl Sound {
    pub(crate) fn path(&self) -> &std::path::Path {
        &self.path
    }
}

/// The filters that mix these sounds, without their last label, or nothing when none can be heard.
/// The files hold sounds mixed ahead of time and must be kept until the command has ended.
pub(crate) fn mix_graph(cmd: &mut std::process::Command, sounds: Vec<Sound>) -> Result<(Option<String>, Vec<NamedTempFile>), String> {
    let mut files = Vec::new();
    let sounds = premix(audible(sounds)?, &mut files)?;
    let graph = if sounds.is_empty() { None } else { Some(mix_inputs(cmd, &sounds, 0, 0.)?) };
    Ok((graph, files))
}

fn default_noise() -> f64 {
    crate::edit_assets::NOISE
}

fn default_duck_level() -> f64 {
    0.251189
}

fn default_duck_fade() -> f64 {
    0.2
}

/// FFmpeg's `atempo` keeps pitch and accepts 0.5 to 2 in one step, so a larger change is a chain of steps.
fn tempo_filters(rate: f64) -> String {
    let mut left = rate;
    let mut out = String::new();
    while left < 0.5 - 1e-9 {
        out += ",atempo=0.5";
        left /= 0.5;
    }
    while left > 2. + 1e-9 {
        out += ",atempo=2";
        left /= 2.;
    }
    if (left - 1.).abs() > 1e-9 {
        out += &format!(",atempo={left}");
    }
    out
}

/// The volume of a sound at a moment, as expressions FFmpeg evaluates for every
/// block of audio. Each speech region is a trapezoid: a ramp down, a flat floor,
/// a ramp up. FFmpeg refuses one expression with a very long chain of terms, so the
/// regions are split into groups and each group gets its own volume filter. The
/// caller keeps regions further apart than their ramps, so at any moment only one
/// group is off unity and the filters multiply to the same result as one.
fn duck_filters(regions: &[[f64; 2]], level: f64, fade: f64) -> String {
    regions
        .chunks(24)
        .map(|group| {
            let terms: Vec<String> = group
                .iter()
                .map(|[a, b]| {
                    format!(
                        "clip(min((t-({}))/{fade},({}-t)/{fade}),0,1)",
                        a - fade,
                        b + fade
                    )
                })
                .collect();
            format!(
                "volume=eval=frame:volume='1-{}*min(1,{})'",
                1. - level,
                terms.join("+")
            )
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// The volume between points, changing evenly in dB from one to the next. It is written as the level of
/// the first point plus what each stretch adds, so that a long list can be split over several filters,
/// whose changes multiply.
fn level_filters(levels: &[[f64; 2]]) -> String {
    let Some([_, first]) = levels.first() else { return String::new() };
    let mut terms = vec![format!("({first})")];
    for pair in levels.windows(2) {
        let ([a, from], [b, to]) = (pair[0], pair[1]);
        if b - a < 1e-6 || (to - from).abs() < 1e-9 {
            // Two points at one moment are a jump.
            if (to - from).abs() >= 1e-9 {
                terms.push(format!("({})*gte(t,{b})", to - from));
            }
            continue;
        }
        terms.push(format!("({})*clip((t-{a})/{},0,1)", to - from, b - a));
    }
    terms
        .chunks(24)
        .map(|group| format!(",volume=eval=frame:volume='pow(10,({})/20)'", group.join("+")))
        .collect()
}

/// What the webview sends for each frame.
#[derive(Clone, Copy, PartialEq)]
enum Frames {
    Jpeg,
    /// H.264 with start codes, at video levels in BT.709, without frames out of order.
    H264,
}

struct Render {
    verify: bool,
    fps: u32,
    kind: Frames,
    child: Child,
    /// Taken out when it is put where the person asked for it.
    file: Option<NamedTempFile>,
    destination: PathBuf,
    frames: u32,
    expected: u32,
    /// What the encoder says when it fails.
    log: std::fs::File,
    _filter: NamedTempFile,
    /// Sounds mixed ahead of time, read by the encoder until it ends.
    _mixed: Vec<NamedTempFile>,
    /// Kept until the file is written. The sound that is kept for later can be replaced by another meanwhile.
    _finished: Option<Arc<NamedTempFile>>,
}

impl Drop for Render {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct EditRender(Mutex<Option<Render>>);

impl EditRender {
    pub(crate) fn running(&self) -> bool {
        // The slot is locked for as long as an export takes to start.
        self.0.try_lock().map_or(true, |slot| slot.is_some())
    }

    /// Stops the encoder and removes its temporary file.
    pub(crate) fn stop(&self) {
        if let Ok(mut slot) = self.0.lock() {
            drop(slot.take());
        }
    }
}

/// The most sounds one command mixes. Windows limits how long a command may be, and each sound
/// repeats the whole path of its file, so an edit with more is mixed in groups first.
const MAX_SOUNDS: usize = 64;

/// Checks every sound and leaves out those whose file has none.
fn audible(sounds: Vec<Sound>) -> Result<Vec<Sound>, String> {
    // Whether a file has sound is asked once per file.
    let mut has_audio: HashMap<PathBuf, bool> = HashMap::new();
    let mut kept = Vec::with_capacity(sounds.len());
    for s in sounds {
        if [s.start, s.source_start, s.length, s.fade_in, s.fade_out]
            .iter()
            .any(|n| !(0.0..=172800.).contains(n))
            || !(0.0..=4.).contains(&s.gain)
            || !(0.25..=4.).contains(&s.rate)
            || s.length <= 0.
            || s.duck.len() > 1000
            || !(0.001..=1.).contains(&s.duck_level)
            || !(0.01..=5.).contains(&s.duck_fade)
        {
            return Err("Invalid audio envelope.".into());
        }
        if s.levels.len() > 200
            || s.levels.iter().any(|[at, db]| !(0.0..=172800.).contains(at) || !(-60.0..=12.).contains(db))
            || s.levels.windows(2).any(|pair| pair[1][0] < pair[0][0])
        {
            return Err("Invalid volume points.".into());
        }
        if s.speeds.len() > 200
            || s.speeds.iter().any(|[at, rate]| !(0.0..=172800.).contains(at) || !(0.25..=4.).contains(rate))
            || s.speeds.windows(2).any(|pair| pair[1][0] < pair[0][0])
        {
            return Err("Invalid speed points.".into());
        }
        if s.duck.iter().any(|[a, b]| !a.is_finite() || !b.is_finite() || b <= a) {
            return Err("Invalid ducking region".into());
        }
        if !has_audio.contains_key(&s.path) {
            video::peak_source(&s.path)?;
            let found = video::audio_stream(&s.path, None)?;
            has_audio.insert(s.path.clone(), found);
        }
        if has_audio[&s.path] {
            kept.push(s);
        }
    }
    Ok(kept)
}

/// Mixes groups of sounds into files until few enough are left for one command. Each file
/// covers only the time its own sounds play in.
fn premix(mut sounds: Vec<Sound>, files: &mut Vec<NamedTempFile>) -> Result<Vec<Sound>, String> {
    for s in sounds.iter_mut().filter(|s| !s.speeds.is_empty()) {
        let file = crate::edit_tempo::bent(&s.path, s.source_start, s.repeats, s.reverse, &s.speeds, s.length)?;
        s.path = file.path().to_path_buf();
        (s.source_start, s.rate, s.reverse, s.repeats) = (0., 1., false, 0);
        s.speeds.clear();
        files.push(file);
    }
    while sounds.len() > MAX_SOUNDS {
        sounds.sort_by(|a, b| a.start.total_cmp(&b.start));
        let mut groups = Vec::new();
        for group in sounds.chunks(MAX_SOUNDS) {
            let origin = group[0].start;
            let end = group.iter().map(|s| s.start + s.length).fold(origin, f64::max);
            let file = tempfile::Builder::new()
                .suffix(".wav")
                .tempfile()
                .map_err(|e| e.to_string())?;
            let mut cmd = video::ffmpeg();
            let graph = mix_inputs(&mut cmd, group, 0, origin)? + "[mix]";
            let mut filter = NamedTempFile::new().map_err(|e| e.to_string())?;
            filter.write_all(graph.as_bytes()).map_err(|e| e.to_string())?;
            // Unrounded samples, so nothing is lost or clipped before the final mix.
            let done = cmd
                .arg("-/filter_complex")
                .arg(filter.path())
                .args(["-map", "[mix]", "-c:a", "pcm_f32le", "-rf64", "auto", "-y"])
                .arg(file.path())
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status()
                .map_err(|e| e.to_string())?;
            if !done.success() {
                return Err("Could not mix the sound of this edit.".into());
            }
            groups.push(Sound {
                path: file.path().to_owned(),
                start: origin,
                source_start: 0.,
                length: end - origin,
                gain: 1.,
                fade_in: 0.,
                fade_out: 0.,
                rate: 1.,
                reverse: false,
                enhance: false, studio: false,
                noise: default_noise(),
                repeats: 0,
                duck: Vec::new(),
                duck_level: default_duck_level(),
                duck_fade: default_duck_fade(),
                levels: Vec::new(), speeds: Vec::new(),
            });
            files.push(file);
        }
        sounds = groups;
    }
    Ok(sounds)
}

/// Both sides for every sound, with one that has no sides as loud on each as it was recorded.
const SIDES: &str = ",pan=stereo|FL=FL+FC+0.707*BL+0.707*SL|FR=FR+FC+0.707*BR+0.707*SR";

/// Adds every sound to the command and returns the filters that place and mix them, with time
/// counted from `origin`. `opened` is how many inputs the command already has.
///
/// Each sound gets its own input: two sounds read from one input (a clip split in two) make
/// ffmpeg wait on each other and the encode never finishes.
fn mix_inputs(cmd: &mut std::process::Command, sounds: &[Sound], opened: usize, origin: f64) -> Result<String, String> {
    let mut graph = String::new();
    let mut labels = String::new();
    for (k, s) in sounds.iter().enumerate() {
        if s.repeats > 0 {
            cmd.args(["-stream_loop", &s.repeats.to_string()]);
        }
        video::input(cmd, &s.path);
        let input = opened + k;
        let duration = s.length * s.rate;
        graph += &format!(
            "[{input}:a:0]atrim=start={}:duration={duration},asetpts=PTS-STARTPTS,aresample=48000",
            s.source_start
        );
        // The mix takes the sides of its first sound, and a mono voice would make stereo music mono.
        graph += SIDES;
        if s.reverse {
            graph += ",areverse"
        }
        graph += &tempo_filters(s.rate);
        if s.enhance {
            graph += &format!(",{}", crate::edit_assets::noise_filter(s.noise))
        }
        if s.studio {
            graph += &format!(",{}", crate::edit_assets::studio_filter(&s.path)?)
        }
        graph += &format!(",volume={}", s.gain);
        graph += &level_filters(&s.levels);
        if s.fade_in > 0. {
            graph += &format!(",afade=t=in:d={}", s.fade_in.min(s.length))
        }
        if s.fade_out > 0. {
            graph += &format!(
                ",afade=t=out:st={}:d={}",
                (s.length - s.fade_out).max(0.),
                s.fade_out.min(s.length)
            )
        }
        if !s.duck.is_empty() {
            graph += &format!(",{}", duck_filters(&s.duck, s.duck_level, s.duck_fade));
        }
        graph += &format!(
            ",adelay={}S:all=1[a{k}];",
            ((s.start - origin) * 48000.).round() as u64
        );
        labels += &format!("[a{k}]");
    }
    Ok(format!("{graph}{labels}amix=inputs={}:normalize=0", sounds.len()))
}

#[cfg(test)]
fn begin(destination: PathBuf, expected: u32, sounds: Vec<Sound>) -> Result<Render, String> {
    begin_at(destination, expected, 30, None, sounds)
}

/// The last stage of the mix. With a loudness target (in LUFS) the whole mix is levelled to it first,
/// so a quiet interview and a loud song end up at the same volume; the limiter then catches peaks.
fn master_filter(loudness: Option<f64>) -> Result<String, String> {
    match loudness {
        None => Ok("alimiter=limit=0.98:level=false:latency=true".into()),
        Some(target) if (-30.0..=-9.0).contains(&target) => Ok(format!(
            "loudnorm=I={target:.1}:TP=-1.5:LRA=11,aresample=48000,alimiter=limit=0.98:level=false:latency=true"
        )),
        Some(_) => Err("Choose a loudness between -30 and -9 LUFS.".into()),
    }
}

#[cfg(test)]
fn begin_at(
    destination: PathBuf,
    expected: u32,
    fps: u32,
    loudness: Option<f64>,
    sounds: Vec<Sound>,
) -> Result<Render, String> {
    begin_with("h264", 0., false, Frames::Jpeg, destination, expected, fps, loudness, None, sounds)
}

fn begin_with(
    codec: &str, offset: f64, verify: bool,
    kind: Frames,
    destination: PathBuf,
    expected: u32,
    fps: u32,
    loudness: Option<f64>,
    finished: Option<Arc<NamedTempFile>>,
    sounds: Vec<Sound>,
) -> Result<Render, String> {
    let extension = match codec {
        "h264" | "hevc" => "mp4",
        "prores" => "mov",
        _ => return Err("Unsupported video format.".into()),
    };
    if !(0.0..=86400.0).contains(&offset) { return Err("Invalid range.".into()); }
    let last = master_filter(loudness)?;
    if !matches!(fps, 24 | 25 | 30 | 50 | 60) {
        return Err("Choose a frame rate of 24, 30 or 60.".into());
    }
    if !destination.is_absolute()
        || destination.exists()
        || !destination
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(extension))
    {
        return Err("Choose a new file with the selected extension. Existing files are protected.".into());
    }
    if expected == 0 || expected > fps * 86400 || sounds.len() > 2000 {
        return Err("Invalid export duration or sound count.".into());
    }
    let file = tempfile::Builder::new()
        .suffix(&format!(".{extension}"))
        .tempfile_in(destination.parent().ok_or("Missing destination folder")?)
        .map_err(|e| e.to_string())?;
    let mut cmd = video::ffmpeg();
    let rate = fps.to_string();
    match kind {
        Frames::Jpeg => cmd.args(["-f", "image2pipe", "-framerate", &rate, "-vcodec", "mjpeg", "-i", "pipe:0"]),
        Frames::H264 => cmd.args(["-f", "h264", "-framerate", &rate, "-i", "pipe:0"]),
    };
    let mut mixed = Vec::new();
    let length = expected as f64 / fps as f64;
    let sounds = if let Some(file) = &finished {
        cmd.args(["-ss", &offset.to_string(), "-t", &length.to_string(), "-i"]).arg(file.path()).args(["-map", "1:a:0", "-c:a", "aac", "-b:a", "256k"]);
        Vec::new()
    } else {
        premix(audible(sounds)?, &mut mixed)?
    };
    let mut filter = NamedTempFile::new().map_err(|e| e.to_string())?;
    if !sounds.is_empty() {
        let mut graph = mix_inputs(&mut cmd, &sounds, 1, 0.)?;
        graph += &format!(",{last},apad,atrim=start={offset}:duration={length},asetpts=PTS-STARTPTS[mix]");
        filter
            .write_all(graph.as_bytes())
            .map_err(|e| e.to_string())?;
        cmd.arg("-/filter_complex")
            .arg(filter.path())
            .args(["-map", "[mix]", "-c:a", "aac", "-b:a", "192k"]);
    }
    cmd.args(["-map", "0:v:0"]);
    match kind {
        // The pictures are full range BT.601, as every JPEG is. HD video is BT.709 at video levels.
        Frames::Jpeg => cmd
            .args(["-vf", "scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709"])
            .args(match codec {
                "hevc" => &["-c:v","libx265","-preset","fast","-crf","21","-tag:v","hvc1"][..],
                "prores" => &["-c:v","prores_ks","-profile:v","3","-pix_fmt","yuv422p10le"][..],
                _ => &["-c:v","libx264","-preset","veryfast","-crf","18"][..],
            }),
        // Encoders describe their input, not the levels the webview prepared, so the description is set
        // here. The stream carries no times, and FFmpeg's guess at them drifts, so each frame gets its own.
        Frames::H264 => cmd.args(["-c:v", "copy", "-bsf:v"]).arg(format!(
            "h264_metadata=video_full_range_flag=0:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1,\
             setts=pts=N/({fps}*TB):dts=N/({fps}*TB):duration=1/({fps}*TB)"
        )),
    };
    // Both the stream and the file around it say so, or players would have to pick one.
    cmd.args(["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]);
    cmd.args(["-movflags", "+faststart"]).arg(file.path());
    let log = tempfile::tempfile().map_err(|e| e.to_string())?;
    let child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(log.try_clone().map_err(|e| e.to_string())?)
        .spawn()
        .map_err(|e| e.to_string())?;
    crate::titles::job::adopt(&child);
    Ok(Render {
        verify,
        fps,
        kind,
        child,
        file: Some(file),
        destination,
        frames: 0,
        expected,
        log,
        _filter: filter,
        _mixed: mixed,
        _finished: finished,
    })
}

impl Render {
    #[cfg(test)]
    fn push(&mut self, jpeg: &[u8]) -> Result<(), String> {
        self.push_run(jpeg, 1)
    }
    /// Hands the encoder one picture, or a run of frames that are already encoded.
    fn push_run(&mut self, bytes: &[u8], frames: u32) -> Result<(), String> {
        let valid = match self.kind {
            Frames::Jpeg => {
                frames == 1 && bytes.len() <= 16 * 1024 * 1024 && bytes.starts_with(&[255, 216]) && bytes.ends_with(&[255, 217])
            }
            Frames::H264 => {
                frames > 0 && bytes.len() <= 128 * 1024 * 1024 && (bytes.starts_with(&[0, 0, 1]) || bytes.starts_with(&[0, 0, 0, 1]))
            }
        };
        if !valid || frames > self.expected - self.frames {
            return Err("Invalid export frame.".into());
        }
        if let Err(error) = self.child.stdin.as_mut().ok_or("Encoder closed")?.write_all(bytes) {
            // The encoder has stopped reading, and only it knows why.
            let _ = self.child.kill();
            let _ = self.child.wait();
            return Err(self.failure().unwrap_or_else(|| error.to_string()));
        }
        self.frames += frames;
        Ok(())
    }
    /// What the encoder said went wrong, if it said anything.
    fn failure(&self) -> Option<String> {
        let log = self.log.try_clone().ok()?;
        let said = log.metadata().is_ok_and(|data| data.len() > 0);
        said.then(|| video::read_process_error("Could not finish encoding the edit", log))
    }
    /// Tells the encoder no more frames are coming, so it can write the end of the file.
    fn close_input(&mut self) {
        drop(self.child.stdin.take());
    }
    /// Checks a finished encode and puts the file where the person asked for it.
    fn conclude(mut self, status: std::process::ExitStatus) -> Result<(), String> {
        if self.frames != self.expected || !status.success() {
            return Err(self.failure().unwrap_or_else(|| "Could not finish encoding the edit.".into()));
        }
        let file = self.file.take().ok_or("Export stopped")?;
        let info = video::probe(file.path().to_owned())?;
        if (info.duration - self.frames as f64 / self.fps as f64).abs() > 0.05 {
            return Err("The exported duration does not match the edit.".into());
        }
        if self.verify {
            let mut check = video::ffmpeg();
            check.arg("-xerror");
            let result = video::input(&mut check, file.path())
                .args(["-map","0:v:0","-map","0:a?","-f","null","-"])
                .status().map_err(|e| e.to_string())?;
            if !result.success() { return Err("The exported video or audio could not be decoded.".into()); }
        }
        // Never replaces a file, and works on drives that have no links, such as USB sticks.
        file.persist_noclobber(&self.destination)
            .map(drop)
            .map_err(|e| format!("Could not finalize MP4: {}", e.error))
    }
    #[cfg(test)]
    fn finish(mut self) -> Result<(), String> {
        self.close_input();
        let status = self.child.wait().map_err(|e| e.to_string())?;
        self.conclude(status)
    }
}

#[tauri::command]
pub async fn edit_export_start(
    app: tauri::AppHandle,
    destination: PathBuf,
    frames: u32,
    fps: Option<u32>,
    loudness: Option<f64>,
    master: Option<Master>,
    encoded: Option<bool>,
    codec: Option<String>, offset: Option<f64>, full_length: Option<f64>, verify: Option<bool>,
    sounds: Vec<Sound>,
) -> Result<(), String> {
    for s in &sounds {
        if !app.asset_protocol_scope().is_allowed(&s.path) {
            return Err("Relink the source before exporting.".into());
        }
    }
    video::background(move || {
        // A master needs the whole mix before it can be set. It was made ahead of this, and is only taken here.
        let finished = match master {
            Some(master) => app.state::<Masters>().get(sounds.clone(), full_length.unwrap_or(frames as f64 / fps.unwrap_or(30) as f64), master)?,
            None => None,
        };
        let state = app.state::<EditRender>();
        let mut slot = state.0.lock().map_err(|_| "Encoder unavailable")?;
        if slot.is_some() {
            return Err("Another edit is exporting.".into());
        }
        let kind = if encoded.unwrap_or(false) { Frames::H264 } else { Frames::Jpeg };
        *slot = Some(begin_with(codec.as_deref().unwrap_or("h264"), offset.unwrap_or(0.), verify.unwrap_or(false), kind, destination, frames, fps.unwrap_or(30), loudness, finished, sounds)?);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn edit_export_frame(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected image bytes".into());
    };
    let frames = match request.headers().get("frames") {
        None => 1,
        Some(count) => count.to_str().ok().and_then(|count| count.parse().ok()).ok_or("Invalid export frame.")?,
    };
    // Tauri's Request only borrows its body, so the frame must be copied out of it.
    let frame = bytes.clone();
    video::background(move || {
        let state = app.state::<EditRender>();
        let mut slot = state.0.lock().map_err(|_| "Encoder unavailable")?;
        slot.as_mut().ok_or("Export stopped")?.push_run(&frame, frames)
    })
    .await
}

#[tauri::command]
pub async fn edit_export_end(app: tauri::AppHandle, cancel: bool) -> Result<(), String> {
    video::background(move || {
        let state = app.state::<EditRender>();
        if cancel {
            // Dropping the render stops the encoder and removes its temporary file.
            drop(state.0.lock().map_err(|_| "Encoder unavailable")?.take());
            return Ok(());
        }
        state
            .0
            .lock()
            .map_err(|_| "Encoder unavailable")?
            .as_mut()
            .ok_or("Export stopped")?
            .close_input();
        // The render stays in its slot while the encoder finishes, so a cancel can still
        // find it. The lock is held only for a moment each time round.
        loop {
            let mut slot = state.0.lock().map_err(|_| "Encoder unavailable")?;
            let Some(render) = slot.as_mut() else {
                return Err("Export canceled.".into());
            };
            if let Some(status) = render.child.try_wait().map_err(|e| e.to_string())? {
                let render = slot.take().ok_or("Export stopped")?;
                drop(slot);
                return render.conclude(status);
            }
            drop(slot);
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loudness_targets_are_levelled_then_limited() {
        assert_eq!(master_filter(None).unwrap(), "alimiter=limit=0.98:level=false:latency=true");
        let social = master_filter(Some(-14.0)).unwrap();
        assert!(social.starts_with("loudnorm=I=-14.0:TP=-1.5"), "{social}");
        assert!(social.ends_with("alimiter=limit=0.98:level=false:latency=true"));
        assert!(master_filter(Some(-5.0)).is_err());
        assert!(master_filter(Some(-60.0)).is_err());
        assert!(master_filter(Some(f64::NAN)).is_err());
    }

    #[test]
    fn tempo_changes_beyond_one_step_are_chained() {
        assert_eq!(tempo_filters(1.), "");
        assert_eq!(tempo_filters(1.5), ",atempo=1.5");
        assert_eq!(tempo_filters(4.), ",atempo=2,atempo=2");
        assert_eq!(tempo_filters(0.25), ",atempo=0.5,atempo=0.5");
        assert_eq!(tempo_filters(0.3), ",atempo=0.5,atempo=0.6");
    }

    #[test]
    fn formats_and_keyframe_cuts() {
        let dir = tempfile::tempdir().unwrap();
        let frame=video::ffmpeg().args(["-f","lavfi","-i","color=c=red:size=160x90","-frames:v","1","-c:v","mjpeg","-f","image2pipe","-"]).output().unwrap().stdout;
        for (codec,ext,want) in [("hevc","mp4","hevc"),("prores","mov","prores")] {
            let out=dir.path().join(format!("out.{ext}"));
            let mut render=begin_with(codec,0.,true,Frames::Jpeg,out.clone(),12,30,None,None,vec![]).unwrap();
            for _ in 0..12 { render.push(&frame).unwrap(); }
            render.finish().unwrap();
            let probe=video::command("ffprobe").args(["-v","error","-show_entries","stream=codec_name","-of","csv=p=0"]).arg(out).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&probe.stdout).trim(),want);
        }
        let src=dir.path().join("input.mp4");
        assert!(video::ffmpeg().args(["-f","lavfi","-i","testsrc2=size=160x90:rate=30:duration=3","-c:v","libx264","-bf","0","-g","30"]).arg(&src).status().unwrap().success());
        let out=dir.path().join("cut.mp4");
        assert!(copy_cuts(src.clone(),out.clone(),vec![[0.5,1.]]).unwrap_err().contains("keyframes"));
        copy_cuts(src.clone(),out.clone(),vec![[2.,1.],[0.,1.]]).unwrap();
        assert!((video::probe(out.clone()).unwrap().duration-2.).abs()<0.05);
        let second=dir.path().join("second source.mp4");
        std::fs::copy(&src,&second).unwrap();
        join_cuts(vec![src.clone(),second],dir.path().join("joined.mp4"),vec![[1.,1.],[0.,1.]]).unwrap();
        assert!(join_cuts(vec![src.clone(),dir.path().join("out.mov")],dir.path().join("mixed.mp4"),vec![[0.,1.],[0.,0.3]]).is_err());
        assert!(copy_cuts(src,out,vec![[0.,1.]]).is_err());
    }

    #[test]
    fn a_master_is_in_the_exported_file() {
        let dir = tempfile::tempdir().unwrap();
        let (tone, out) = (dir.path().join("tone.wav"), dir.path().join("out.mp4"));
        let made = |args: &[&str]| video::ffmpeg().args(["-f", "lavfi", "-i"]).args(args).output().unwrap();
        assert!(made(&["sine=frequency=500:duration=4", tone.to_str().unwrap()]).status.success());
        let frame = made(&["color=c=white:size=160x90", "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-"]).stdout;
        let sound: Sound = serde_json::from_value(serde_json::json!({ "path": tone, "start": 0, "sourceStart": 0, "length": 4, "gain": 0.2, "fadeIn": 0, "fadeOut": 0, "rate": 1, "enhance": false, "duck": [] })).unwrap();
        let master: Master = serde_json::from_value(serde_json::json!({ "loudness": -16, "even": 40, "small": 40 })).unwrap();
        let range = dir.path().join("range.mp4");
        let mut excerpt=begin_with("h264",1.5,true,Frames::Jpeg,range.clone(),30,30,None,None,vec![sound.clone()]).unwrap();
        for _ in 0..30 { excerpt.push(&frame).unwrap(); }
        excerpt.finish().unwrap();
        assert!((video::probe(range).unwrap().duration-1.).abs()<0.05);
        let finished = crate::edit_master::mastered(vec![sound.clone()], 4., master, &crate::edit_master::Stop::default()).unwrap().map(Arc::new);
        let mut render = begin_with("h264", 0., false, Frames::Jpeg, out.clone(), 120, 30, Some(-23.), finished, vec![sound]).unwrap();
        for _ in 0..120 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();
        let loud = crate::edit_assets::measure_loudness(&out, 0., 4.).unwrap().unwrap();
        assert!((loud + 16.).abs() < 0.7, "{loud}");
    }

    #[test]
    fn encode_mix_and_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.mp4");
        let tone = dir.path().join("tone.wav");
        assert!(video::ffmpeg()
            .args(["-f", "lavfi", "-i", "sine=frequency=830:duration=1"])
            .arg(&tone)
            .status()
            .unwrap()
            .success());
        let frame = |color: &str| {
            video::ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    &format!("color=c={color}:size=160x90"),
                    "-frames:v",
                    "1",
                    "-c:v",
                    "mjpeg",
                    "-f",
                    "image2pipe",
                    "-",
                ])
                .output()
                .unwrap()
                .stdout
        };
        let white = frame("white");
        let black = frame("black");
        let sound = Sound {
            path: tone,
            start: 0.5,
            source_start: 0.,
            length: 0.5,
            gain: 1.,
            fade_in: 0.,
            fade_out: 0.1,
            rate: 1., reverse: false,
            enhance: false, studio: false, noise: 10.,
            repeats: 0,
            duck: vec![[0.25, 0.4]],
            duck_level: 0.251189,
            duck_fade: 0.2,
            levels: Vec::new(), speeds: Vec::new(),
        };
        let mut second = sound.clone();
        second.start = 0.75;
        second.length = 0.25;
        second.enhance = true;
        second.rate = 1.5;
        let mut encoder = begin(path.clone(), 30, vec![sound, second]).unwrap();
        for n in 0..30 {
            encoder.push(if n == 15 { &white } else { &black }).unwrap();
        }
        encoder.finish().unwrap();
        assert!(begin(path.clone(), 1, vec![]).is_err());
        let decoded = |args: &[&str]| {
            video::ffmpeg()
                .arg("-i")
                .arg(&path)
                .args(args)
                .output()
                .unwrap()
                .stdout
        };
        let pixels = decoded(&[
            "-vf",
            "scale=1:1",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "-",
        ]);
        assert_eq!(pixels.len(), 30);
        assert!(pixels[15] > 200 && pixels[14] < 20);
        let pcm = decoded(&["-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "-"]);
        let onset = pcm
            .chunks_exact(2)
            .position(|s| i16::from_le_bytes([s[0], s[1]]).abs() > 500)
            .unwrap();
        assert!(onset.abs_diff(24000) < 1600);

        // The music starts near the end of the file and continues across the seam.
        let looped = dir.path().join("looped.mp4");
        let music = Sound {
            path: dir.path().join("tone.wav"),
            start: 0., source_start: 0.8, length: 1., gain: 1.,
            fade_in: 0., fade_out: 0., rate: 1., reverse: false, enhance: false, studio: false, noise: 10., repeats: 1, duck: vec![], duck_level: 0.251189, duck_fade: 0.2,
 levels: Vec::new(), speeds: Vec::new(),
        };
        let mut session = begin(looped.clone(), 30, vec![music]).unwrap();
        for _ in 0..30 {
            session.push(&black).unwrap();
        }
        session.finish().unwrap();
        let pcm = video::ffmpeg().arg("-i").arg(looped)
            .args(["-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "-"])
            .output().unwrap().stdout;
        assert!(pcm.chunks_exact(2).skip(36000).any(|s| i16::from_le_bytes([s[0], s[1]]).abs() > 500));
        let other = dir.path().join("cancel.mp4");
        let mut session = begin(other.clone(), 30, vec![]).unwrap();
        session.push(&black).unwrap();
        drop(session);
        assert!(!other.exists());
        let mut silent = begin(other.clone(), 3, vec![]).unwrap();
        for _ in 0..3 {
            silent.push(&white).unwrap()
        }
        silent.finish().unwrap();
        assert!(!video::audio_stream(&other, None).unwrap());
        let invalid = dir.path().join("invalid.mp4");
        let mut bad = begin(invalid.clone(), 2, vec![]).unwrap();
        assert!(bad.push(b"unknown").is_err());
        assert!(bad.finish().is_err());
        assert!(!invalid.exists());
    }

    /// A clip split in two gives two sounds from one file. They once shared a single
    /// ffmpeg input, which made the encode crawl for minutes after the last frame.
    #[test]
    fn two_sounds_from_one_file_finish_quickly() {
        let dir = tempfile::tempdir().unwrap();
        let tone = dir.path().join("tone.wav");
        assert!(video::ffmpeg()
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=10"])
            .arg(&tone)
            .status()
            .unwrap()
            .success());
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=black:size=1920x1080",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let part = |start: f64, source: f64, length: f64| Sound {
            path: tone.clone(),
            start,
            source_start: source,
            length,
            gain: 1.,
            fade_in: 0.,
            fade_out: 0.,
            rate: 1., reverse: false,
            enhance: false, studio: false, noise: 10.,
            repeats: 0,
            duck: vec![],
            duck_level: 0.251189,
            duck_fade: 0.2,
            levels: Vec::new(), speeds: Vec::new(),
        };
        let path = dir.path().join("split.mp4");
        let mut render = begin(path.clone(), 202, vec![part(0., 0., 1.8), part(1.8, 1.8, 4.93)]).unwrap();
        for _ in 0..202 {
            render.push(&frame).unwrap();
        }
        let (done, wait) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = done.send(render.finish());
        });
        let result = wait
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("the encode did not finish in a minute");
        result.unwrap();
        assert!(path.exists());
    }

    /// An edit with hundreds of cuts once made a command longer than Windows allows.
    #[test]
    fn hundreds_of_sounds_are_mixed_in_their_places() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("a folder with quite a long name, as real ones often have, to fill the command".repeat(2));
        std::fs::create_dir(&folder).unwrap();
        let tone = folder.join("tone.wav");
        assert!(video::ffmpeg().args(["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]).arg(&tone).status().unwrap().success());
        let frame = video::ffmpeg()
            .args(["-f", "lavfi", "-i", "color=c=black:size=160x90", "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-"])
            .output().unwrap().stdout;
        // Four hundred 10 ms sounds, one every 25 ms, all in the first and last quarter.
        let sounds: Vec<Sound> = (0..400).map(|at| Sound {
            path: tone.clone(),
            start: if at < 200 { at as f64 * 0.025 } else { 10. + at as f64 * 0.025 },
            source_start: 0.1, length: 0.01, gain: 1., fade_in: 0., fade_out: 0., rate: 1., reverse: false,
            enhance: false, studio: false, noise: 10., repeats: 0, duck: vec![], duck_level: 0.251189, duck_fade: 0.2,
 levels: Vec::new(), speeds: Vec::new(),
        }).collect();
        let path = dir.path().join("many.mp4");
        let mut render = begin(path.clone(), 600, sounds).unwrap();
        for _ in 0..600 { render.push(&frame).unwrap(); }
        render.finish().unwrap();
        let pcm = video::ffmpeg().arg("-i").arg(&path)
            .args(["-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "-"]).output().unwrap().stdout;
        let loud = |from: f64, to: f64| pcm.chunks_exact(2).skip((from * 48000.) as usize).take(((to - from) * 48000.) as usize)
            .any(|s| i16::from_le_bytes([s[0], s[1]]).abs() > 500);
        assert!(loud(0., 0.05) && loud(4.9, 5.0) && loud(15.0, 15.05) && loud(19.9, 20.0));
        assert!(!loud(5.2, 14.8), "the gap in the middle stays silent");
    }

    #[cfg(windows)]
    #[test]
    fn a_finished_file_is_not_marked_temporary() {
        use std::os::windows::fs::MetadataExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kept.mp4");
        let frame = video::ffmpeg()
            .args(["-f", "lavfi", "-i", "color=c=black:size=160x90", "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-"])
            .output().unwrap().stdout;
        let mut render = begin(path.clone(), 3, vec![]).unwrap();
        for _ in 0..3 { render.push(&frame).unwrap(); }
        render.finish().unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().file_attributes() & 0x100, 0);
    }

    /// E12 — what the person saw in the preview is what the file holds. The
    /// preview and the export paint with the same code, so what is checked here
    /// is that encoding does not move the picture: a known inset comes back
    /// where it was put, at the size it was put.
    #[test]
    fn the_encoded_picture_keeps_its_geometry() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("inset.mp4");
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=red:size=160x90",
                "-vf", "drawbox=x=20:y=10:w=40:h=20:color=blue@1:t=fill",
                "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "2", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let mut render = begin(path.clone(), 10, vec![]).unwrap();
        for _ in 0..10 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();

        let raw = video::ffmpeg()
            .arg("-i")
            .arg(&path)
            .args(["-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
            .output()
            .unwrap()
            .stdout;
        assert_eq!(raw.len(), 160 * 90 * 3, "the encoded frame changed size");
        let at = |x: usize, y: usize| {
            let i = (y * 160 + x) * 3;
            (raw[i] as i32, raw[i + 1] as i32, raw[i + 2] as i32)
        };
        // Inside the box, and well outside it. Lossy encoding moves the numbers
        // a little, so the check is which channel dominates, not an exact value.
        let (r, _, b) = at(40, 20);
        assert!(b > 150 && r < 90, "the inset was not blue: {:?}", at(40, 20));
        let (r, _, b) = at(140, 75);
        assert!(r > 150 && b < 90, "the background was not red: {:?}", at(140, 75));
        // And the edge is where it was drawn, not a few pixels adrift.
        assert!(at(18, 20).0 > 150, "the box leaked to the left: {:?}", at(18, 20));
        assert!(at(62, 20).0 > 150, "the box leaked to the right: {:?}", at(62, 20));
    }

    /// E09 — a stopped or broken export must leave the folder as it found it.
    /// The half-written file lives beside the destination, so a leftover would
    /// sit in the person's own folder.
    #[test]
    fn a_stopped_export_leaves_no_file_behind() {
        let dir = tempfile::tempdir().unwrap();
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=green:size=64x36",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let leftovers = || {
            std::fs::read_dir(dir.path())
                .unwrap()
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
        };

        // Cancelled part way through.
        let stopped = dir.path().join("stopped.mp4");
        let mut render = begin(stopped.clone(), 30, vec![]).unwrap();
        for _ in 0..5 {
            render.push(&frame).unwrap();
        }
        drop(render);
        assert!(!stopped.exists());
        assert_eq!(leftovers(), Vec::<String>::new(), "a temporary file was left in the folder");

        // Promised more frames than were sent.
        let short = dir.path().join("short.mp4");
        let mut render = begin(short.clone(), 30, vec![]).unwrap();
        render.push(&frame).unwrap();
        assert!(render.finish().is_err());
        assert!(!short.exists());
        assert_eq!(leftovers(), Vec::<String>::new());

        // More frames than were promised: refused rather than silently dropped.
        let over = dir.path().join("over.mp4");
        let mut render = begin(over.clone(), 2, vec![]).unwrap();
        render.push(&frame).unwrap();
        render.push(&frame).unwrap();
        assert!(render.push(&frame).is_err());
        drop(render);
        assert!(!over.exists());
        assert_eq!(leftovers(), Vec::<String>::new());

        // Nowhere to write: said plainly, before any work starts.
        let missing = dir.path().join("no such folder").join("out.mp4");
        assert!(begin(missing, 10, vec![]).is_err());
        assert_eq!(leftovers(), Vec::<String>::new());
    }

    /// E09 — an export never replaces a file that is already there, and an
    /// encoder that dies part way (a full disk ends it the same way) is reported
    /// and leaves nothing in the person's folder. A real full disk is not made
    /// here; killing the encoder is the same failure seen from this side.
    #[test]
    fn an_existing_file_survives_and_a_dead_encoder_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=green:size=64x36",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;

        let taken = dir.path().join("taken.mp4");
        std::fs::write(&taken, b"the person's own file").unwrap();
        assert!(begin(taken.clone(), 3, vec![]).is_err(), "an existing destination was accepted");
        assert_eq!(std::fs::read(&taken).unwrap(), b"the person's own file");

        let dead = dir.path().join("dead.mp4");
        let mut render = begin(dead.clone(), 60, vec![]).unwrap();
        render.push(&frame).unwrap();
        render.child.kill().unwrap();
        render.child.wait().unwrap();
        let mut failed = false;
        for _ in 0..59 {
            if render.push(&frame).is_err() {
                failed = true;
                break;
            }
        }
        if failed {
            drop(render);
        } else {
            assert!(render.finish().is_err(), "a dead encoder went unreported");
        }
        assert!(!dead.exists());
        let names: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["taken.mp4".to_string()]);
    }

    /// E12 — the level the preview plays is the level the file holds. The
    /// preview multiplies by `mixLevel`: unity, then 0.251189 inside a ducking
    /// region. Here a steady tone is exported with half a second ducked, and the
    /// decoded loudness of the two halves must keep that ratio.
    #[test]
    fn the_exported_level_follows_the_ducking_the_preview_plays() {
        let dir = tempfile::tempdir().unwrap();
        let tone = dir.path().join("tone.wav");
        assert!(video::ffmpeg()
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=2"])
            .arg(&tone)
            .status()
            .unwrap()
            .success());
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=gray:size=64x36",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let out = dir.path().join("ducked.mp4");
        let sound = Sound {
            path: tone,
            start: 0.,
            source_start: 0.,
            length: 2.,
            gain: 1.,
            fade_in: 0.,
            fade_out: 0.,
            rate: 1., reverse: false,
            enhance: false, studio: false, noise: 10.,
            repeats: 0,
            duck: vec![[1., 2.]],
            duck_level: 0.251189,
            duck_fade: 0.2,
            levels: Vec::new(), speeds: Vec::new(),
        };
        let mut render = begin(out.clone(), 60, vec![sound]).unwrap();
        for _ in 0..60 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();
        let pcm = video::ffmpeg()
            .arg("-i")
            .arg(&out)
            .args(["-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "-"])
            .output()
            .unwrap()
            .stdout;
        let samples: Vec<f64> = pcm
            .chunks_exact(2)
            .map(|s| i16::from_le_bytes([s[0], s[1]]) as f64)
            .collect();
        let rms = |from: f64, to: f64| {
            // Stay clear of the ramp at the boundary and of encoder padding.
            let slice = &samples[(from * 48000.) as usize..(to * 48000.) as usize];
            (slice.iter().map(|v| v * v).sum::<f64>() / slice.len() as f64).sqrt()
        };
        let open = rms(0.2, 0.9);
        let ducked = rms(1.2, 1.9);
        assert!(open > 800., "the open half is too quiet: {open}");
        let ratio = ducked / open;
        assert!(
            (ratio - 0.251189).abs() < 0.03,
            "ducking changed the level by {ratio}, the preview plays 0.251189"
        );
    }

    /// A 60 fps export holds as many frames as were promised and lasts as long as
    /// the edit does, and an unsupported rate is refused before anything is made.
    #[test]
    fn a_sixty_frame_export_keeps_its_length() {
        let dir = tempfile::tempdir().unwrap();
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=gray:size=64x36",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let out = dir.path().join("sixty.mp4");
        let mut render = begin_at(out.clone(), 60, 60, None, vec![]).unwrap();
        for _ in 0..60 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();
        let info = video::probe(out.clone()).unwrap();
        assert!((info.duration - 1.0).abs() < 0.05, "lasted {}", info.duration);
        assert!(begin_at(dir.path().join("odd.mp4"), 10, 29, None, vec![]).is_err());
    }

    /// A long talk gives hundreds of speech regions. The volume expression for all of
    /// them must still be accepted by FFmpeg and the export must finish.
    #[test]
    fn four_hundred_ducking_regions_still_export() {
        let dir = tempfile::tempdir().unwrap();
        let tone = dir.path().join("tone.wav");
        assert!(video::ffmpeg()
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=2"])
            .arg(&tone)
            .status()
            .unwrap()
            .success());
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=gray:size=64x36",
                "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let out = dir.path().join("many.mp4");
        let regions: Vec<[f64; 2]> = (0..400).map(|k| [k as f64 * 0.005, k as f64 * 0.005 + 0.002]).collect();
        let sound = Sound {
            path: tone,
            start: 0.,
            source_start: 0.,
            length: 2.,
            gain: 1.,
            fade_in: 0.,
            fade_out: 0.,
            rate: 1., reverse: false,
            enhance: false, studio: false, noise: 10.,
            repeats: 0,
            duck: regions,
            duck_level: 0.251189,
            duck_fade: 0.2,
            levels: Vec::new(), speeds: Vec::new(),
        };
        let mut render = begin(out.clone(), 60, vec![sound]).unwrap();
        for _ in 0..60 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();
        assert!(out.metadata().unwrap().len() > 1000);
    }

    /// E12 — a half-transparent layer keeps its blend through encoding, so an
    /// alpha edge that looks right in the preview is not hardened or lost.
    #[test]
    fn a_half_transparent_layer_keeps_its_blend_through_encoding() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("blend.mp4");
        let frame = video::ffmpeg()
            .args([
                "-f", "lavfi", "-i", "color=c=red:size=160x90",
                "-f", "lavfi", "-i", "color=c=blue:size=160x90",
                "-filter_complex", "[0][1]blend=all_expr=if(lt(X\\,W/2)\\,(A+B)/2\\,A)",
                "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "2", "-f", "image2pipe", "-",
            ])
            .output()
            .unwrap()
            .stdout;
        let mut render = begin(path.clone(), 10, vec![]).unwrap();
        for _ in 0..10 {
            render.push(&frame).unwrap();
        }
        render.finish().unwrap();
        let raw = video::ffmpeg()
            .arg("-i")
            .arg(&path)
            .args(["-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
            .output()
            .unwrap()
            .stdout;
        let at = |x: usize, y: usize| {
            let i = (y * 160 + x) * 3;
            (raw[i] as i32, raw[i + 2] as i32)
        };
        // Half red, half blue: both channels sit near the middle, neither near an extreme.
        let (r, b) = at(40, 45);
        assert!((100..160).contains(&r) && (100..160).contains(&b), "the blend was lost: {r},{b}");
        let (r, b) = at(120, 45);
        assert!(r > 200 && b < 60, "the uncovered side changed: {r},{b}");
    }

    #[test]
    fn encoded_video_is_copied_and_both_ways_describe_hd_colour() {
        let dir = tempfile::tempdir().unwrap();
        let encode = |codec: &[&str]| {
            video::ffmpeg()
                .args(["-f", "lavfi", "-i", "color=c=white:size=320x180:rate=30", "-frames:v", "30"])
                .args(codec)
                .arg("-")
                .output()
                .unwrap()
                .stdout
        };
        // Described as full range, as the webview's encoder does.
        let stream = encode(&["-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuvj420p", "-f", "h264"]);
        let white = encode(&["-c:v", "mjpeg", "-frames:v", "1", "-f", "image2pipe"]);

        let copied = dir.path().join("copied.mp4");
        let mut render = begin_with("h264", 0., false, Frames::H264, copied.clone(), 30, 30, None, None, vec![]).unwrap();
        assert!(render.push_run(&white, 1).is_err(), "a picture was taken for encoded video");
        assert!(render.push_run(&stream, 0).is_err());
        assert!(render.push_run(&stream, 31).is_err(), "more frames than the edit has were accepted");
        render.push_run(&stream, 30).unwrap();
        render.finish().unwrap();

        let drawn = dir.path().join("drawn.mp4");
        let mut render = begin(drawn.clone(), 30, vec![]).unwrap();
        for _ in 0..30 { render.push(&white).unwrap(); }
        render.finish().unwrap();

        for path in [&copied, &drawn] {
            let info = video::command("ffprobe")
                .args(["-v", "error", "-count_packets", "-select_streams", "v:0"])
                .args(["-show_entries", "stream=color_range,color_space,color_transfer,nb_read_packets", "-of", "default=nw=1"])
                .arg(path)
                .output()
                .unwrap();
            let info = String::from_utf8_lossy(&info.stdout).into_owned();
            for wanted in ["color_range=tv", "color_space=bt709", "color_transfer=bt709", "nb_read_packets=30"] {
                assert!(info.contains(wanted), "{wanted} missing from {info}");
            }
        }
        let level = video::ffmpeg()
            .arg("-i").arg(&drawn)
            .args(["-frames:v", "1", "-vf", "extractplanes=y", "-f", "rawvideo", "-"])
            .output().unwrap().stdout[0];
        assert!((233..=237).contains(&level), "white came out at {level}");
    }
}

#[tauri::command]
pub async fn copy_edit_cuts(app: tauri::AppHandle, source: PathBuf, paths: Option<Vec<PathBuf>>, destination: PathBuf, cuts: Vec<[f64;2]>) -> Result<(),String> {
    if cuts.is_empty() || cuts.len()>2000 {return Err("Choose up to 2,000 cuts.".into());}
    let paths=paths.unwrap_or_else(||vec![source;cuts.len()]);
    if paths.len()!=cuts.len() || paths.iter().any(|path|!app.asset_protocol_scope().is_allowed(path)) {
        return Err("Relink the source before exporting.".into());
    }
    video::background(move || join_cuts(paths,destination,cuts)).await
}

#[cfg(test)]
fn copy_cuts(source:PathBuf,destination:PathBuf,cuts:Vec<[f64;2]>) -> Result<(),String>{
    join_cuts(vec![source;cuts.len()],destination,cuts)
}

fn join_cuts(paths:Vec<PathBuf>,destination:PathBuf,cuts:Vec<[f64;2]>) -> Result<(),String>{
    let mut durations=HashMap::new();
    let mut profile=None;
    let mut list=NamedTempFile::new().map_err(|e|e.to_string())?;
    if !destination.is_absolute() || destination.exists() || !destination.extension().is_some_and(|s|s.eq_ignore_ascii_case("mp4")){
        return Err("Choose a new MP4 file.".into());
    }
    for source in &paths {
        if durations.contains_key(source){continue;}
        if !source.is_absolute() || !source.is_file(){return Err("Relink missing footage.".into());}
        let info=video::probe(source.clone())?;
        durations.insert(source,info.duration);
        if paths.iter().any(|p|p!=&paths[0]) {
            let output=video::command("ffprobe").args(["-v","error","-protocol_whitelist","file",
                "-show_entries","stream=codec_type,codec_name,profile,level,width,height,pix_fmt,time_base,sample_aspect_ratio,color_space,color_range,sample_rate,channels,channel_layout,extradata_hash:stream_side_data=rotation",
                "-show_data_hash","sha256","-of","json"]).arg(source).output().map_err(|e|e.to_string())?;
            if !output.status.success() || profile.as_ref().is_some_and(|expected|expected!=&output.stdout) {
                return Err("The recordings use different stream settings. Choose H.264 to combine them.".into());
            }
            profile=Some(output.stdout);
        }
        let cuts:Vec<_>=paths.iter().zip(&cuts).filter(|(p,_)|*p==source).map(|(_,cut)|*cut).collect();
    // FFmpeg's concat demuxer seeks back to a keyframe. Reject an imprecise cut
    // before that can silently include frames the editor trimmed away.
    if cuts.iter().any(|cut|cut[0]>0.) {
        use std::io::{BufRead,BufReader};
        let mut probe=video::command("ffprobe").args(["-v","error","-protocol_whitelist","file",
            "-select_streams","v:0","-show_packets","-show_entries","packet=pts_time,flags","-of","csv=p=0"])
            .arg(&source).stdout(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
        let mut wanted=std::collections::HashSet::new();
        for [start,_] in &cuts {
            if *start>0. { wanted.insert((start*1000.).round() as i64); }
        }
        let reader=BufReader::new(probe.stdout.take().ok_or("Cannot check keyframes.")?);
        for line in reader.lines().map_while(Result::ok) {
            let mut fields=line.split(',');
            if let (Some(time),Some(flags))=(fields.next(),fields.next()) {
                if flags.contains('K') {
                    if let Ok(seconds)=time.parse::<f64>() {
                        wanted.remove(&((seconds*1000.).round() as i64));
                    }
                }
            }
        }
        if !probe.wait().map_err(|e|e.to_string())?.success() || !wanted.is_empty() {
            return Err("A cut starts between keyframes. Choose H.264 to keep these exact cuts.".into());
        }
    }
    }
    let mut total=0.;
    for (source,[start,length]) in paths.iter().zip(cuts){
        let path=source.to_str().ok_or("Unsupported source path.")?;
        if path.contains(['\r','\n']) {return Err("Rename the source file.".into());}
        let path=path.replace('\\',"/").replace('\'',"'\\''");
        if !start.is_finite() || !length.is_finite() || start<0. || length<=0. || start+length>durations[source]+0.001 {
            return Err("A cut is outside the recording.".into());
        }
        total+=length;
        writeln!(list,"file '{path}'\ninpoint {start:.6}\noutpoint {:.6}\nduration {length:.6}",start+length).map_err(|e|e.to_string())?;
    }
    if total>86400. {return Err("Choose at most 24 hours.".into());}
    let file=tempfile::Builder::new().suffix(".mp4").tempfile_in(destination.parent().ok_or("Missing folder")?).map_err(|e|e.to_string())?;
    let result=video::ffmpeg().args(["-protocol_whitelist","file","-f","concat","-safe","0","-i"]).arg(list.path())
        .args(["-map","0:v:0","-map","0:a:0?","-c","copy","-movflags","+faststart"]).arg(file.path()).status().map_err(|e|e.to_string())?;
    if !result.success() || (video::probe(file.path().to_owned())?.duration-total).abs()>0.1 {
        return Err("These cuts need re-encoding. Choose H.264 or trim at keyframes.".into());
    }
    file.persist_noclobber(destination).map(drop).map_err(|e|e.error.to_string())
}
