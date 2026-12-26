use crate::clip_color::{grade, source_matrix, ColorStep, Grade};
use crate::{
    bookends::{self, Assembly, AssetCache, Bookends},
    caption_overlay::{CaptionOverlays, Overlay},
    export_batch::{self, Update},
};
use crate::streams::{Growth, Streams};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const MIN_CLIP: f64 = 0.05;
const MAX_CLIPS: usize = 100;
const EXTENSIONS: &[&str] = &[
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "mts", "m2ts", "wmv", "mpg", "mpeg", "ts", "3gp",
];

pub(crate) type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct PreviewFiles(Mutex<PreviewState>);

#[derive(Default)]
struct PreviewState {
    source: Option<PathBuf>,
    frame_rate: f64,
    request: u64,
    folder: Option<tempfile::TempDir>,
    sequence: Option<(String, Arc<AtomicBool>)>,
    sequence_folder: Option<tempfile::TempDir>,
}

#[derive(Default)]
pub struct Exports {
    batch: Mutex<Option<ActiveExport>>,
    encoders: EncoderCache,
    folder: Mutex<Option<PathBuf>>,
}

type EncoderCache = Mutex<HashMap<(Quality, Format), Vec<&'static [&'static str]>>>;

const EXPORT_CANCELED: &str = "Export canceled.";

/// The export that is running: one stop switch for the whole batch, and one per
/// clip so a single clip can be canceled while the others carry on.
struct ActiveExport {
    id: String,
    all: Arc<AtomicBool>,
    units: Arc<Vec<AtomicBool>>,
}

/// Switches and hooks for one run of the batch encoder.
struct ExportControl<'a> {
    /// One stop switch per clip (see `ActiveExport`).
    units: &'a [AtomicBool],
    /// When set, every clip is written as a fragmented MP4 that can be uploaded
    /// while it is being made, and this is told about each one as it starts.
    stream: Option<&'a (dyn Fn(usize, Arc<Growth>) + Sync)>,
}

impl Default for ExportControl<'_> {
    fn default() -> Self {
        Self {
            units: &[],
            stream: None,
        }
    }
}

struct ExportJob<'a>(&'a Mutex<Option<ActiveExport>>);

impl Drop for ExportJob<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0.lock() {
            *active = None;
        }
    }
}

fn check_export(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err(EXPORT_CANCELED.into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    bytes: u64,
    #[serde(skip)]
    pub(crate) frame_rate: f64,
    path: PathBuf,
    name: String,
    pub(crate) duration: f64,
    pub(crate) width: u64,
    pub(crate) height: u64,
    linked: bool,
    partial: bool,
}

#[derive(Clone, Copy, Deserialize)]
pub struct Clip {
    pub(crate) start: f64,
    pub(crate) end: f64,
}

#[derive(Deserialize)]
pub struct ExportClip {
    #[serde(flatten)]
    range: Clip,
    title: Option<String>,
    captions: Option<crate::caption_render::CaptionTrack>,
    #[serde(rename = "captionOverlay")]
    overlay_id: Option<String>,
    #[serde(skip)]
    overlay: Option<Overlay>,
    #[serde(rename = "designOverlay")]
    design_overlay_id: Option<String>,
    #[serde(skip)]
    design_overlay: Option<Arc<Overlay>>,
    music: Option<MusicSettings>,
    #[serde(default)]
    bookends: Bookends,
    /// Kept source ranges when the video has ripple deletes. They are joined
    /// into one continuous main video before the rest of the export chain runs.
    #[serde(default)]
    segments: Option<Vec<Clip>>,
    /// Playback speed, 2 being twice as fast. Missing or unusable means normal speed.
    #[serde(default)]
    rate: Option<f64>,
    /// The clip's colour, as the steps its preview filter is made of. Empty means as filmed.
    #[serde(default)]
    color: Vec<ColorStep>,
}

const MIN_RATE: f64 = 0.25;
const MAX_RATE: f64 = 4.0;

/// The speed a clip is exported at; anything the app could not have sent is treated as normal.
fn export_rate(rate: Option<f64>) -> f64 {
    match rate {
        Some(rate) if rate.is_finite() && (MIN_RATE..=MAX_RATE).contains(&rate) => rate,
        _ => 1.0,
    }
}

/// `atempo` only takes 0.5 to 2 in one step, so a bigger change is made in several.
fn atempo_chain(rate: f64) -> String {
    let mut steps = Vec::new();
    let mut left = rate;
    while left > 2.0 + 1e-9 {
        steps.push("atempo=2".to_owned());
        left /= 2.0;
    }
    while left < 0.5 - 1e-9 {
        steps.push("atempo=0.5".to_owned());
        left *= 2.0;
    }
    steps.push(format!("atempo={left:.6}"));
    steps.join(",")
}

/// A frame rate FFmpeg printed, such as `30000/1001`, kept between 24 and 60 so a sped-up or slowed
/// clip keeps the smoothness of its source without going out of what phones play.
fn parse_frame_rate(text: &str) -> f64 {
    let text = text.trim();
    let value = match text.split_once('/') {
        Some((top, bottom)) => match (top.parse::<f64>(), bottom.parse::<f64>()) {
            (Ok(top), Ok(bottom)) if bottom > 0.0 => top / bottom,
            _ => 0.0,
        },
        None => text.parse::<f64>().unwrap_or(0.0),
    };
    if value.is_finite() && value > 0.0 {
        value.clamp(24.0, 60.0)
    } else {
        30.0
    }
}

/// How the source stores colour (see `clip_color::source_matrix`).
fn source_color_matrix(path: &Path) -> &'static str {
    let probe = output(
        command("ffprobe")
            .args(["-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0"])
            .args(["-show_entries", "stream=height,color_space", "-of", "json"])
            .arg(path),
        "ffprobe",
        "Could not read the video's colors",
    );
    let info = probe.ok().and_then(|probe| serde_json::from_slice::<serde_json::Value>(&probe.stdout).ok()).unwrap_or_default();
    let stream = &info["streams"][0];
    source_matrix(stream["color_space"].as_str().unwrap_or_default(), stream["height"].as_u64().unwrap_or(1080))
}

fn source_frame_rate(path: &Path) -> f64 {
    output(
        command("ffprobe")
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=avg_frame_rate",
                "-of",
                "csv=p=0",
            ])
            .arg(path),
        "ffprobe",
        "Could not read the frame rate",
    )
    .map_or(30.0, |probe| parse_frame_rate(&String::from_utf8_lossy(&probe.stdout)))
}

#[derive(Clone, Copy, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Portrait,
    Landscape,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Framing {
    Fill,
    Fit,
}

#[derive(Clone, Copy, Deserialize)]
pub struct FramePosition {
    pub(crate) x: u8,
    pub(crate) y: u8,
}

#[derive(Clone, Copy, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Quality {
    Compact,
    Compatible,
    Lossless,
}

impl Quality {
    fn args(self) -> &'static [&'static str] {
        match self {
            Self::Compact => &[
                "-c:v",
                "libx265",
                "-preset",
                "veryfast",
                "-crf",
                "24",
                "-tag:v",
                "hvc1",
                "-x265-params",
                "pools=2:frame-threads=1:log-level=error",
            ],
            Self::Compatible => &["-c:v", "libx264", "-preset", "veryfast", "-crf", "19"],
            Self::Lossless => &["-c:v", "libx264", "-preset", "fast", "-qp", "0"],
        }
    }

    fn hardware_candidates(self) -> &'static [&'static [&'static str]] {
        match self {
            Self::Compact => &[
                &[
                    "-c:v",
                    "hevc_nvenc",
                    "-preset",
                    "p5",
                    "-rc",
                    "vbr",
                    "-cq",
                    "24",
                    "-b:v",
                    "0",
                    "-tag:v",
                    "hvc1",
                ],
                &[
                    "-c:v",
                    "hevc_qsv",
                    "-preset",
                    "medium",
                    "-global_quality",
                    "24",
                    "-tag:v",
                    "hvc1",
                ],
                &["-c:v", "hevc_videotoolbox", "-q:v", "60", "-tag:v", "hvc1"],
                &[
                    "-c:v", "hevc_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "22",
                    "-qp_p", "24", "-tag:v", "hvc1",
                ],
                &[
                    "-c:v",
                    "hevc_mf",
                    "-hw_encoding",
                    "1",
                    "-rate_control",
                    "quality",
                    "-quality",
                    "80",
                    "-tag:v",
                    "hvc1",
                ],
            ],
            Self::Compatible => &[
                &[
                    "-c:v",
                    "h264_nvenc",
                    "-preset",
                    "p5",
                    "-rc",
                    "vbr",
                    "-cq",
                    "19",
                    "-b:v",
                    "0",
                ],
                &[
                    "-c:v",
                    "h264_qsv",
                    "-preset",
                    "medium",
                    "-global_quality",
                    "19",
                ],
                // Quality by number works on Apple Silicon. An Intel Mac refuses it and uses the processor.
                &["-c:v", "h264_videotoolbox", "-q:v", "68"],
                &[
                    "-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "17",
                    "-qp_p", "19",
                ],
                &[
                    "-c:v",
                    "h264_mf",
                    "-hw_encoding",
                    "1",
                    "-rate_control",
                    "quality",
                    "-quality",
                    "85",
                ],
            ],
            Self::Lossless => &[&["-c:v", "h264_nvenc", "-preset", "p4", "-tune", "lossless"]],
        }
    }
}

fn encoder_pixel_format(encoder: &str) -> &'static str {
    if encoder.ends_with("_mf") {
        "nv12"
    } else {
        "yuv420p"
    }
}

fn available_hardware_encoders(quality: Quality, format: Format) -> Vec<&'static [&'static str]> {
    let size = match format {
        Format::Portrait => "testsrc2=s=1080x1920:r=30",
        Format::Landscape => "testsrc2=s=1920x1080:r=30",
    };
    let candidates = quality.hardware_candidates();
    // Each candidate is a different vendor's encoder (NVENC, Quick Sync, AMF,
    // Media Foundation), so probing them side by side opens one session per
    // device and takes as long as the slowest probe instead of the sum of all.
    // Results stay in the candidates' priority order.
    let usable: Vec<bool> = std::thread::scope(|scope| {
        let probes: Vec<_> = candidates
            .iter()
            .map(|args| scope.spawn(move || encoder_works(args, size)))
            .collect();
        probes
            .into_iter()
            .map(|probe| probe.join().unwrap_or(false))
            .collect()
    });
    candidates
        .iter()
        .copied()
        .zip(usable)
        .filter_map(|(args, works)| works.then_some(args))
        .collect()
}

/// Whether FFmpeg can encode a few test frames with this encoder on this PC.
fn encoder_works(args: &[&str], size: &str) -> bool {
    ffmpeg()
        .args(["-f", "lavfi", "-i", size, "-frames:v", "4"])
        .args(args)
        .args([
            "-pix_fmt",
            encoder_pixel_format(args[1]),
            "-abort_on",
            "empty_output",
            "-f",
            "null",
            "-",
        ])
        .output()
        .is_ok_and(|output| output.status.success())
}

fn encode_with_fallback(
    hardware: &[&'static [&'static str]],
    software: &'static [&'static str],
    mut encode: impl FnMut(&[&str]) -> Result<()>,
) -> Result<&'static str> {
    for &encoder in hardware {
        match encode(encoder) {
            Ok(()) => return Ok(encoder[1]),
            // Stopping is the person's choice, not an encoder problem: don't try another one.
            Err(error) if error == EXPORT_CANCELED => return Err(error),
            Err(_) => {}
        }
    }
    encode(software)?;
    Ok(software[1])
}

#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum ClipExport {
    Encoding { fraction: f64 },
    /// Sent once when a clip starts being written as a streamable file. `id` is
    /// what the uploader asks for to read it while it is still being made.
    Streaming { id: String },
    /// `path` is where the file was written, so it can be published afterwards.
    Saved {
        bytes: u64,
        encoder: &'static str,
        path: String,
    },
    Failed { error: String },
    Canceled,
}

#[derive(Serialize)]
pub struct Progress {
    index: usize,
    #[serde(flatten)]
    state: ClipExport,
}

#[derive(Clone, Copy, Deserialize)]
pub struct ExportOptions {
    format: Format,
    framing: Framing,
    position: FramePosition,
    quality: Quality,
    /// The shorter side of the picture in pixels. Missing means 1080.
    #[serde(default)]
    height: Option<u32>,
    /// Frames per second. Missing keeps the video's own.
    #[serde(default)]
    fps: Option<u32>,
    /// The loudness every clip is brought to, in LUFS. Missing leaves the sound as it is.
    #[serde(default)]
    loudness: Option<f64>,
}

/// The size artwork is drawn at, and the export size unless another is chosen.
const BASE_HEIGHT: u32 = 1080;

impl ExportOptions {
    fn height(&self) -> u32 {
        self.height.unwrap_or(BASE_HEIGHT)
    }

    /// How the file is finished, or why these settings cannot be used.
    fn finish(&self) -> Result<Finish> {
        if ![720, 1080, 1440, 2160].contains(&self.height()) {
            return Err("Choose an export size of 720p, 1080p, 1440p or 4K.".into());
        }
        if self.fps.is_some_and(|fps| ![24, 30, 60].contains(&fps)) {
            return Err("Choose a frame rate of 24, 30 or 60.".into());
        }
        if self.loudness.is_some_and(|target| !(-30.0..=-9.0).contains(&target)) {
            return Err("Choose a loudness between -30 and -9 LUFS.".into());
        }
        Ok(Finish {
            loudness: self.loudness,
            fps: self.fps,
            artwork_scale: f64::from(self.height()) / f64::from(BASE_HEIGHT),
        })
    }
}

/// The last choices about a file, after its picture and sound are put together.
#[derive(Clone, Copy)]
struct Finish {
    /// Evens out the sound to this many LUFS, so clips from quiet and loud parts sound alike.
    loudness: Option<f64>,
    fps: Option<u32>,
    /// Caption and design artwork is drawn for a 1080p frame and sized to the frame by this much.
    artwork_scale: f64,
}

impl Default for Finish {
    fn default() -> Self {
        Self { loudness: None, fps: None, artwork_scale: 1.0 }
    }
}

impl Finish {
    /// Puts artwork over the picture, sized and placed for the exported frame.
    fn overlay(&self, base: &str, input: usize, (x, y): (u32, u32), rest: &str, label: &str) -> String {
        let scale = self.artwork_scale;
        if (scale - 1.0).abs() < 1e-9 {
            return format!("{base}[{input}:v]overlay=x={x}:y={y}:{rest}[{label}]");
        }
        let at = |value: u32| (f64::from(value) * scale).round();
        format!("[{input}:v]scale=iw*{scale:.6}:ih*{scale:.6}[{label}_art];{base}[{label}_art]overlay=x={}:y={}:{rest}[{label}]", at(x), at(y))
    }
}

/// The leveling works at 192 kHz inside, so the sound is brought back to the usual rate after it.
fn loudness_filter(target: f64) -> String {
    format!("loudnorm=I={target:.1}:TP=-1.5:LRA=11,aresample=48000")
}

/// The most times one export opens its source. Windows limits how long a command may be, and
/// every opening repeats the whole path, so a clip with more cuts shares each opening.
const MAX_PART_INPUTS: usize = 64;

pub(crate) fn command(tool: &str) -> Command {
    let executable = std::env::current_exe().expect("Could not locate the MiniVidCut executable");
    let directory = executable
        .parent()
        .expect("Executable has a parent directory");
    // Cargo runs the test executable from a folder below the profile folder
    // (`deps`, or `build/<package>/<hash>/out` with the newer layout), and the
    // build copies the tools into the profile folder itself. A copy in `build` does
    // not count: the app itself never looks there.
    #[cfg(test)]
    let directory = directory
        .ancestors()
        .filter(|folder| folder.file_name().is_none_or(|name| name != "build"))
        .find(|folder| folder.join(format!("{tool}{}", std::env::consts::EXE_SUFFIX)).is_file())
        .expect("The bundled media tools were not found above the test executable");
    let program = directory.join(format!("{tool}{}", std::env::consts::EXE_SUFFIX));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut command = Command::new(program);
        command.creation_flags(0x08000000);
        command
    }
    #[cfg(not(windows))]
    Command::new(program)
}

pub(crate) fn launch_error(tool: &str, error: std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::NotFound {
        return format!(
            "MiniVidCut could not find its bundled {tool}. Reinstall MiniVidCut and try again."
        );
    }
    format!("Could not start {tool}: {error}")
}

/// What an FFmpeg failure means to the person. The whole message goes to the problem log.
pub(crate) fn process_error(context: &str, stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    if !text.trim().is_empty() {
        crate::problem_log::note("ffmpeg", &format!("{context}. {text}"));
    }
    if text.contains("No space left on device") {
        return format!("{context}. The disk is full. Free some space and try again.");
    }
    let details = text
        .lines()
        .rev()
        .filter(|line| !line.trim().is_empty())
        .take(6)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ");
    format!(
        "{context}. {}",
        if details.is_empty() {
            "Unknown error"
        } else {
            &details
        }
    )
}

pub(crate) fn output(cmd: &mut Command, tool: &str, context: &str) -> Result<Output> {
    let output = cmd.output().map_err(|error| launch_error(tool, error))?;
    if output.status.success() {
        Ok(output)
    } else {
        Err(process_error(context, &output.stderr))
    }
}

pub(crate) fn source(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() || !path.is_file() {
        return Err("Choose an existing video file.".into());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err("Choose a supported video, such as MP4, MOV, MKV or WebM.".into());
    }
    Ok(path.to_path_buf())
}

pub(crate) fn probe(path: PathBuf) -> Result<VideoInfo> {
    probe_with_formats(path, None)
}

pub(crate) fn probe_downloaded_video(path: PathBuf) -> Result<VideoInfo> {
    probe_with_formats(path, Some("mov,matroska,avi,mpeg,mpegts,flv,asf,ogg"))
}

fn probe_with_formats(path: PathBuf, formats: Option<&str>) -> Result<VideoInfo> {
    let mut probe = command("ffprobe");
    probe.args(["-v", "error", "-protocol_whitelist", "file"]);
    if let Some(formats) = formats {
        probe.args(["-format_whitelist", formats]);
    }
    let output = output(
        probe
            .args([
                "-select_streams",
                "V:0",
                "-show_entries",
                "format=duration:stream=width,height,duration,avg_frame_rate:stream_side_data=rotation",
                "-of",
                "json",
            ])
            .arg(&path),
        "ffprobe",
        "Could not read this video",
    )?;
    let data: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    let stream = &data["streams"][0];
    let mut width = stream["width"].as_u64().unwrap_or_default();
    let mut height = stream["height"].as_u64().unwrap_or_default();
    // Phones can list other things (such as Dolby Vision) before the rotation.
    let rotation = stream["side_data_list"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|item| item["rotation"].as_i64())
        .unwrap_or_default();
    if rotation % 180 != 0 {
        std::mem::swap(&mut width, &mut height);
    }
    let duration = [&stream["duration"], &data["format"]["duration"]]
        .iter()
        .filter_map(|value| value.as_str()?.parse::<f64>().ok())
        .find(|value| value.is_finite() && *value >= MIN_CLIP)
        .unwrap_or_default();
    if width == 0 || height == 0 || duration == 0.0 {
        return Err("This file has no readable video track with a known duration.".into());
    }
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let frame_rate = stream["avg_frame_rate"]
        .as_str()
        .and_then(|rate| rate.split_once('/'))
        .and_then(|(numerator, denominator)| {
            Some(numerator.parse::<f64>().ok()? / denominator.parse::<f64>().ok()?)
        })
        .filter(|rate| rate.is_finite())
        .unwrap_or_default();
    Ok(VideoInfo {
        frame_rate,
        bytes: std::fs::metadata(&path)
            .map_err(|error| error.to_string())?
            .len(),
        path,
        name,
        duration,
        width,
        height,
        linked: false,
        partial: false,
    })
}

pub(crate) async fn background<T: Send + 'static>(
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn open_video(
    app: AppHandle,
    path: PathBuf,
    expected: Option<VideoIdentity>,
) -> Result<VideoInfo> {
    background(move || {
        let path = source(&path)?;
        let linked = crate::import_link::storage_root(&app).ok()
            .and_then(|root| root.canonicalize().ok())
            .zip(path.canonicalize().ok())
            .is_some_and(|(root, video)| video.starts_with(root));
        let partial = linked && path.file_name().is_some_and(|name| name == "Ready footage.mp4");
        let mut video = if partial { probe_ready_video(path)? } else { probe(path)? };
        video.linked = linked;
        video.partial = partial;
        if partial {
            video.name = "Imported video.mp4".into();
        }
        if expected.is_some_and(|expected| !expected.matches(&video)) {
            return Err(
                "This file differs from the saved draft source. Choose the original video.".into(),
            );
        }
        app.asset_protocol_scope()
            .allow_file(&video.path)
            .map_err(|error| error.to_string())?;
        let previews = app.state::<PreviewFiles>();
        let mut preview = previews.0.lock().map_err(|error| error.to_string())?;
        preview.request += 1;
        preview.source = Some(video.path.clone());
        preview.frame_rate = video.frame_rate;
        preview.folder = None;
        if let Some((_, cancel)) = preview.sequence.take() {
            cancel.store(true, Ordering::Relaxed);
        }
        preview.sequence_folder = None;
        Ok(video)
    })
    .await
}

pub(crate) fn linked_import_group(path: &Path) -> Option<&str> {
    let folder = path.parent()?.file_name()?.to_str()?;
    if let Some(ready) = folder.strip_prefix("ready-") {
        let (group, _) = ready.split_once("--")?;
        group.starts_with("video-").then_some(group)
    } else {
        folder.starts_with("video-").then_some(folder)
    }
}

#[tauri::command]
pub fn completed_linked_video(app: AppHandle, previous_path: PathBuf) -> Result<Option<PathBuf>> {
    let root = crate::import_link::storage_root(&app)?.canonicalize()
        .map_err(|_| "Could not open the imported video folder.")?;
    let previous = previous_path.canonicalize().map_err(|_| "Ready footage is unavailable.")?;
    if previous.parent().and_then(Path::parent) != Some(root.as_path())
        || previous.file_name().is_none_or(|name| name != "Ready footage.mp4") {
        return Ok(None);
    }
    let Some(group) = linked_import_group(&previous) else { return Ok(None); };
    let Ok(files) = std::fs::read_dir(root.join(group)) else { return Ok(None); };
    Ok(files.flatten().find_map(|entry| {
        let path = entry.path();
        (path.file_stem().is_some_and(|name| name == "Imported video") && path.is_file()).then_some(path)
    }))
}

#[tauri::command]
pub async fn advance_linked_video(app: AppHandle, path: PathBuf, previous_path: PathBuf) -> Result<VideoInfo> {
    background(move || {
        let root = crate::import_link::storage_root(&app)?.canonicalize()
            .map_err(|_| "Could not open the imported video folder.")?;
        let current = previous_path.canonicalize().map_err(|_| "Ready footage is unavailable.")?;
        let next = path.canonicalize().map_err(|_| "The downloaded footage is unavailable.")?;
        let group = linked_import_group(&current);
        if current.parent().and_then(Path::parent) != Some(root.as_path())
            || next.parent().and_then(Path::parent) != Some(root.as_path())
            || group.is_none() || group != linked_import_group(&next)
            || current.file_name().is_none_or(|name| name != "Ready footage.mp4")
        {
            return Err("The downloaded video does not match the ready footage.".into());
        }
        let previous = probe_ready_video(current)?;
        let partial = next.file_name().is_some_and(|name| name == "Ready footage.mp4");
        let mut video = if partial { probe_ready_video(next)? } else { probe_downloaded_video(next)? };
        if video.width != previous.width || video.height != previous.height || video.duration < previous.duration {
            return Err("The downloaded video does not match the ready footage. Your edits are still available.".into());
        }
        let previews = app.state::<PreviewFiles>();
        let mut preview = previews.0.lock().map_err(|_| "Could not update the editor source.")?;
        if preview.source.as_ref() != Some(&previous_path) {
            return Err("The active video changed before the download finished.".into());
        }
        app.asset_protocol_scope().allow_file(&path).map_err(|_| "Could not open the downloaded footage.")?;
        video.linked = true;
        video.partial = partial;
        if video.partial { video.name = "Imported video.mp4".into(); }
        video.path = path;
        preview.source = Some(video.path.clone());
        preview.frame_rate = video.frame_rate;
        Ok(video)
    }).await
}

pub(crate) fn probe_ready_video(path: PathBuf) -> Result<VideoInfo> {
    let mut video = probe_downloaded_video(path)?;
    let result = output(
        command("ffprobe")
            .args(["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov",
                "-show_entries", "stream=codec_type,start_time,duration", "-of", "json"])
            .arg(&video.path),
        "ffprobe", "Could not inspect ready footage",
    )?;
    let streams = serde_json::from_slice::<serde_json::Value>(&result.stdout)
        .map_err(|_| "No footage is ready yet.")?;
    let tracks = streams["streams"].as_array().ok_or("No footage is ready yet.")?;
    let time = |track: &serde_json::Value, key: &str| track[key].as_str()?.parse::<f64>().ok();
    for track in tracks.iter().filter(|track| track["codec_type"] == "audio") {
        let (start, length) = time(track, "start_time").zip(time(track, "duration"))
            .filter(|(start, length)| start.is_finite() && length.is_finite() && *start <= 0.1 && *length > 0.0)
            .ok_or("The audio for this footage is still loading.")?;
        video.duration = video.duration.min(start + length);
    }
    if video.duration < 1.0 { return Err("No footage is ready yet.".into()); }
    Ok(video)
}

#[tauri::command]
pub async fn save_linked_video(app: AppHandle, path: PathBuf, destination: PathBuf) -> Result<VideoInfo> {
    background(move || {
        let root = crate::import_link::storage_root(&app)?.canonicalize()
            .map_err(|_| "Could not open the imported video folder.")?;
        let managed = source(&path)?.canonicalize().map_err(|_| "The imported video is unavailable.")?;
        if !managed.starts_with(&root) || path.file_name().is_some_and(|name| name == "Ready footage.mp4") {
            return Err("Choose a video imported from a link.".into());
        }
        let folder = destination.parent().filter(|folder| destination.is_absolute() && folder.is_dir())
            .ok_or("Choose an existing folder for the video.")?;
        if !destination.extension().zip(path.extension())
            .is_some_and(|(left, right)| left.eq_ignore_ascii_case(right)) {
            return Err("Keep the original video file extension.".into());
        }
        let destination_folder = folder.canonicalize().map_err(|_| "Could not open the destination folder.")?;
        if destination_folder.starts_with(&root) {
            return Err("Choose a folder outside MiniVidCut’s managed storage.".into());
        }
        let mut original = std::fs::File::open(&managed).map_err(|_| "The imported video is unavailable.")?;
        let mut staged = tempfile::NamedTempFile::new_in(folder).map_err(|_| "Could not create the video copy.")?;
        let copied = std::io::copy(&mut original, &mut staged).map_err(|_| "Could not save the video. Check your disk space.")?;
        if copied != original.metadata().map_err(|_| "Could not verify the copy.")?.len() {
            return Err("The video changed while it was being saved. Try again.".into());
        }
        staged.as_file().sync_all().map_err(|_| "Could not finish saving the video.")?;
        let mut video = probe_downloaded_video(staged.path().to_path_buf())?;
        let previews = app.state::<PreviewFiles>();
        let mut preview = previews.0.lock().map_err(|_| "Could not update the editor source.")?;
        if preview.source.as_ref() != Some(&path) {
            return Err("The video changed before the copy could be saved.".into());
        }
        staged.persist_noclobber(&destination).map_err(|_| "Could not save the copy. Choose a new filename and try again.")?;
        app.asset_protocol_scope().allow_file(&destination).map_err(|_| "The copy was saved. MiniVidCut could not switch the active source.")?;
        video.name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        video.path = destination;
        preview.source = Some(video.path.clone());
        Ok(video)
    }).await
}

const AUDIO_EXTENSIONS: [&str; 7] = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"];
const IMAGE_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];

/// What a file added to the Edits tab is. Unlike `open_video` it leaves the open video's preview state alone.
#[derive(Serialize)]
pub struct MediaInfo {
    kind: &'static str,
    path: PathBuf,
    name: String,
    duration: f64,
    width: u64,
    height: u64,
    /// Size and last-changed time, so derived analysis can tell a file that was
    /// replaced in place from the one it was measured on.
    bytes: u64,
    modified: u64,
}

/// Seconds since the epoch, or 0 where the filesystem does not say.
fn changed_at(path: &Path) -> (u64, u64) {
    let Ok(data) = std::fs::metadata(path) else {
        return (0, 0);
    };
    let modified = data
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since| since.as_secs())
        .unwrap_or_default();
    (data.len(), modified)
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// A video, a sound or a picture. Its length and size are read, and the player is allowed to load it.
#[tauri::command]
pub async fn probe_media(app: AppHandle, path: PathBuf) -> Result<MediaInfo> {
    background(move || {
        if !path.is_absolute() || !path.is_file() {
            return Err("Choose an existing media file.".into());
        }
        let extension = extension_of(&path);
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let (kind, duration, width, height) = if EXTENSIONS.contains(&extension.as_str()) {
            let video = probe(path.clone())?;
            ("video", video.duration, video.width, video.height)
        } else if AUDIO_EXTENSIONS.contains(&extension.as_str()) {
            let output = output(
                command("ffprobe")
                    .args(["-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=duration", "-of", "json"])
                    .arg(&path),
                "ffprobe",
                "Could not read this sound file",
            )?;
            let data: serde_json::Value =
                serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
            let duration = data["format"]["duration"]
                .as_str()
                .and_then(|value| value.parse::<f64>().ok())
                .filter(|value| value.is_finite() && *value >= MIN_CLIP)
                .ok_or("This file has no readable sound with a known length.")?;
            ("audio", duration, 0, 0)
        } else if IMAGE_EXTENSIONS.contains(&extension.as_str()) {
            let output = output(
                command("ffprobe")
                    .args(["-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json"])
                    .arg(&path),
                "ffprobe",
                "Could not read this picture",
            )?;
            let data: serde_json::Value =
                serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
            let width = data["streams"][0]["width"].as_u64().unwrap_or_default();
            let height = data["streams"][0]["height"].as_u64().unwrap_or_default();
            if width == 0 || height == 0 {
                return Err("This file is not a readable picture.".into());
            }
            ("image", 1.0, width, height)
        } else {
            return Err("Choose a video, a sound or a picture (PNG, JPG or WebP).".into());
        };
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|error| error.to_string())?;
        let (bytes, modified) = changed_at(&path);
        Ok(MediaInfo { kind, path, name, duration, width, height, bytes, modified })
    })
    .await
}

/// The waveform source check: a video, or a sound file added in the Edits tab.
pub(crate) fn peak_source(path: &Path) -> Result<PathBuf> {
    match source(path) {
        Ok(video) => Ok(video),
        Err(error) => {
            if path.is_absolute() && path.is_file() && AUDIO_EXTENSIONS.contains(&extension_of(path).as_str()) {
                Ok(path.to_path_buf())
            } else {
                Err(error)
            }
        }
    }
}

/// Grant temporary asset-protocol access to a file used by the browser preview.
#[tauri::command]
pub fn allow_asset(app: AppHandle, path: PathBuf) -> Result<()> {
    if !path.is_absolute() || !path.is_file() {
        return Err("Choose an existing media file.".into());
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| error.to_string())
}

/// Drop a file from the asset-protocol scope once it is no longer displayed.
#[tauri::command]
pub fn release_asset(app: AppHandle, path: PathBuf) -> Result<()> {
    app.asset_protocol_scope()
        .forbid_file(&path)
        .map_err(|error| error.to_string())
}

#[derive(Deserialize)]
pub struct VideoIdentity {
    duration: f64,
    width: u64,
    height: u64,
    bytes: u64,
}

impl VideoIdentity {
    fn matches(&self, video: &VideoInfo) -> bool {
        // Older drafts of some phone videos were saved with the two sides swapped.
        self.duration == video.duration
            && ((self.width, self.height) == (video.width, video.height)
                || (self.height, self.width) == (video.width, video.height))
            && self.bytes == video.bytes
    }
}

#[cfg(test)]
#[test]
fn size_frame_rate_and_loudness_arrive_from_the_interface() {
    let sent = r#"{"format":"portrait","framing":"fit","position":{"x":50,"y":50},"quality":"compact","height":1440,"fps":24,"loudness":-16}"#;
    let options = serde_json::from_str::<ExportOptions>(sent).unwrap();
    assert_eq!((options.height, options.fps, options.loudness), (Some(1440), Some(24), Some(-16.0)));
    let plain = sent.replace(r#","height":1440,"fps":24,"loudness":-16"#, "");
    let options = serde_json::from_str::<ExportOptions>(&plain).unwrap();
    assert_eq!((options.height(), options.fps, options.loudness), (1080, None, None));
    for (from, to) in [("1440", "1000"), (":24", ":25"), ("-16", "-3")] {
        assert!(serde_json::from_str::<ExportOptions>(&sent.replace(from, to)).unwrap().finish().is_err(), "{to}");
    }
}

#[cfg(test)]
#[test]
fn draft_identity_allows_relocation_and_rejects_a_different_file_size() {
    let expected = VideoIdentity {
        duration: 5.0,
        width: 640,
        height: 360,
        bytes: 1024,
    };
    let mut video = VideoInfo {
        duration: 5.0,
        width: 640,
        height: 360,
        bytes: 1024,
        frame_rate: 30.0,
        path: PathBuf::from("relocated.mp4"),
        name: "relocated.mp4".into(),
        linked: false,
        partial: false,
    };
    assert!(expected.matches(&video));
    video.bytes += 1;
    assert!(!expected.matches(&video));
}

pub(crate) fn ffmpeg() -> Command {
    let mut cmd = command("ffmpeg");
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y"]);
    cmd
}

pub(crate) fn input<'a>(cmd: &'a mut Command, path: &Path) -> &'a mut Command {
    cmd.args(["-protocol_whitelist", "file", "-i"]).arg(path)
}

const MUSIC_FORMATS: &str = "mp3,wav,flac,ogg,opus,aac,mov,mp4,m4a,3gp,3g2,mj2";

#[derive(Clone, Deserialize, PartialEq, Eq, Hash)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum MusicTrack {
    Library {
        id: String,
    },
    Kaino {
        id: String,
        #[serde(default)]
        collection: crate::kaino::Collection,
    },
    File {
        path: PathBuf,
    },
}

impl MusicTrack {
    fn path(&self, app: &AppHandle) -> Result<PathBuf> {
        let path = match self {
            Self::Library { id } => crate::music_library::downloaded_path(app, id)?,
            Self::Kaino { id, collection } => crate::kaino::local_path(app, *collection, id)?,
            Self::File { path } => {
                let extension = path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if !["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"]
                    .contains(&extension.as_str())
                {
                    return Err("Choose an MP3, WAV, M4A, AAC, FLAC, OGG or Opus file.".into());
                }
                path.clone()
            }
        };
        if !path.is_absolute() || !path.is_file() {
            return Err("Music file not found. Choose the track again.".into());
        }
        Ok(path)
    }
}

pub(crate) fn audio_stream(path: &Path, formats: Option<&str>) -> Result<bool> {
    let mut cmd = command("ffprobe");
    if let Some(formats) = formats {
        cmd.args(["-format_whitelist", formats]);
    }
    let probe = output(
        cmd.args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
        ])
        .arg(path),
        "ffprobe",
        "Could not read the audio track",
    )?;
    Ok(!String::from_utf8_lossy(&probe.stdout).trim().is_empty())
}

#[tauri::command]
pub async fn open_music(app: AppHandle, track: MusicTrack) -> Result<PathBuf> {
    background(move || {
        let path = track.path(&app)?;
        if !audio_stream(&path, Some(MUSIC_FORMATS))? {
            return Err("This music file has no readable audio track.".into());
        }
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|error| error.to_string())?;
        Ok(path)
    })
    .await
}

/// A user's personally imported background track, persisted across sessions.
#[derive(Clone, Deserialize, Serialize)]
pub struct ImportedTrack {
    id: String,
    name: String,
    path: String,
    imported_at: u64,
}

fn imports_dir(app: &AppHandle) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("music").join("imports"))
        .map_err(|error| error.to_string())
}

fn read_import_index(dir: &Path) -> Result<Vec<ImportedTrack>> {
    let bytes = match std::fs::read(dir.join("index.json")) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    // A damaged index must not make the personal library unusable.
    Ok(serde_json::from_slice(&bytes).unwrap_or_default())
}

/// Persist the index with an atomic staged write, newest imports first.
fn write_import_index(dir: &Path, tracks: &[ImportedTrack]) -> Result<()> {
    let mut tracks = tracks.to_vec();
    tracks.sort_by(|left, right| right.imported_at.cmp(&left.imported_at));
    let bytes = serde_json::to_vec_pretty(&tracks).map_err(|error| error.to_string())?;
    let stage = tempfile::tempdir_in(dir).map_err(|error| error.to_string())?;
    let staged = stage.path().join("index.json");
    std::fs::write(&staged, bytes).map_err(|error| error.to_string())?;
    std::fs::rename(&staged, dir.join("index.json")).map_err(|error| error.to_string())
}

/// Keep only ASCII `[a-z0-9_-]` from the original stem so it can never contain
/// path separators or `..`, and bound its length for a readable filename.
fn sanitize_import_stem(stem: &str) -> String {
    let cleaned: String = stem
        .chars()
        .take(40)
        .map(|ch| match ch {
            'a'..='z' | '0'..='9' | '_' | '-' => ch,
            'A'..='Z' => ch.to_ascii_lowercase(),
            _ => '_',
        })
        .collect();
    let cleaned = cleaned.trim_matches(['_', '-']);
    if cleaned.is_empty() {
        "track".into()
    } else {
        cleaned.into()
    }
}

fn import_id(stem: &str, nanos: u128) -> String {
    format!("imp-{nanos}-{}", sanitize_import_stem(stem))
}

/// Copy a personal audio file into the app's local data folder so it remains
/// available when the original source is moved or deleted.
#[tauri::command]
pub async fn import_music(app: AppHandle, path: String) -> Result<ImportedTrack> {
    background(move || {
        let source = Path::new(&path);
        if !source.is_file() {
            return Err("Choose an existing music file.".into());
        }
        let extension = source
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"]
            .contains(&extension.as_str())
        {
            return Err("Choose an MP3, WAV, M4A, AAC, FLAC, OGG or Opus file.".into());
        }
        let name = source
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let stem = source.file_stem().unwrap_or_default().to_string_lossy();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos();

        let id = import_id(&stem, nanos);
        let imports = imports_dir(&app)?;
        std::fs::create_dir_all(&imports).map_err(|error| error.to_string())?;
        let stage = tempfile::tempdir_in(&imports).map_err(|error| error.to_string())?;
        let filename = format!("{id}.{extension}");
        let staged = stage.path().join(&filename);
        std::fs::copy(source, &staged).map_err(|error| error.to_string())?;
        // Drop the staged copy automatically when the audio cannot be read.
        if !audio_stream(&staged, Some(MUSIC_FORMATS)).unwrap_or(false) {
            return Err("This file has no readable audio track.".into());
        }
        let stored = imports.join(&filename);
        std::fs::rename(&staged, &stored).map_err(|error| error.to_string())?;
        app.asset_protocol_scope()
            .allow_file(&stored)
            .map_err(|error| error.to_string())?;

        let track = ImportedTrack {
            id,
            name,
            path: stored.to_string_lossy().into_owned(),
            imported_at: u64::try_from(nanos).unwrap_or(u64::MAX),
        };
        let mut tracks = read_import_index(&imports)?;
        tracks.push(track.clone());
        write_import_index(&imports, &tracks)?;
        Ok(track)
    })
    .await
}

#[tauri::command]
pub async fn local_imported_tracks(app: AppHandle) -> Result<Vec<ImportedTrack>> {
    background(move || {
        let mut tracks = read_import_index(&imports_dir(&app)?)?;
        tracks.retain(|track| Path::new(&track.path).is_file());
        tracks.sort_by(|left, right| right.imported_at.cmp(&left.imported_at));
        Ok(tracks)
    })
    .await
}

#[tauri::command]
pub async fn remove_imported_music(app: AppHandle, id: String) -> Result<()> {
    background(move || {
        let imports = imports_dir(&app)?;
        let mut tracks = read_import_index(&imports)?;
        let Some(index) = tracks.iter().position(|track| track.id == id) else {
            return Ok(());
        };
        let track = tracks.remove(index);
        // Only remove files we own, never an arbitrary path from a damaged index.
        let path = PathBuf::from(&track.path);
        if path.parent() == Some(imports.as_path()) {
            let _ = std::fs::remove_file(path);
        }
        write_import_index(&imports, &tracks)
    })
    .await
}

#[derive(Deserialize)]
pub struct MusicSettings {
    track: MusicTrack,
    volume: u8,
    // Seconds into the track where this segment's mix resumes, so a clip with
    // internal cuts keeps one continuous music line across its segments.
    #[serde(default)]
    start: f64,
    #[serde(default)]
    fade: bool,
}

struct MusicMix {
    path: PathBuf,
    volume: u8,
    source_audio: bool,
    start: f64,
    fade: bool,
}

/// Add gentle ramps at the segment edges when the track opted into fading.
fn music_level_filter(level: String, duration: f64, fade: bool) -> String {
    if !fade || !duration.is_finite() || duration <= 0.0 {
        return level;
    }
    let seconds = 0.8_f64.min(duration / 3.0);
    format!(
        "{level},afade=t=in:st=0:d={seconds:.3},afade=t=out:st={:.3}:d={seconds:.3}",
        duration - seconds
    )
}

pub(crate) fn caption_audio(
    path: &Path,
    mut range: Clip,
    duration: f64,
    pcm: &Path,
) -> Result<f64> {
    peak_source(path)?;
    validate_clips(std::slice::from_mut(&mut range), duration)?;
    let duration = range.end - range.start;
    let mut cmd = ffmpeg();
    cmd.args(["-ss", &format!("{:.6}", range.start)]);
    let output = input(&mut cmd, path)
        .args([
            "-t",
            &format!("{duration:.6}"),
            "-map",
            "0:a:0?",
            "-vn",
            "-sn",
            "-dn",
            "-ac",
            "1",
            "-af",
            "aresample=16000:async=1:first_pts=0",
            "-c:a",
            "pcm_f32le",
            "-f",
            "f32le",
        ])
        .arg(pcm)
        .output()
        .map_err(|error| launch_error("ffmpeg", error))?;
    if !output.status.success() {
        if String::from_utf8_lossy(&output.stderr).contains("does not contain any stream") {
            return Err("This video has no audio track to caption.".into());
        }
        return Err(process_error(
            "Could not read the clip’s audio",
            &output.stderr,
        ));
    }
    Ok(duration)
}

fn thumbnail_at(path: &Path, time: f64) -> Result<String> {
    let mut cmd = ffmpeg();
    cmd.args([
        "-filter_threads",
        "1",
        "-threads:v",
        "1",
        "-ss",
        &format!("{time:.6}"),
    ]);
    input(&mut cmd, path).args([
        "-map",
        "0:V:0",
        "-frames:v",
        "1",
        "-vf",
        "scale=176:100:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
        "-c:v",
        "mjpeg",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "pipe:1",
    ]);
    let frame = output(&mut cmd, "ffmpeg", "Could not render thumbnail")?;
    if frame.stdout.is_empty() {
        return Err("There is no frame at this point in the video.".into());
    }
    Ok(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(frame.stdout)
    ))
}

/// One picture per moment, empty where there is none. When not even one could be read,
/// the reason comes back instead, so nobody is left looking at blanks.
fn thumbnail_batch(path: &Path, times: &[f64]) -> Result<Vec<String>> {
    let mut problem = None;
    let mut results = vec![String::new(); times.len()];
    let cpus = std::thread::available_parallelism().map_or(1, usize::from);
    let workers = export_batch::worker_count(times.len(), cpus).min(4);
    export_batch::run(
        times.len(),
        workers,
        |index, _| thumbnail_at(path, times[index]),
        |index, event| {
            if let Update::Finished(result) = event {
                match result {
                    Ok(picture) => results[index] = picture,
                    Err(error) => problem = Some(error),
                }
            }
        },
    );
    match problem {
        Some(problem) if results.iter().all(String::is_empty) => Err(problem),
        _ => Ok(results),
    }
}

const PEAK_RATE: u32 = 8000;
const MAX_PEAKS: usize = 4000;
const MAX_STEPS_SECONDS: f64 = 6.0 * 3600.0;

/// Folds 16-bit mono samples into `count` loudness buckets, scaled so the
/// loudest bucket is 255. Silent audio stays flat instead of being boosted.
fn peak_buckets(mut samples: impl Read, total: u64, count: usize) -> std::io::Result<Vec<u8>> {
    let mut peaks = vec![0f32; count];
    let mut chunk = [0u8; 65536];
    let mut carry: Option<u8> = None;
    let mut index = 0u64;
    let total = total.max(1);
    // Sample `index` belongs to bucket `index * count / total`. Track where the
    // current bucket ends instead of dividing for every one of the millions of
    // samples in a long video: bucket `b` ends before sample ceil((b+1)*total/count).
    let end_of = |bucket: usize| (((bucket as u64 + 1) * total).div_ceil(count as u64)).max(1);
    let mut bucket = 0usize;
    let mut bucket_end = end_of(bucket);
    // Peak of the bucket in progress, written back when the bucket changes.
    let mut peak = 0f32;
    let mut push = |low: u8, high: u8| {
        let value = f32::from(i16::from_le_bytes([low, high]).unsigned_abs()) / 32768.0;
        while index >= bucket_end && bucket + 1 < count {
            peaks[bucket] = peaks[bucket].max(peak);
            peak = 0.0;
            bucket += 1;
            bucket_end = end_of(bucket);
        }
        peak = peak.max(value);
        index += 1;
    };
    loop {
        let read = samples.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        let mut data = &chunk[..read];
        if let Some(low) = carry.take() {
            // A sample split across two reads: its high byte leads this one.
            let (&high, rest) = data.split_first().expect("a non-empty read");
            data = rest;
            push(low, high);
        }
        let pairs = data.chunks_exact(2);
        carry = pairs.remainder().first().copied();
        for pair in pairs {
            push(pair[0], pair[1]);
        }
    }
    peaks[bucket] = peaks[bucket].max(peak);
    let loudest = peaks.iter().copied().fold(0.02, f32::max);
    Ok(peaks
        .into_iter()
        .map(|peak| (peak / loudest * 255.0).round() as u8)
        .collect())
}

/// Loudness over time for the timeline's sound lane: one byte per bucket,
/// or nothing when the video has no audio.
#[tauri::command]
pub async fn audio_peaks(path: PathBuf, duration: f64, count: usize) -> Result<Vec<u8>> {
    background(move || {
        if count > MAX_PEAKS {
            return Err("Invalid waveform request.".into());
        }
        measure_peaks(&path, duration, count)
    })
    .await
}

/// Loudness of every 20 ms, fine enough to find the quiet between two words.
#[tauri::command]
pub async fn sound_steps(path: PathBuf, duration: f64) -> Result<tauri::ipc::Response> {
    background(move || {
        if !duration.is_finite() || duration > MAX_STEPS_SECONDS {
            return Err("This file is too long to measure closely.".into());
        }
        measure_peaks(&path, duration, (duration * 50.0).ceil() as usize).map(tauri::ipc::Response::new)
    })
    .await
}

fn measure_peaks(path: &Path, duration: f64, count: usize) -> Result<Vec<u8>> {
    let path = peak_source(path)?;
    if !duration.is_finite() || duration < MIN_CLIP || count == 0 {
        return Err("Invalid waveform request.".into());
    }
    let mut cmd = ffmpeg();
    input(&mut cmd, &path)
        .args(["-vn", "-ac", "1", "-ar"])
        .arg(PEAK_RATE.to_string())
        .args(["-f", "s16le", "pipe:1"]);
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| launch_error("ffmpeg", error))?;
    let stdout = child.stdout.take().expect("FFmpeg stdout was piped");
    let total = (duration * f64::from(PEAK_RATE)) as u64;
    let peaks = peak_buckets(BufReader::new(stdout), total, count);
    let _ = child.wait();
    let peaks = peaks.map_err(|error| error.to_string())?;
    Ok(if peaks.iter().all(|peak| *peak == 0) { Vec::new() } else { peaks })
}

#[tauri::command]
pub async fn clip_thumbnails(path: PathBuf, starts: Vec<f64>) -> Result<Vec<String>> {
    background(move || {
        let path = source(&path)?;
        if starts.is_empty()
            || starts.len() > MAX_CLIPS
            || starts
                .iter()
                .any(|start| !start.is_finite() || *start < 0.0)
        {
            return Err("Invalid clip thumbnail times.".into());
        }
        thumbnail_batch(&path, &starts)
    })
    .await
}

#[tauri::command]
pub async fn thumbnails(
    path: PathBuf,
    duration: f64,
    times: Option<Vec<f64>>,
) -> Result<Vec<String>> {
    background(move || {
        let path = source(&path)?;
        if !duration.is_finite() || duration < MIN_CLIP {
            return Err("Invalid video duration.".into());
        }
        let times = times.unwrap_or_else(|| {
            (0..10)
                .map(|index| duration * (f64::from(index) + 0.35) / 10.0)
                .collect()
        });
        if times.len() > 12
            || times
                .iter()
                .any(|time| !time.is_finite() || *time < 0.0 || *time >= duration)
        {
            return Err("Invalid timeline thumbnail times.".into());
        }
        thumbnail_batch(&path, &times)
    })
    .await
}

#[tauri::command]
pub async fn prepare_preview(app: AppHandle, path: PathBuf) -> Result<PathBuf> {
    background(move || {
        let path = source(&path)?;
        let previews = app.state::<PreviewFiles>();
        let (request, frame_rate) = {
            let mut state = previews.0.lock().map_err(|error| error.to_string())?;
            if state.source.as_ref() != Some(&path) {
                return Err("The source video changed.".into());
            }
            state.request += 1;
            (state.request, state.frame_rate)
        };
        let folder = tempfile::tempdir().map_err(|error| error.to_string())?;
        let preview = folder.path().join("preview.mp4");
        let scale =
            "scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1";
        let filter = if frame_rate > 30.0 {
            format!("fps=30,{scale}")
        } else {
            scale.to_owned()
        };
        let mut cmd = ffmpeg();
        input(&mut cmd, &path)
            .args([
                "-map",
                "0:V:0",
                "-map",
                "0:a:0?",
                "-sn",
                "-dn",
                "-vf",
                &filter,
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "25",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
            ])
            .arg(&preview);
        let log = tempfile::tempfile().map_err(|error| error.to_string())?;
        let read_log = log.try_clone().map_err(|error| error.to_string())?;
        let mut child = cmd
            .stdout(Stdio::null())
            .stderr(log)
            .spawn()
            .map_err(|error| launch_error("ffmpeg", error))?;
        let status = loop {
            let current = previews
                .0
                .lock()
                .is_ok_and(|state| state.request == request);
            if !current {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The source video changed.".into());
            }
            if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
                break status;
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        if !status.success() {
            return Err(read_process_error(
                "Could not create a playable preview",
                read_log,
            ));
        }
        let mut state = previews.0.lock().map_err(|error| error.to_string())?;
        if state.request != request {
            return Err("The source video changed.".into());
        }
        app.asset_protocol_scope()
            .allow_file(&preview)
            .map_err(|error| error.to_string())?;
        state.folder = Some(folder);
        Ok(preview)
    })
    .await
}

fn validate_clips(clips: &mut [Clip], duration: f64) -> Result<()> {
    if clips.is_empty() || clips.len() > MAX_CLIPS {
        return Err(format!("Choose between 1 and {MAX_CLIPS} clips."));
    }
    for clip in clips {
        if !clip.start.is_finite()
            || !clip.end.is_finite()
            || clip.start < 0.0
            || clip.end > duration + 0.04
        {
            return Err("A clip falls outside the video.".into());
        }
        clip.end = clip.end.min(duration);
        if clip.end - clip.start + 0.000_001 < MIN_CLIP {
            return Err("Every clip must be at least 0.05 seconds.".into());
        }
    }
    Ok(())
}

fn validate_export_footage(clips: &mut [ExportClip], duration: f64, partial: bool) -> Result<()> {
    let outside_ready = |range: &Clip| range.end > duration;
    if partial && clips.iter().any(|clip| {
        clip.segments.as_ref().filter(|parts| !parts.is_empty())
            .map_or_else(|| outside_ready(&clip.range), |parts| parts.iter().any(outside_ready))
    }) {
        return Err("Part of a selected clip is still loading. Export the ready footage or wait for the rest.".into());
    }
    let mut ranges: Vec<_> = clips.iter().map(|clip| clip.range).collect();
    validate_clips(&mut ranges, duration)?;
    for (clip, range) in clips.iter_mut().zip(ranges) {
        clip.range = range;
        if let Some(parts) = &mut clip.segments {
            for part in parts {
                validate_clips(std::slice::from_mut(part), duration)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
fn filter(format: Format, framing: Framing, position: FramePosition) -> Result<String> {
    graded_filter(format, BASE_HEIGHT, framing, position, None)
}

/// `height` is the shorter side of the frame.
pub(crate) fn sized_filter(format: Format, height: u32, framing: Framing, position: FramePosition) -> Result<String> {
    graded_filter(format, height, framing, position, None)
}

/// The framing with a clip's colour in it. The bars around a fitted picture stay black, as they do in the preview.
fn graded_filter(format: Format, height: u32, framing: Framing, position: FramePosition, grade: Option<&Grade>) -> Result<String> {
    let FramePosition { x, y } = position;
    if x > 100 || y > 100 {
        return Err("Frame position must be between 0% and 100%.".into());
    }
    let long = height * 16 / 9;
    let (width, height) = match format {
        Format::Portrait => (height, long),
        Format::Landscape => (long, height),
    };
    let (scale, frame) = match framing {
        Framing::Fill => (
            "increase",
            format!("crop={width}:{height}:(iw-ow)*{x}/100:(ih-oh)*{y}/100"),
        ),
        Framing::Fit => (
            "decrease",
            format!("pad={width}:{height}:(ow-iw)*{x}/100:(oh-ih)*{y}/100:black"),
        ),
    };
    let scale = format!("scale={width}:{height}:force_original_aspect_ratio={scale}:force_divisible_by=2:reset_sar=1");
    Ok(match (grade, framing) {
        (None, _) => format!("{scale},{frame}"),
        (Some(Grade { decode, steps, encode }), Framing::Fill) => format!("{scale}{decode},{frame},{steps},{encode}"),
        (Some(Grade { decode, steps, encode }), Framing::Fit) => format!("{scale}{decode},{steps},{encode},{frame}"),
    })
}

#[derive(Clone, Copy, Default)]
struct CaptionLayers<'a> {
    legacy: Option<(&'a crate::caption_render::CaptionTrack, Format)>,
    overlay: Option<&'a Overlay>,
    design: Option<&'a Overlay>,
}

#[cfg(test)]
fn encode_clip(
    path: &Path,
    clip: Clip,
    filter: &str,
    quality: Quality,
    destination: &Path,
    captions: CaptionLayers<'_>,
    on_progress: impl Fn(f64),
) -> Result<()> {
    encode_with(
        path,
        clip,
        filter,
        quality.args(),
        destination,
        captions,
        None,
        None,
        &AtomicBool::new(false),
        on_progress,
    )
}

/// CPU threads each export job may use when several run side by side.
#[cfg(test)]
const DEFAULT_JOB_THREADS: usize = 2;

/// Splits the machine between parallel jobs so a lone clip gets every core
/// while a big batch still keeps each worker busy without oversubscribing.
fn threads_per_job(cpus: usize, workers: usize) -> usize {
    (cpus / workers.max(1)).clamp(1, 16)
}

#[cfg(test)]
fn encode_with(
    path: &Path,
    clip: Clip,
    filter: &str,
    encoder: &[&str],
    destination: &Path,
    captions: CaptionLayers<'_>,
    music: Option<&MusicMix>,
    assembly: Option<(&Assembly, Option<&str>)>,
    cancel: &AtomicBool,
    on_progress: impl Fn(f64),
) -> Result<()> {
    encode_with_threads(
        path,
        clip,
        None,
        filter,
        encoder,
        destination,
        captions,
        music,
        assembly,
        cancel,
        DEFAULT_JOB_THREADS,
        false,
        Finish::default(),
        1.0,
        on_progress,
    )
}

/// `parts` are kept source ranges that are joined back to back inside this one
/// encode (a ripple-deleted video), so the footage is decoded and encoded once.
/// `clip` then spans the joined length, starting at zero.
fn encode_with_threads(
    path: &Path,
    clip: Clip,
    parts: Option<&[Clip]>,
    filter: &str,
    encoder: &[&str],
    destination: &Path,
    captions: CaptionLayers<'_>,
    music: Option<&MusicMix>,
    assembly: Option<(&Assembly, Option<&str>)>,
    cancel: &AtomicBool,
    threads: usize,
    // Written so it can be read while still being made: pieces are only ever appended.
    fragmented: bool,
    finish: Finish,
    // Playback speed of the footage: the file is `clip` length divided by this long.
    rate: f64,
    on_progress: impl Fn(f64),
) -> Result<()> {
    check_export(cancel)?;
    let threads = threads.max(1);
    // Decoding and filtering stop scaling past a few threads; the encoder
    // takes whatever the job was given.
    let side_threads = threads.min(4).to_string();
    let encoder: Vec<String> = encoder
        .iter()
        .enumerate()
        .map(|(index, arg)| {
            if index > 0 && encoder[index - 1] == "-x265-params" {
                if threads <= 2 {
                    format!("pools={threads}:frame-threads=1:log-level=error")
                } else {
                    format!("pools={threads}:log-level=error")
                }
            } else {
                (*arg).to_owned()
            }
        })
        .collect();
    let mut cmd = ffmpeg();
    // The file's length: footage and captions are measured in source seconds, the file in its own.
    let duration = (clip.end - clip.start) / rate;
    let sped_filter;
    let filter = if (rate - 1.0).abs() > 1e-9 {
        let fps = finish.fps.map_or_else(|| source_frame_rate(path), f64::from);
        sped_filter = format!("{filter},setpts=PTS/{rate:.6},fps={fps:.3}");
        &sped_filter
    } else {
        filter
    };
    // Use a fixed relative filename so Windows drive letters and user paths
    // never enter FFmpeg's filter expression.
    let subtitles = captions
        .legacy
        .filter(|_| captions.overlay.is_none())
        .filter(|(track, _)| !track.cues.is_empty())
        .map(|(track, format)| {
            let directory = tempfile::tempdir()?;
            let (width, height) = match format {
                Format::Landscape => (1920, 1080),
                Format::Portrait => (1080, 1920),
            };
            std::fs::write(
                directory.path().join("captions.ass"),
                track.ass(width, height, duration),
            )?;
            Ok::<_, std::io::Error>(directory)
        })
        .transpose()
        .map_err(|error| format!("Could not prepare captions for export: {error}"))?;
    let caption_filter;
    let filter = if let Some(directory) = &subtitles {
        cmd.current_dir(directory.path());
        caption_filter = format!("{filter},ass=filename=captions.ass");
        &caption_filter
    } else {
        filter
    };
    let log = tempfile::tempfile().map_err(|error| error.to_string())?;
    let read_log = log.try_clone().map_err(|error| error.to_string())?;
    cmd.args(["-filter_threads", &side_threads, "-threads:v", &side_threads]);
    let parts = parts.filter(|parts| parts.len() > 1);
    let source_audio = match parts {
        Some(_) => audio_stream(path, None)?,
        None => true,
    };
    // How many parts share one opening of the file. Parts are read in order, so sharing needs them sorted.
    let shared = parts
        .filter(|parts| parts.windows(2).all(|pair| pair[0].end <= pair[1].start))
        .map_or(1, |parts| parts.len().div_ceil(MAX_PART_INPUTS));
    match parts {
        // Each range is opened and seeked on its own, so only the footage that
        // is kept is ever decoded.
        Some(parts) => {
            for group in parts.chunks(shared) {
                let (start, end) = (group[0].start, group[group.len() - 1].end);
                cmd.args([
                    "-ss",
                    &format!("{:.6}", start.max(0.0)),
                    "-t",
                    &format!("{:.6}", (end - start).max(0.0)),
                ]);
                input(&mut cmd, path);
            }
        }
        None => {
            cmd.args(["-ss", &format!("{:.6}", clip.start)]);
            input(&mut cmd, path);
        }
    }
    let mut graph = Vec::new();
    let mut next_input = parts.map_or(1, |parts| parts.len().div_ceil(shared));
    // Where the main picture and sound come from: the source file itself, or
    // the joined kept ranges.
    // The joined sound only goes where it is used; a filter output that nothing
    // reads would make FFmpeg refuse the graph.
    let audio_used = match (assembly, music) {
        (Some(_), Some(music)) | (None, Some(music)) => music.source_audio,
        (Some((assembly, _)), None) => assembly.uses_source_audio(),
        (None, None) => true,
    };
    let (main_video_label, main_audio_label) = if let Some(parts) = parts {
        let mut order = String::new();
        if shared > 1 {
            for (input, group) in parts.chunks(shared).enumerate() {
                let outputs = |kind: &str| (0..group.len()).map(|at| format!("[cut_{kind}{}]", input * shared + at)).collect::<String>();
                graph.push(format!("[{input}:V:0]split={}{}", group.len(), outputs("v")));
                if source_audio {
                    graph.push(format!("[{input}:a:0]aresample=48000:async=1:first_pts=0,asplit={}{}", group.len(), outputs("a")));
                }
            }
        }
        for (index, part) in parts.iter().enumerate() {
            let from = part.start - parts[index / shared * shared].start;
            let length = part.end - part.start;
            if shared > 1 {
                graph.push(format!("[cut_v{index}]trim=start={from:.6}:duration={length:.6},setpts=PTS-STARTPTS[part_v{index}]"));
            } else {
                graph.push(format!("[{index}:V:0]setpts=PTS-STARTPTS[part_v{index}]"));
            }
            if source_audio && shared > 1 {
                graph.push(format!("[cut_a{index}]atrim=start={from:.6}:duration={length:.6},asetpts=PTS-STARTPTS[part_a{index}]"));
            } else if source_audio {
                graph.push(format!("[{index}:a:0]aresample=48000:async=1:first_pts=0,asetpts=PTS-STARTPTS[part_a{index}]"));
            } else {
                graph.push(format!(
                    "anullsrc=r=48000:cl=stereo:d={:.6},asetpts=PTS-STARTPTS[part_a{index}]",
                    (part.end - part.start).max(0.0)
                ));
            }
            order.push_str(&format!("[part_v{index}][part_a{index}]"));
        }
        graph.push(format!("{order}concat=n={}:v=1:a=1[src_v][src_a]", parts.len()));
        if !audio_used {
            graph.push("[src_a]anullsink".into());
        }
        ("[src_v]", "[src_a]")
    } else {
        ("[0:V:0]", "[0:a:0]")
    };
    // The footage's own sound is sped up with its picture. A clip with no sound has none to change.
    let sped_audio = (rate - 1.0).abs() > 1e-9 && audio_used && (parts.is_some() || audio_stream(path, None)?);
    let main_audio_label = if sped_audio {
        graph.push(format!("{main_audio_label}{}[sped_a]", atempo_chain(rate)));
        "[sped_a]"
    } else {
        main_audio_label
    };
    let mut artwork_video = None;
    if let Some(overlay) = captions.overlay {
        let overlay_input = next_input;
        next_input += 1;
        graph.push(format!("{main_video_label}{filter}[video]"));
        graph.push(finish.overlay("[video]", overlay_input, (overlay.x, overlay.y), "eof_action=pass:repeatlast=0", "captioned"));
        cmd.current_dir(overlay.directory.path()).args([
            "-f",
            "concat",
            "-safe",
            "0",
            "-protocol_whitelist",
            "file",
            "-i",
            "captions.ffconcat",
        ]);
        artwork_video = Some("[captioned]");
    }
    if let Some(design) = captions.design {
        let overlay_input = next_input;
        next_input += 1;
        let base = artwork_video.unwrap_or_else(|| {
            graph.push(format!("{main_video_label}{filter}[design_base]"));
            "[design_base]"
        });
        cmd.args(["-f", "png_pipe"]);
        input(&mut cmd, &design.directory.path().join("0.png"));
        graph.push(finish.overlay(base, overlay_input, (design.x, design.y), "eof_action=repeat:repeatlast=1", "designed"));
        artwork_video = Some("[designed]");
    }
    if let Some(music) = music {
        let index = next_input;
        next_input += 1;
        let gain = f64::from(music.volume) / 100.0;
        if music.start > 0.0 {
            cmd.args(["-ss", &format!("{:.9}", music.start)]);
        }
        cmd.args(["-stream_loop", "-1", "-format_whitelist", MUSIC_FORMATS]);
        input(&mut cmd, &music.path);
        let level = music_level_filter(
            format!("[{index}:a:0]aformat=sample_rates=48000:channel_layouts=stereo,volume={gain}"),
            duration,
            music.fade,
        );
        if music.source_audio {
            graph.push(format!("{level}[music]"));
            graph.push(format!("{main_audio_label}aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo[original]"));
            graph.push("[original][music]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95:level=0:latency=1[mixed]".into());
        } else {
            graph.push(format!("{level}[mixed]"));
        }
    }
    let duration = if let Some((assembly, preview_scale)) = assembly {
        let main_video = artwork_video.unwrap_or_else(|| {
            graph.push(format!("{main_video_label}{filter}[framed]"));
            "[framed]"
        });
        let assembled_duration = assembly.append(
            &mut cmd,
            &mut graph,
            next_input,
            duration,
            main_video,
            music.is_some(),
            main_audio_label,
        );
        if let Some(scale) = preview_scale {
            graph.push(format!("[final_v]{scale}[preview_v]"));
        }
        assembled_duration
    } else {
        duration
    };
    if assembly.is_none() && artwork_video.is_none() && parts.is_some() {
        graph.push(format!("{main_video_label}{filter}[framed]"));
    }
    let final_audio = if assembly.is_some() {
        Some("[final_a]")
    } else if music.is_some() {
        Some("[mixed]")
    } else if parts.is_some() || sped_audio {
        Some(main_audio_label)
    } else {
        None
    };
    // A sound made inside the graph is leveled there; the source's own sound is leveled on output.
    let final_audio = match (final_audio, finish.loudness) {
        (Some(label), Some(target)) => {
            graph.push(format!("{label}{}[leveled]", loudness_filter(target)));
            Some("[leveled]")
        }
        (other, _) => other,
    };
    // The graph goes in a file, because it can be longer than a command may be on Windows.
    let mut graph_file = tempfile::NamedTempFile::new().map_err(|error| error.to_string())?;
    if !graph.is_empty() {
        use std::io::Write;
        graph_file
            .write_all(graph.join(";").as_bytes())
            .map_err(|error| error.to_string())?;
        cmd.args(["-filter_complex_threads", &side_threads, "-/filter_complex"])
            .arg(graph_file.path());
    }
    if let Some((_, preview_scale)) = assembly {
        cmd.args([
            "-map",
            if preview_scale.is_some() {
                "[preview_v]"
            } else {
                "[final_v]"
            },
        ]);
    } else if let Some(video) = artwork_video {
        cmd.args(["-map", video]);
    } else if parts.is_some() {
        cmd.args(["-map", "[framed]"]);
    } else {
        cmd.args(["-map", "0:V:0", "-vf", filter]);
    }
    cmd.args([
        "-t",
        &format!("{duration:.6}"),
        "-map",
        final_audio.unwrap_or("0:a:0?"),
        "-sn",
        "-dn",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
    ])
    .args(&encoder);
    if let (Some(target), None) = (finish.loudness, final_audio) {
        cmd.args(["-af", &loudness_filter(target)]);
    }
    if let Some(fps) = finish.fps {
        cmd.args(["-r", &fps.to_string()]);
    }
    cmd.args([
        "-threads:v",
        &threads.to_string(),
        "-pix_fmt",
        encoder_pixel_format(&encoder[1]),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        if fragmented {
            "frag_keyframe+empty_moov+default_base_moof"
        } else {
            "+faststart"
        },
        "-abort_on",
        "empty_output",
        "-progress",
        "pipe:1",
        "-f",
        "mp4",
    ])
    .arg(destination);
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(log)
        .spawn()
        .map_err(|error| launch_error("ffmpeg", error))?;
    crate::titles::job::adopt(&child);
    let stdout = BufReader::new(child.stdout.take().expect("FFmpeg stdout was piped"));
    let status = std::thread::scope(|scope| {
        let (send, receive) = std::sync::mpsc::channel();
        scope.spawn(move || {
            for line in stdout.lines().map_while(std::result::Result::ok) {
                if let Some(time) = line
                    .strip_prefix("out_time_us=")
                    .and_then(|value| value.parse::<f64>().ok())
                {
                    let _ = send.send(time);
                }
            }
        });
        loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
                break;
            }
            match receive.recv_timeout(Duration::from_millis(100)) {
                Ok(time) => on_progress((time / 1_000_000.0 / duration).clamp(0.0, 0.99)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        return Ok(status);
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        return Ok(status);
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
        }
        child.wait()
    })
    .map_err(|error| error.to_string())?;
    check_export(cancel)?;
    if !status.success() {
        return Err(read_process_error("Export failed", read_log));
    }
    Ok(())
}

pub(crate) fn read_process_error(context: &str, mut log: std::fs::File) -> String {
    use std::io::{Read, Seek};
    let mut details = Vec::new();
    let _ = log
        .rewind()
        .and_then(|()| log.take(32_768).read_to_end(&mut details));
    process_error(context, &details)
}

fn save_clip(clip: tempfile::NamedTempFile, folder: &Path, name: &str) -> Result<PathBuf> {
    let mut clip = clip;
    for copy in 1..=10_000 {
        let filename = if copy == 1 {
            format!("{name}.mp4")
        } else {
            format!("{name} ({copy}).mp4")
        };
        let path = folder.join(filename);
        match clip.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                clip = error.file
            }
            Err(error) => return Err(format!("Could not save the clip: {}", error.error)),
        }
    }
    Err("Too many existing clips have the same name.".into())
}

fn export_name(title: Option<&str>, stem: &str, index: usize) -> String {
    let name: String = title
        .unwrap_or_default()
        .trim()
        .chars()
        .take(80)
        .map(|ch| {
            if ch.is_control() || "<>:\"/\\|?*".contains(ch) {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let name = name.trim_matches([' ', '.']);
    let name = match name.get(name.len().saturating_sub(4)..) {
        Some(extension) if extension.eq_ignore_ascii_case(".mp4") => {
            name[..name.len() - 4].trim_end_matches([' ', '.'])
        }
        _ => name,
    };
    let device = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        device.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        device.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    if name.is_empty() {
        format!("{stem} - Clip {:02}", index + 1)
    } else if reserved {
        format!("_{name}")
    } else {
        name.into()
    }
}

#[derive(Default)]
struct ClipMedia {
    music: Option<MusicMix>,
    assembly: Option<Assembly>,
}

fn resolve_clip_media(
    app: &AppHandle,
    clip: &ExportClip,
    assets: &mut AssetCache,
    music_paths: &mut HashMap<MusicTrack, Result<PathBuf>>,
    source_audio: bool,
    options: ExportOptions,
) -> Result<ClipMedia> {
    let music = clip
        .music
        .as_ref()
        .filter(|music| music.volume > 0)
        .map(|music| -> Result<MusicMix> {
            if music.volume > 100 {
                return Err("Music volume must be between 0 and 100%.".into());
            }
            let path = music_paths
                .entry(music.track.clone())
                .or_insert_with(|| music.track.path(app))
                .clone()?;
            Ok(MusicMix {
                path,
                volume: music.volume,
                source_audio,
                start: if music.start.is_finite() && music.start >= 0.0 {
                    music.start
                } else {
                    0.0
                },
                fade: music.fade,
            })
        })
        .transpose()?;
    let assembly = bookends::resolve(&clip.bookends, assets, source_audio, options.format, options.height())?;
    Ok(ClipMedia { music, assembly })
}

fn encode_batch(
    path: &Path,
    folder: &Path,
    clips: &[ExportClip],
    options: ExportOptions,
    media: Option<&[Result<ClipMedia>]>,
    encoders: &EncoderCache,
    cancel: &AtomicBool,
    control: &ExportControl,
    workers: usize,
    mut progress: impl FnMut(Progress),
) -> Result<Vec<ClipExport>> {
    let finish = options.finish()?;
    let filter = sized_filter(options.format, options.height(), options.framing, options.position)?;
    let matrix = if clips.iter().all(|clip| clip.color.is_empty()) { "" } else { source_color_matrix(path) };
    let stem: String = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .take(60)
        .collect();
    let hardware = if cancel.load(Ordering::Relaxed) {
        Vec::new()
    } else {
        encoders
            .lock()
            .map_err(|error| error.to_string())?
            .entry((options.quality, options.format))
            .or_insert_with(|| available_hardware_encoders(options.quality, options.format))
            .clone()
    };
    let mut results = vec![None; clips.len()];
    let job_threads = threads_per_job(
        std::thread::available_parallelism().map_or(1, usize::from),
        workers,
    );
    export_batch::run(
        clips.len(),
        workers,
        |index, report| -> Result<(u64, &'static str, String)> {
            // This clip's own switch. Canceling everything sets all of them too.
            let stop = control.units.get(index).unwrap_or(cancel);
            check_export(stop)?;
            let clip = &clips[index];
            let graded;
            let filter = match grade(&clip.color, matrix)? {
                Some(grade) => {
                    graded = graded_filter(options.format, options.height(), options.framing, options.position, Some(&grade))?;
                    &graded
                }
                None => &filter,
            };
            let empty = ClipMedia::default();
            let media = match media {
                Some(media) => media[index].as_ref().map_err(Clone::clone)?,
                None => &empty,
            };
            // A ripple-deleted video carries all kept source ranges in one
            // export entry. They are joined inside the single encode, so the
            // export still writes exactly one file with all bookends and music
            // attached, and the footage is only decoded and encoded once.
            let (parts, main_range) = match clip.segments.as_deref() {
                Some(segments) if segments.len() > 1 => (
                    Some(segments),
                    Clip {
                        start: 0.0,
                        end: segments
                            .iter()
                            .map(|segment| (segment.end - segment.start).max(0.0))
                            .sum(),
                    },
                ),
                Some([only]) => (None, *only),
                _ => (None, clip.range),
            };
            let output = tempfile::Builder::new()
                .prefix(".minividcut-")
                .suffix(".mp4")
                .tempfile_in(folder)
                .map_err(|error| format!("Could not write in this folder: {error}"))?;
            let captions = CaptionLayers {
                legacy: clip.captions.as_ref().map(|track| (track, options.format)),
                overlay: clip.overlay.as_ref(),
                design: clip.design_overlay.as_deref(),
            };
            // A clip that is uploaded while it is made is shared with the uploader from the start.
            let growth = control.stream.map(|announce| {
                let growth = Growth::new(output.path());
                announce(index, growth.clone());
                growth
            });
            let attempts = std::cell::Cell::new(0u32);
            let furthest = std::cell::Cell::new(0.0_f64);
            let encoded = encode_with_fallback(&hardware, options.quality.args(), |args| {
                // A second encoder rewrites the file from the beginning, so what was
                // already read no longer matches it. The upload is told to give up on streaming.
                if attempts.replace(attempts.get() + 1) > 0 {
                    if let Some(growth) = &growth {
                        growth.restart();
                    }
                }
                encode_with_threads(
                    path,
                    main_range,
                    parts,
                    filter,
                    args,
                    output.path(),
                    captions,
                    media.music.as_ref(),
                    media.assembly.as_ref().map(|assembly| (assembly, None)),
                    stop,
                    job_threads,
                    growth.is_some(),
                    finish,
                    export_rate(clip.rate),
                    |fraction| {
                        if fraction > furthest.get() {
                            furthest.set(fraction);
                            if let Some(growth) = &growth {
                                growth.set_fraction(fraction);
                            }
                            report(fraction);
                        }
                    },
                )
            });
            let encoder = match encoded {
                Ok(encoder) => encoder,
                Err(error) => {
                    if let Some(growth) = &growth {
                        if error == EXPORT_CANCELED {
                            growth.cancel();
                        } else {
                            growth.fail();
                        }
                    }
                    return Err(error);
                }
            };
            let bytes = output
                .as_file()
                .metadata()
                .map_err(|error| error.to_string())?
                .len();
            if let Err(error) = check_export(stop) {
                if let Some(growth) = &growth {
                    growth.cancel();
                }
                return Err(error);
            }
            let saved = save_clip(
                output,
                folder,
                &export_name(clip.title.as_deref(), &stem, index),
            );
            // The file is complete: tell the uploader its real size, and the name it can be found under later.
            if let Some(growth) = &growth {
                match &saved {
                    Ok(saved) => growth.finish_as(bytes, saved),
                    Err(_) => growth.fail(),
                }
            }
            let saved = saved?;
            Ok((bytes, encoder, saved.to_string_lossy().into_owned()))
        },
        |index, event| {
            let state = match event {
                Update::Encoding(_) if cancel.load(Ordering::Relaxed) => return,
                Update::Encoding(fraction) => ClipExport::Encoding { fraction },
                Update::Finished(result) => {
                    let state = match result {
                        Ok((bytes, encoder, path)) => ClipExport::Saved {
                            bytes,
                            encoder,
                            path,
                        },
                        Err(error) if error == EXPORT_CANCELED => ClipExport::Canceled,
                        Err(error) => ClipExport::Failed { error },
                    };
                    results[index] = Some(state.clone());
                    state
                }
            };
            progress(Progress { index, state });
        },
    );
    results
        .into_iter()
        .map(|result| result.ok_or_else(|| "An export worker did not finish.".into()))
        .collect()
}

/// Probe hardware encoders ahead of the first export so the first batch does
/// not pay the cost of spawning several short FFmpeg processes.
#[tauri::command]
pub async fn warm_encoders(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let exports = app.state::<Exports>();
        for format in [Format::Landscape, Format::Portrait] {
            for quality in [Quality::Compact, Quality::Compatible, Quality::Lossless] {
                let key = (quality, format);
                if exports
                    .encoders
                    .lock()
                    .is_ok_and(|cache| cache.contains_key(&key))
                {
                    continue;
                }
                let found = tauri::async_runtime::spawn_blocking(move || {
                    available_hardware_encoders(quality, format)
                })
                .await;
                if let (Ok(found), Ok(mut cache)) = (found, exports.encoders.lock()) {
                    cache.entry(key).or_insert(found);
                }
            }
        }
    });
}

// Keep the short independent of the source and the user's last export folder.
// Captions travel separately as editable cues in the edit document.
fn render_edit_clip(
    path: &Path,
    mut parts: Vec<Clip>,
    duration: f64,
    filter: &str,
    dir: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Result<(tempfile::TempPath, VideoInfo)> {
    let path = source(path)?;
    let partial = linked_import_group(&path).is_some()
        && path.file_name().is_some_and(|name| name == "Ready footage.mp4");
    let current = if partial { probe_ready_video(path.clone())? } else { probe(path.clone())? };
    if !duration.is_finite() || (current.duration - duration).abs() > (current.duration * 0.001).max(0.05) {
        return Err("The source video changed. Reopen it before editing.".into());
    }
    if parts.is_empty() || (partial && parts.iter().any(|p| p.end > current.duration)) {
        return Err("Choose a clip with ready footage.".into());
    }
    for part in &mut parts {
        validate_clips(std::slice::from_mut(part), current.duration)?;
    }
    let range = if parts.len() == 1 {
        parts[0]
    } else {
        Clip { start: 0.0, end: parts.iter().map(|p| p.end - p.start).sum() }
    };
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = tempfile::Builder::new()
        .prefix("Clip-")
        .suffix(".mp4")
        .tempfile_in(dir)
        .map_err(|e| e.to_string())?
        .into_temp_path();
    let cpus = std::thread::available_parallelism().map_or(1, usize::from);
    encode_with_threads(
        &path, range, (parts.len() > 1).then_some(parts.as_slice()), filter,
        Quality::Compatible.args(), &file, CaptionLayers::default(), None, None,
        cancel, threads_per_job(cpus, 1), false, Finish::default(), 1.0, progress,
    )?;
    let info = probe(file.to_path_buf())?;
    check_export(cancel)?;
    Ok((file, info))
}

#[tauri::command]
pub async fn clip_to_edit(
    app: AppHandle,
    path: PathBuf,
    parts: Vec<Clip>,
    duration: f64,
    options: ExportOptions,
    job_id: String,
    progress: Channel<f64>,
) -> Result<VideoInfo> {
    background(move || {
        let exports = app.state::<Exports>();
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut active = exports.batch.lock().map_err(|e| e.to_string())?;
            if active.is_some() {
                return Err("An export is already running.".into());
            }
            *active = Some(ActiveExport {
                id: job_id,
                all: cancel.clone(),
                units: Arc::new(Vec::new()),
            });
        }
        let _job = ExportJob(&exports.batch);
        let _ = progress.send(0.0);
        let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("edit-clips");
        let frame = sized_filter(options.format, BASE_HEIGHT, options.framing, options.position)?;
        let (file, info) = render_edit_clip(&path, parts, duration, &frame, &dir, &cancel, |fraction| {
            let _ = progress.send(fraction);
        })?;
        allow_asset(app.clone(), file.to_path_buf())?;
        file.keep().map_err(|e| e.to_string())?;
        Ok(info)
    }).await
}

#[tauri::command]
pub async fn export_clips(
    app: AppHandle,
    path: PathBuf,
    folder: PathBuf,
    mut clips: Vec<ExportClip>,
    options: ExportOptions,
    progress: Channel<Option<Progress>>,
    job_id: String,
    duration: f64,
    stream: Option<bool>,
) -> Result<Vec<ClipExport>> {
    background(move || {
        let exports = app.state::<Exports>();
        let streams = app.state::<Streams>();
        let job = job_id.clone();
        let cancel = Arc::new(AtomicBool::new(false));
        let unit_cancels: Arc<Vec<AtomicBool>> =
            Arc::new(clips.iter().map(|_| AtomicBool::new(false)).collect());
        {
            let mut active = exports.batch.lock().map_err(|error| error.to_string())?;
            if active.is_some() {
                return Err("An export is already running.".into());
            }
            *active = Some(ActiveExport {
                id: job_id,
                all: cancel.clone(),
                units: unit_cancels.clone(),
            });
        }
        let _job = ExportJob(&exports.batch);
        options.finish()?;
        let _ = progress.send(None);
        let path = source(&path)?;
        if !duration.is_finite() || duration <= 0.0 {
            return Err("Invalid video duration.".into());
        }
        // The source can be replaced between opening it and exporting. Verify
        // its identity so clip ranges cannot be applied to a different file.
        let partial = linked_import_group(&path).is_some()
            && path.file_name().is_some_and(|name| name == "Ready footage.mp4");
        let current = if partial { probe_ready_video(path.clone())? } else { probe(path.clone())? };
        let tolerance = (current.duration * 0.001).max(0.05);
        if (current.duration - duration).abs() > tolerance {
            return Err("The source video changed. Reopen it before exporting.".into());
        }
        validate_export_footage(&mut clips, current.duration, partial)?;
        let overlays = app.state::<CaptionOverlays>();
        let (width, height) = match options.format {
            Format::Landscape => (1920, 1080),
            Format::Portrait => (1080, 1920),
        };
        let mut designs = HashMap::<String, Arc<Overlay>>::new();
        for clip in &mut clips {
            if let Some(id) = &clip.overlay_id {
                let overlay = overlays.take(id)?;
                if !overlay.fits(width, height) {
                    return Err("Caption artwork falls outside the output frame.".into());
                }
                clip.overlay = Some(overlay);
            }
            if let Some(id) = clip.design_overlay_id.take() {
                let design = match designs.get(&id) {
                    Some(prepared) => Arc::clone(prepared),
                    None => {
                        let prepared = overlays.take(&id)?;
                        if !prepared.fits(width, height) {
                            return Err("Design artwork falls outside the output frame.".into());
                        }
                        let prepared = Arc::new(prepared);
                        designs.insert(id, Arc::clone(&prepared));
                        prepared
                    }
                };
                clip.design_overlay = Some(design);
            }
        }
        if !folder.is_absolute() || !folder.is_dir() {
            return Err("Choose an existing export folder.".into());
        }
        if clips.iter().any(|clip| {
            clip.overlay.is_none()
                && clip
                    .captions
                    .as_ref()
                    .is_some_and(|track| !track.cues.is_empty())
        }) {
            let filters = output(
                command("ffmpeg").args(["-hide_banner", "-filters"]),
                "ffmpeg",
                "Could not list video filters",
            )?;
            if !String::from_utf8_lossy(&filters.stdout)
                .lines()
                .any(|line| line.split_whitespace().nth(1) == Some("ass"))
            {
                return Err("Captioned exports require an FFmpeg build with libass.".into());
            }
        }
        let cpus = std::thread::available_parallelism().map_or(1, usize::from);
        let workers = export_batch::worker_count(clips.len(), cpus);
        let source_audio = clips.iter().any(|clip| {
            clip.bookends.configured() || clip.music.as_ref().is_some_and(|music| music.volume > 0)
        }) && audio_stream(&path, None)?;
        let mut assets = AssetCache::default();
        let mut music_paths = HashMap::new();
        let media = clips
            .iter()
            .map(|clip| {
                check_export(&cancel)?;
                resolve_clip_media(
                    &app,
                    clip,
                    &mut assets,
                    &mut music_paths,
                    source_audio,
                    options,
                )
            })
            .collect::<Vec<_>>();
        // Clips written to be uploaded as they are made are shared by id with the uploader.
        let announce = |index: usize, growth: Arc<Growth>| {
            let id = format!("{job}:{index}");
            streams.insert(id.clone(), growth);
            let _ = progress.send(Some(Progress {
                index,
                state: ClipExport::Streaming { id },
            }));
        };
        let control = ExportControl {
            units: &unit_cancels,
            stream: stream
                .unwrap_or(false)
                .then_some(&announce as &(dyn Fn(usize, Arc<Growth>) + Sync)),
        };
        let results = encode_batch(
            &path,
            &folder,
            &clips,
            options,
            Some(&media),
            &exports.encoders,
            &cancel,
            &control,
            workers,
            |event| {
                let _ = progress.send(Some(event));
            },
        )?;
        for index in 0..clips.len() {
            streams.remove(&format!("{job}:{index}"));
        }
        if results
            .iter()
            .any(|state| matches!(state, ClipExport::Saved { .. }))
        {
            *exports.folder.lock().map_err(|error| error.to_string())? = Some(folder);
        }
        Ok(results)
    })
    .await
}

/// Stops the whole export, or only the clips in `indices` (positions in the
/// list that was exported). A clip that has not started never will, and one
/// that is encoding is stopped at once; the others are not touched.
#[tauri::command]
pub fn cancel_export(app: AppHandle, job_id: String, indices: Option<Vec<usize>>) -> Result<()> {
    let exports = app.state::<Exports>();
    let active = exports.batch.lock().map_err(|error| error.to_string())?;
    if let Some(job) = active.as_ref().filter(|job| job.id == job_id) {
        stop_clips(job, indices.as_deref());
    }
    Ok(())
}

impl Exports {
    pub(crate) fn running(&self) -> bool {
        self.batch.lock().is_ok_and(|active| active.is_some())
    }

    /// Stops every clip that is being made.
    pub(crate) fn stop(&self) {
        if let Ok(active) = self.batch.lock() {
            if let Some(job) = active.as_ref() {
                stop_clips(job, None);
            }
        }
    }
}

fn stop_clips(job: &ActiveExport, indices: Option<&[usize]>) {
    match indices {
        None => {
            job.all.store(true, Ordering::Relaxed);
            job.units
                .iter()
                .for_each(|unit| unit.store(true, Ordering::Relaxed));
        }
        Some(indices) => indices
            .iter()
            .filter_map(|index| job.units.get(*index))
            .for_each(|unit| unit.store(true, Ordering::Relaxed)),
    }
}

#[tauri::command]
pub fn open_export_folder(app: AppHandle) -> Result<()> {
    let folder = app
        .state::<Exports>()
        .folder
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or("Export a clip first.")?;
    app.opener()
        .open_path(folder.to_string_lossy(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_disk_is_named_instead_of_quoted() {
        let said = b"[out#0/mp4 @ 0x1] Error writing trailer: No space left on device\nConversion failed!\n";
        assert_eq!(super::process_error("Export failed", said), "Export failed. The disk is full. Free some space and try again.");
        assert_eq!(super::process_error("Export failed", b"bad input\n"), "Export failed. bad input");
    }

    #[test]
    fn a_joined_clip_cannot_export_source_footage_that_is_still_loading() {
        let clip: ExportClip = serde_json::from_value(serde_json::json!({
            "start": 0.0, "end": 2.0,
            "segments": [{"start": 0.0, "end": 1.0}, {"start": 5.0, "end": 6.0}]
        })).unwrap();
        let mut clips = [clip];
        assert!(validate_export_footage(&mut clips, 5.99, true).unwrap_err().contains("still loading"));
        assert!(validate_export_footage(&mut clips, 6.0, true).is_ok());
    }

    #[test]
    fn managed_snapshots_are_bound_to_one_download_group() {
        assert_eq!(linked_import_group(Path::new("root/ready-video-current--snapshot/Ready footage.mp4")), Some("video-current"));
        assert_eq!(linked_import_group(Path::new("root/video-current/Imported video.mp4")), Some("video-current"));
        assert_ne!(linked_import_group(Path::new("root/video-other/Imported video.mp4")), Some("video-current"));
        assert!(linked_import_group(Path::new("root/ready-legacy/Ready footage.mp4")).is_none());
    }

    #[test]
    fn exports_a_ready_clip_from_a_fragmented_download_snapshot() {
        use std::io::{Read, Write};

        let folder = tempfile::tempdir().unwrap();
        let complete = folder.path().join("complete.mp4");
        let transfer = folder.path().join("transfer.mp4");
        let snapshot = folder.path().join("ready.mp4");
        output(
            ffmpeg()
                .args([
                    "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24",
                    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                    "-t", "8", "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", "-g", "24", "-c:a", "aac",
                    "-movflags", "+empty_moov+frag_keyframe+default_base_moof",
                ])
                .arg(&complete),
            "ffmpeg",
            "Could not make a fragmented test source",
        ).unwrap();
        let bytes = std::fs::metadata(&complete).unwrap().len();
        let received = bytes / 2;
        let mut origin = std::fs::File::open(&complete).unwrap();
        let mut writer = std::fs::File::create(&transfer).unwrap();
        assert_eq!(std::io::copy(&mut (&mut origin).take(received), &mut writer).unwrap(), received);
        writer.flush().unwrap();
        let mut snapshot_writer = std::fs::File::create(&snapshot).unwrap();
        let ready = crate::progressive_video::copy_fragment_prefix(
            std::fs::File::open(&transfer).unwrap(), received, &mut snapshot_writer,
        ).unwrap().expect("at least one segment must be ready before EOF");
        drop(snapshot_writer);
        assert!(ready < received);
        let media = probe(snapshot.clone()).unwrap();
        assert!((2.0..8.0).contains(&media.duration));
        assert!(probe_ready_video(snapshot.clone()).unwrap().duration <= media.duration);

        let cut = |source: &Path, title: &str| {
            let clips = [ExportClip {
                range: Clip { start: 0.7, end: 1.9 },
                title: Some(title.into()),
                captions: None,
                overlay_id: None,
                overlay: None,
                design_overlay_id: None,
                design_overlay: None,
                music: None,
                bookends: Bookends::default(),
                segments: None,
                rate: None,
                color: Vec::new(),
            }];
            let result = encode_batch(
                source, folder.path(), &clips,
                ExportOptions {
                    format: Format::Landscape, framing: Framing::Fill,
                    position: FramePosition { x: 50, y: 50 },
                    quality: Quality::Compact, height: None, fps: None, loudness: None,
                },
                None, &EncoderCache::default(), &AtomicBool::new(false), &ExportControl::default(), 1, |_| {},
            ).unwrap();
            assert!(matches!(result[0], ClipExport::Saved { .. }));
            let mut verify = ffmpeg();
            input(&mut verify, &folder.path().join(format!("{title}.mp4")))
                .args(["-map", "0:v:0", "-map", "0:a:0", "-f", "streamhash", "-"]);
            output(&mut verify, "ffmpeg", "Could not decode export").unwrap().stdout
        };
        let early = cut(&snapshot, "early");
        assert_eq!(std::fs::metadata(&transfer).unwrap().len(), received);
        assert_eq!(std::io::copy(&mut origin, &mut writer).unwrap(), bytes - received);
        drop(writer);
        let full = cut(&transfer, "full");
        assert_eq!(early, full, "ready clip must contain the same video and audio as the full-source cut");
    }

    #[test]
    fn launches_bundled_media_tools_by_absolute_path() {
        let executable = std::env::current_exe().unwrap();
        for tool in ["ffmpeg", "ffprobe"] {
            let mut cmd = command(tool);
            let program = Path::new(cmd.get_program()).to_path_buf();
            assert!(program.is_absolute());
            assert_eq!(
                program.file_name().unwrap().to_string_lossy(),
                format!("{tool}{}", std::env::consts::EXE_SUFFIX)
            );
            assert!(program.is_file());
            assert!(executable.starts_with(program.parent().unwrap()));

            let version = output(
                cmd.arg("-version").env("PATH", ""),
                tool,
                "Version check failed",
            )
            .unwrap();
            assert!(
                String::from_utf8_lossy(&version.stdout).starts_with(&format!("{tool} version "))
            );
        }
    }

    #[test]
    fn validates_ranges_and_clamps_container_rounding() {
        let mut clip = [Clip {
            start: 1.0,
            end: 3.02,
        }];
        assert!(validate_clips(&mut clip, 3.0).is_ok());
        assert_eq!(clip[0].end, 3.0);
        for invalid in [
            Clip {
                start: f64::NAN,
                end: 3.0,
            },
            Clip {
                start: 2.99,
                end: 3.0,
            },
            Clip {
                start: 0.0,
                end: 3.1,
            },
        ] {
            assert!(validate_clips(&mut [invalid], 3.0).is_err());
        }
    }

    #[test]
    fn batches_thumbnails_in_requested_order() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=160x90:rate=10",
                    "-t",
                    "2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let times = [0.2, 1.2, 0.7];
        let broken = folder.path().join("broken.mp4");
        std::fs::write(&broken, b"not a video").unwrap();
        assert!(!thumbnail_batch(&broken, &[0.0, 1.0]).unwrap_err().is_empty(), "blanks come with a reason");
        let frames = thumbnail_batch(&source, &times).unwrap();
        assert_eq!(frames.len(), times.len());
        assert!(frames
            .iter()
            .all(|frame| frame.starts_with("data:image/jpeg;base64,")));
        assert_ne!(frames[0], frames[1]);
    }

    #[test]
    fn preserves_existing_files_when_export_names_collide() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("test.mp4"), "original").unwrap();
        let temporary = tempfile::NamedTempFile::new_in(folder.path()).unwrap();
        let path = save_clip(temporary, folder.path(), "test").unwrap();
        assert_eq!(path.file_name().unwrap(), "test (2).mp4");
        assert_eq!(
            std::fs::read_to_string(folder.path().join("test.mp4")).unwrap(),
            "original"
        );
    }

    #[test]
    fn speed_settings_are_read_safely() {
        assert_eq!(export_rate(None), 1.0);
        assert_eq!(export_rate(Some(2.0)), 2.0);
        for bad in [f64::NAN, f64::INFINITY, 0.0, -1.0, 0.1, 5.0] {
            assert_eq!(export_rate(Some(bad)), 1.0, "{bad}");
        }
        assert_eq!(atempo_chain(1.5), "atempo=1.500000");
        assert_eq!(atempo_chain(2.0), "atempo=2.000000");
        assert_eq!(atempo_chain(3.0), "atempo=2,atempo=1.500000");
        assert_eq!(atempo_chain(4.0), "atempo=2,atempo=2.000000");
        assert_eq!(atempo_chain(0.25), "atempo=0.5,atempo=0.500000");
        assert_eq!(atempo_chain(0.75), "atempo=0.750000");
        assert_eq!(parse_frame_rate("30000/1001"), 30000.0 / 1001.0);
        assert_eq!(parse_frame_rate("120/1"), 60.0);
        assert_eq!(parse_frame_rate("12/1"), 24.0);
        for odd in ["", "0/0", "N/A", "abc/1"] {
            assert_eq!(parse_frame_rate(odd), 30.0, "{odd:?}");
        }
    }

    fn stream_fact(path: &Path, select: &str, entry: &str, count: bool) -> String {
        let mut cmd = command("ffprobe");
        cmd.args(["-v", "error", "-select_streams", select]);
        if count {
            cmd.arg("-count_frames");
        }
        let probe = output(
            cmd.args(["-show_entries", entry, "-of", "csv=p=0"]).arg(path),
            "ffprobe",
            "Could not read the test file",
        )
        .unwrap();
        String::from_utf8_lossy(&probe.stdout).trim().to_owned()
    }

    fn sped_export(source: &Path, range: Clip, parts: Option<&[Clip]>, rate: f64, music: Option<&MusicMix>, out: &Path) {
        encode_with_threads(
            source,
            range,
            parts,
            &filter(Format::Landscape, Framing::Fit, FramePosition { x: 50, y: 50 }).unwrap(),
            Quality::Compatible.args(),
            out,
            CaptionLayers::default(),
            music,
            None,
            &AtomicBool::new(false),
            DEFAULT_JOB_THREADS,
            false,
            Finish::default(),
            rate,
            |_| {},
        )
        .unwrap();
    }

    #[test]
    fn a_clip_exports_at_its_speed_with_picture_and_sound_together() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        let silent = folder.path().join("silent.mp4");
        for (target, sound) in [(&source, true), (&silent, false)] {
            let mut fixture = ffmpeg();
            fixture.args(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24"]);
            if sound {
                fixture.args(["-f", "lavfi", "-i", "sine=frequency=440"]);
            }
            fixture.args(["-t", "4", "-c:v", "libx264"]);
            if sound {
                fixture.args(["-c:a", "aac"]);
            }
            fixture.arg(target);
            output(&mut fixture, "ffmpeg", "Could not create test video").unwrap();
        }
        let two_seconds = Clip { start: 1.0, end: 3.0 };
        let close = |value: String, expected: f64| {
            let value: f64 = value.parse().unwrap();
            assert!((value - expected).abs() < 0.1, "{value} is not near {expected}");
        };
        // Twice as fast: half as long, sound as long as the picture, and the frame rate is kept.
        let fast = folder.path().join("fast.mp4");
        sped_export(&source, two_seconds, None, 2.0, None, &fast);
        close(stream_fact(&fast, "v:0", "stream=duration", false), 1.0);
        close(stream_fact(&fast, "a:0", "stream=duration", false), 1.0);
        let frames: f64 = stream_fact(&fast, "v:0", "stream=nb_read_frames", true).parse().unwrap();
        assert!((frames - 24.0).abs() <= 2.0, "{frames} frames");
        // Half speed: twice as long, with frames repeated so the rate holds at the source's.
        let slow = folder.path().join("slow.mp4");
        sped_export(&source, two_seconds, None, 0.5, None, &slow);
        close(stream_fact(&slow, "v:0", "stream=duration", false), 4.0);
        close(stream_fact(&slow, "a:0", "stream=duration", false), 4.0);
        let frames: f64 = stream_fact(&slow, "v:0", "stream=nb_read_frames", true).parse().unwrap();
        assert!((frames - 96.0).abs() <= 3.0, "{frames} frames");
        // Several kept ranges joined into one clip are sped as one.
        let parts = [Clip { start: 0.0, end: 1.0 }, Clip { start: 2.0, end: 3.0 }];
        let joined = folder.path().join("joined.mp4");
        sped_export(&source, Clip { start: 0.0, end: 2.0 }, Some(&parts), 2.0, None, &joined);
        close(stream_fact(&joined, "v:0", "stream=duration", false), 1.0);
        close(stream_fact(&joined, "a:0", "stream=duration", false), 1.0);
        // Music is mixed at normal speed over the sped-up file and the length follows the file.
        let track = folder.path().join("track.m4a");
        let mut make_track = ffmpeg();
        make_track.args(["-f", "lavfi", "-i", "sine=frequency=220", "-t", "1", "-c:a", "aac"]).arg(&track);
        output(&mut make_track, "ffmpeg", "Could not create test music").unwrap();
        let music = MusicMix { path: track, volume: 50, source_audio: true, start: 0.0, fade: false };
        let mixed = folder.path().join("mixed.mp4");
        sped_export(&source, two_seconds, None, 2.0, Some(&music), &mixed);
        close(stream_fact(&mixed, "v:0", "stream=duration", false), 1.0);
        close(stream_fact(&mixed, "a:0", "stream=duration", false), 1.0);
        // A video with no sound is sped up without trying to change a sound it does not have.
        let quiet = folder.path().join("quiet.mp4");
        sped_export(&silent, two_seconds, None, 2.0, None, &quiet);
        close(stream_fact(&quiet, "v:0", "stream=duration", false), 1.0);
        assert!(stream_fact(&quiet, "a:0", "stream=index", false).is_empty());
        // Normal speed is untouched: same length as before this setting existed.
        let normal = folder.path().join("normal.mp4");
        sped_export(&source, two_seconds, None, 1.0, None, &normal);
        close(stream_fact(&normal, "v:0", "stream=duration", false), 2.0);
    }

    #[test]
    fn a_clip_exports_at_the_chosen_size_frame_rate_and_loudness() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "320x180", 4, true);
        let export = |title: &str, change: &dyn Fn(&mut ExportOptions)| {
            let mut options = compact_landscape();
            change(&mut options);
            let clips = [plain_export_clip(0.0, 3.0, title)];
            let units = [AtomicBool::new(false)];
            // An empty list of hardware encoders, so every computer makes these the same way.
            let encoders = Mutex::new(HashMap::from([((options.quality, options.format), Vec::new())]));
            let made = encode_batch(&source, folder.path(), &clips, options, None, &encoders, &AtomicBool::new(false),
                &ExportControl { units: &units, stream: None }, 1, |_| {});
            made.map(|states| match states.into_iter().next() {
                Some(ClipExport::Saved { path, .. }) => PathBuf::from(path),
                _ => panic!("{title} was not saved"),
            })
        };
        let size = |path: &Path| probe(path.to_path_buf()).map(|info| (info.width, info.height)).unwrap();
        let small = export("Small", &|options| { options.height = Some(720); options.fps = Some(24); options.loudness = Some(-23.0); }).unwrap();
        assert_eq!(size(&small), (1280, 720));
        let frames: f64 = stream_fact(&small, "v:0", "stream=nb_read_frames", true).parse().unwrap();
        assert!((frames - 72.0).abs() <= 1.0, "{frames} frames");
        let tall = export("Tall", &|options| { options.format = Format::Portrait; options.height = Some(1440); options.loudness = Some(-14.0); }).unwrap();
        assert_eq!(size(&tall), (1440, 2560));
        let loudness = |path: &Path| crate::edit_assets::measure_loudness(path, 0.0, 3.0).unwrap().unwrap();
        let gap = loudness(&tall) - loudness(&small);
        assert!((gap - 9.0).abs() < 2.0, "the two loudness targets are 9 apart, got {gap}");
        assert!(export("Odd", &|options| options.height = Some(1000)).is_err());
    }

    /// Captions and designs are drawn for a 1080p frame, so another size must move and resize them with it.
    #[test]
    fn artwork_keeps_its_place_and_share_of_the_frame_at_every_size() {
        let finish = |height| ExportOptions { height: Some(height), ..compact_landscape() }.finish().unwrap();
        assert_eq!(finish(1080).overlay("[a]", 1, (100, 60), "eof_action=pass", "b"), "[a][1:v]overlay=x=100:y=60:eof_action=pass[b]");
        assert_eq!(finish(2160).overlay("[a]", 1, (100, 60), "eof_action=pass", "b"),
            "[1:v]scale=iw*2.000000:ih*2.000000[b_art];[a][b_art]overlay=x=200:y=120:eof_action=pass[b]");
        let folder = tempfile::tempdir().unwrap();
        let picture = folder.path().join("out.png");
        // A white 200x100 box at 300,150 on black, exported at 720p, covers two thirds of that at 200,100.
        let graph = format!("{};[done]null[out]", finish(720).overlay("[0:v]", 1, (300, 150), "eof_action=repeat", "done"));
        output(ffmpeg().args(["-f", "lavfi", "-i", "color=black:s=1280x720:d=1", "-f", "lavfi", "-i", "color=white:s=200x100:d=1"])
            .args(["-filter_complex", &graph, "-map", "[out]", "-frames:v", "1"]).arg(&picture), "ffmpeg", "Could not draw").unwrap();
        let light = |x: u32, y: u32| output(ffmpeg().arg("-i").arg(&picture)
            .args(["-vf", &format!("crop=2:2:{x}:{y},format=gray"), "-f", "rawvideo", "pipe:1"]), "ffmpeg", "Could not read").unwrap().stdout[0];
        assert!(light(204, 104) > 200 && light(326, 160) > 200, "the box is inside its place");
        assert!(light(192, 104) < 50 && light(340, 104) < 50 && light(204, 172) < 50, "and nowhere else");
    }

    #[test]
    fn a_clip_exports_with_the_colors_its_preview_shows() {
        // Sepia, more saturation, a turn of the hue, less contrast and more brightness, as `colorSteps` sends them.
        let steps: Vec<ColorStep> = serde_json::from_value(serde_json::json!([
            { "matrix": [0.80576, 0.24608, 0.06048, 0.11168, 0.89952, 0.05376, 0.08704, 0.17088, 0.72192] },
            { "matrix": [1.25184, -0.2288, -0.02304, -0.06816, 1.0912, -0.02304, -0.06816, -0.2288, 1.29696] },
            { "matrix": [0.895662, -0.186935, 0.291273, 0.054617, 1.029311, -0.083928, -0.232770, 0.255945, 0.976825] },
            { "gain": 0.75, "offset": 0.125 },
            { "gain": 1.25, "offset": 0.0 }
        ])).unwrap();
        let expected = |pixel: [f64; 3]| steps.iter().fold(pixel, |p, step| {
            let next = match step {
                ColorStep::Mix { matrix: m } => [0, 3, 6].map(|row| m[row] * p[0] + m[row + 1] * p[1] + m[row + 2] * p[2]),
                ColorStep::Level { gain, offset } => p.map(|value| value * gain + offset),
            };
            next.map(|value| value.clamp(0.0, 1.0))
        });
        let folder = tempfile::tempdir().unwrap();
        // One tagged as high definition and one that says nothing, which is read as standard definition.
        for (name, size, tag) in [("tagged", "1280x720", Some("bt709")), ("untagged", "640x360", None)] {
            let source = folder.path().join(format!("{name}.mp4"));
            let mut fixture = ffmpeg();
            let matrix = tag.unwrap_or("bt601");
            fixture.args(["-f", "lavfi", "-i", &format!("rgbtestsrc=size={size}:rate=10,eq=saturation=0.6,scale=out_color_matrix={matrix},format=yuv420p,setparams=colorspace={}", tag.unwrap_or("unknown")),
                "-t", "0.5", "-c:v", "libx264", "-qp", "0"]).arg(&source);
            output(&mut fixture, "ffmpeg", "Could not create test video").unwrap();
            assert_eq!(source_color_matrix(&source), matrix);
            // Fitted upright, so there are black bars above and below the picture.
            let frame = |color: Vec<ColorStep>, title: &str| {
                let clips = [ExportClip { color, ..plain_export_clip(0.0, 0.5, title) }];
                let result = encode_batch(&source, folder.path(), &clips,
                    ExportOptions { format: Format::Portrait, framing: Framing::Fit, position: FramePosition { x: 50, y: 50 }, quality: Quality::Lossless, height: None, fps: None, loudness: None, },
                    None, &EncoderCache::default(), &AtomicBool::new(false), &ExportControl::default(), 1, |_| {}).unwrap();
                assert!(matches!(result[0], ClipExport::Saved { .. }));
                let mut read = ffmpeg();
                input(&mut read, &folder.path().join(format!("{title}.mp4")))
                    .args(["-frames:v", "1", "-vf", &format!("scale=in_color_matrix={matrix},format=rgb24"), "-f", "rawvideo", "-"]);
                output(&mut read, "ffmpeg", "Could not read the export").unwrap().stdout
            };
            let plain = frame(Vec::new(), &format!("{name} plain"));
            let graded = frame(steps.clone(), &format!("{name} graded"));
            let at = |frame: &[u8], x: usize, y: usize| [0, 1, 2].map(|channel| f64::from(frame[(y * 1080 + x) * 3 + channel]) / 255.0);
            for y in [760, 960, 1160] {
                let (before, after) = (at(&plain, 540, y), at(&graded, 540, y));
                let wanted = expected(before);
                assert!(before.iter().zip(&after).any(|(a, b)| (a - b).abs() > 0.04), "{name} at {y} did not change");
                for channel in 0..3 {
                    assert!((after[channel] - wanted[channel]).abs() < 5.0 / 255.0, "{name} at {y}: {before:?} became {after:?}, not {wanted:?}");
                }
            }
            assert!(at(&graded, 540, 100).iter().all(|value| *value < 3.0 / 255.0), "the bars must stay black");
        }
    }

    #[test]
    fn a_color_the_app_could_not_have_sent_is_refused() {
        for bad in [ColorStep::Level { gain: f64::NAN, offset: 0.0 }, ColorStep::Level { gain: 9.0, offset: 0.0 }, ColorStep::Mix { matrix: [3.0; 9] }] {
            assert!(grade(&[bad], "bt709").is_err());
        }
        assert!(grade(&[], "bt709").unwrap().is_none());
    }

    #[test]
    fn exports_both_frames_with_trimmed_audio() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source with spaces.mp4");
        let mut fixture = ffmpeg();
        fixture
            .args([
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x180:rate=24",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440",
                "-t",
                "2",
                "-c:v",
                "libx264",
                "-c:a",
                "aac",
            ])
            .arg(&source);
        output(&mut fixture, "ffmpeg", "Could not create test video").unwrap();
        for (format, framing, dimensions) in [
            (Format::Portrait, Framing::Fill, (1080, 1920)),
            (Format::Landscape, Framing::Fit, (1920, 1080)),
        ] {
            let path = folder.path().join(format!("{}.mp4", dimensions.0));
            encode_clip(
                &source,
                Clip {
                    start: 0.5,
                    end: 1.5,
                },
                &filter(format, framing, FramePosition { x: 50, y: 50 }).unwrap(),
                Quality::Compatible,
                &path,
                CaptionLayers::default(),
                |_| {},
            )
            .unwrap();
            let info = probe(path.clone()).unwrap();
            assert_eq!((info.width, info.height), dimensions);
            assert!((info.duration - 1.0).abs() < 0.05);
            let audio = output(
                command("ffprobe")
                    .args([
                        "-v",
                        "error",
                        "-select_streams",
                        "a:0",
                        "-show_entries",
                        "stream=codec_name",
                        "-of",
                        "csv=p=0",
                    ])
                    .arg(path),
                "ffprobe",
                "No audio",
            )
            .unwrap();
            assert_eq!(String::from_utf8_lossy(&audio.stdout).trim(), "aac");
        }
    }

    #[test]
    fn composites_timed_captions_and_holds_design_until_the_end() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:s=320x180:r=30:d=2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&path),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let mut images = Vec::new();
        for color in ["black@0", "red", "blue", "lime@0.5"] {
            images.push(
                output(
                    ffmpeg().args([
                        "-f",
                        "lavfi",
                        "-i",
                        &format!("color={color}:s=80x40,format=rgba"),
                        "-frames:v",
                        "1",
                        "-threads",
                        "1",
                        "-c:v",
                        "png",
                        "-f",
                        "image2pipe",
                        "pipe:1",
                    ]),
                    "ffmpeg",
                    "Could not make test artwork",
                )
                .unwrap()
                .stdout,
            );
        }
        let design_image = images.pop().unwrap();
        let design_header = serde_json::to_vec(&serde_json::json!({
            "x": 440, "y": 320, "width": 80, "height": 40,
            "sizes": [design_image.len()],
            "frames": [{ "at": 0, "image": 0 }, { "at": 1, "image": 0 }],
        })).unwrap();
        let mut design_payload = (design_header.len() as u32).to_le_bytes().to_vec();
        design_payload.extend(design_header);
        design_payload.extend(design_image);
        let design = crate::caption_overlay::prepare(&design_payload).unwrap();
        let header = serde_json::to_vec(&serde_json::json!({
            "x": 240, "y": 320, "width": 80, "height": 40,
            "sizes": images.iter().map(Vec::len).collect::<Vec<_>>(),
            "frames": [{ "at": 0, "image": 0 }, { "at": 153, "image": 1 }, { "at": 365, "image": 2 }, { "at": 661, "image": 0 }]
        })).unwrap();
        let mut payload = (header.len() as u32).to_le_bytes().to_vec();
        payload.extend(header);
        payload.extend(images.into_iter().flatten());
        let overlay = crate::caption_overlay::prepare(&payload).unwrap();
        let destination = folder.path().join("captioned.mp4");
        let clip = Clip {
            start: 0.5,
            end: 1.5,
        };
        let filter = filter(
            Format::Landscape,
            Framing::Fill,
            FramePosition { x: 50, y: 50 },
        )
        .unwrap();
        let music_path = folder.path().join("music.wav");
        output(
            ffmpeg()
                .args(["-f", "lavfi", "-i", "sine=frequency=880", "-t", "0.25"])
                .arg(&music_path),
            "ffmpeg",
            "Could not create test music",
        )
        .unwrap();
        let music = MusicMix {
            path: music_path,
            volume: 15,
            source_audio: false,
            start: 0.0,
            fade: false,
        };
        encode_with(
            &path,
            clip,
            &filter,
            Quality::Compatible.args(),
            &destination,
            CaptionLayers {
                legacy: None,
                overlay: Some(&overlay),
                design: Some(&design),
            },
            Some(&music),
            None,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        assert!(audio_stream(&destination, None).unwrap());
        let sample = |time: &str, x: &str| {
            let mut cmd = ffmpeg();
            cmd.args(["-ss", time]);
            output(
                input(&mut cmd, &destination).args([
                    "-vf",
                    &format!("crop=2:2:{x}:340,format=rgb24"),
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ]),
                "ffmpeg",
                "Could not read sample pixel",
            )
            .unwrap()
            .stdout
        };
        assert!(sample("0.10", "280")[0] < 20);
        assert!(sample("0.20", "280")[0] > 200);
        assert!(sample("0.20", "420")[0] < 20);
        for time in ["0.10", "0.20", "0.92"] {
            let pixel = sample(time, "480");
            assert!((90..160).contains(&pixel[1]), "design opacity at {time}: {pixel:?}");
            assert!(pixel[0] < 20 && pixel[2] < 20);
        }
        assert!(sample("0.40", "280")[2] > 200);
        assert!(sample("0.70", "280")[2] < 20);
    }

    #[test]
    fn burns_captions_at_clip_relative_times_in_both_formats() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("dark source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:s=320x180:r=10:d=2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&path),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let track: crate::caption_render::CaptionTrack =
            serde_json::from_value(serde_json::json!({
                "style": { "preset": "boxed", "position": "bottom", "size": "medium" },
                "cues": [{ "start": 0.2, "end": 0.6, "text": "Caption in the frame" }]
            }))
            .unwrap();
        for format in [Format::Portrait, Format::Landscape] {
            let destination = folder.path().join("captioned output.mp4");
            let framing = filter(format, Framing::Fit, FramePosition { x: 50, y: 50 }).unwrap();
            encode_clip(
                &path,
                Clip {
                    start: 0.5,
                    end: 1.5,
                },
                &framing,
                Quality::Compatible,
                &destination,
                CaptionLayers {
                    legacy: Some((&track, format)),
                    overlay: None,
                    design: None,
                },
                |_| {},
            )
            .unwrap();
            let peak = |time: &str| {
                let mut cmd = ffmpeg();
                cmd.args(["-ss", time]);
                let frame = output(
                    input(&mut cmd, &destination).args([
                        "-frames:v",
                        "1",
                        "-pix_fmt",
                        "gray",
                        "-f",
                        "rawvideo",
                        "pipe:1",
                    ]),
                    "ffmpeg",
                    "Could not read a test frame",
                )
                .unwrap();
                *frame.stdout.iter().max().unwrap()
            };
            assert!(peak("0.1") < 20);
            assert!(peak("0.4") > 200);
            assert!(peak("0.8") < 20);
        }
    }

    #[test]
    fn shifts_exported_portrait_to_the_requested_side() {
        for (x, dominant) in [(0, 0), (50, 1), (100, 2)] {
            let filters =
                filter(Format::Portrait, Framing::Fill, FramePosition { x, y: 50 }).unwrap();
            let filters = format!("{filters},crop=2:2,format=rgb24");
            let result = output(
                ffmpeg().args([
                    "-f", "lavfi", "-i",
                    "color=green:s=360x90,drawbox=x=0:y=0:w=120:h=90:c=red:t=fill,drawbox=x=240:y=0:w=120:h=90:c=blue:t=fill",
                    "-vf", &filters, "-frames:v", "1", "-f", "rawvideo", "pipe:1",
                ]),
                "ffmpeg",
                "Could not render positioned portrait",
            ).unwrap();
            let pixel = &result.stdout[..3];
            assert!(pixel[dominant] > 100);
            assert!(pixel
                .iter()
                .enumerate()
                .all(|(channel, &value)| channel == dominant || value < 30));
        }
        assert!(filter(
            Format::Portrait,
            Framing::Fill,
            FramePosition { x: 101, y: 50 }
        )
        .is_err());
    }

    #[test]
    fn export_titles_keep_default_names_and_sanitize_windows_paths() {
        assert_eq!(export_name(None, "Video", 3), "Video - Clip 04");
        assert_eq!(export_name(Some(" Opening.mp4 "), "Video", 3), "Opening");
        assert_eq!(
            export_name(Some("Part / two: intro"), "Video", 3),
            "Part _ two_ intro"
        );
        assert_eq!(export_name(Some("NUL.mp4"), "Video", 3), "_NUL");
        assert_eq!(export_name(Some("..."), "Video", 3), "Video - Clip 04");
    }

    #[test]
    fn jobs_share_the_cpu_without_oversubscribing() {
        assert_eq!(threads_per_job(12, 1), 12);
        assert_eq!(threads_per_job(12, 5), 2);
        assert_eq!(threads_per_job(4, 2), 2);
        assert_eq!(threads_per_job(2, 5), 1);
        assert_eq!(threads_per_job(64, 1), 16);
    }

    #[test]
    fn peak_buckets_follow_loudness_over_time() {
        let mut bytes = Vec::new();
        for sample in [0i16, 0, 16384, -16384, 32767, 0, 0, 0] {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        let peaks = peak_buckets(std::io::Cursor::new(bytes), 8, 4).unwrap();
        assert_eq!(peaks.len(), 4);
        assert_eq!(peaks[0], 0);
        assert_eq!(peaks[2], 255);
        assert!(peaks[1] > 100 && peaks[1] < 160);
        let silent = peak_buckets(std::io::Cursor::new(vec![0u8; 16]), 8, 4).unwrap();
        assert!(silent.iter().all(|peak| *peak == 0));
    }

    /// Hands out one byte per read, so every sample is split across two reads.
    struct OneByte(std::io::Cursor<Vec<u8>>);

    impl Read for OneByte {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let end = buffer.len().min(1);
            self.0.read(&mut buffer[..end])
        }
    }

    #[test]
    fn peak_buckets_match_a_plain_division_for_any_read_size_and_length() {
        // The straightforward definition: sample i belongs to bucket i*count/total.
        fn reference(samples: &[i16], total: u64, count: usize) -> Vec<u8> {
            let mut peaks = vec![0f32; count];
            for (index, sample) in samples.iter().enumerate() {
                let bucket =
                    ((index as u64 * count as u64) / total.max(1)).min(count as u64 - 1) as usize;
                peaks[bucket] = peaks[bucket].max(f32::from(sample.unsigned_abs()) / 32768.0);
            }
            let loudest = peaks.iter().copied().fold(0.02, f32::max);
            peaks
                .into_iter()
                .map(|peak| (peak / loudest * 255.0).round() as u8)
                .collect()
        }
        let mut seed = 7u32;
        let mut samples = Vec::new();
        for _ in 0..5003 {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            samples.push((seed >> 16) as i16);
        }
        let bytes: Vec<u8> = samples.iter().flat_map(|sample| sample.to_le_bytes()).collect();
        // Totals shorter than, equal to, and longer than the real sample count,
        // and more buckets than samples.
        for (total, count) in [(5003, 4000), (5003, 97), (4000, 61), (6000, 100), (50, 4000), (5003, 1)] {
            let expected = reference(&samples, total, count);
            assert_eq!(
                peak_buckets(std::io::Cursor::new(bytes.clone()), total, count).unwrap(),
                expected,
                "whole reads, total {total}, count {count}"
            );
            assert_eq!(
                peak_buckets(OneByte(std::io::Cursor::new(bytes.clone())), total, count).unwrap(),
                expected,
                "single-byte reads, total {total}, count {count}"
            );
        }
    }

    #[test]
    fn import_index_round_trips_and_sorts_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_import_index(dir.path()).unwrap().is_empty());
        let track = |id: &str, at: u64| ImportedTrack {
            id: id.into(),
            name: format!("{id}.mp3"),
            path: dir
                .path()
                .join(format!("{id}.mp3"))
                .to_string_lossy()
                .into_owned(),
            imported_at: at,
        };
        write_import_index(dir.path(), &[track("old", 1), track("new", 2)]).unwrap();
        // A second write replaces the existing index instead of failing.
        write_import_index(
            dir.path(),
            &[track("old", 1), track("new", 2), track("mid", 3)],
        )
        .unwrap();
        let tracks = read_import_index(dir.path()).unwrap();
        assert_eq!(
            tracks.iter().map(|track| track.id.as_str()).collect::<Vec<_>>(),
            ["mid", "new", "old"]
        );
    }

    #[test]
    fn import_ids_are_safe_bounded_and_unique_per_timestamp() {
        assert_eq!(import_id("My Song (Final)", 123), "imp-123-my_song__final");
        assert_eq!(import_id("", 5), "imp-5-track");
        let traversal = import_id("../../etc/passwd", 7);
        assert_eq!(traversal, "imp-7-etc_passwd");
        assert!(!traversal.contains('/') && !traversal.contains(".."));
        assert_eq!(import_id(&"b".repeat(100), 1), format!("imp-1-{}", "b".repeat(40)));
        assert_ne!(import_id("same", 1), import_id("same", 2));
    }

    #[test]
    fn music_fades_only_when_requested_and_scaled_to_short_segments() {
        let level = "[1:a:0]volume=0.2".to_string();
        assert_eq!(music_level_filter(level.clone(), 4.0, false), level);
        assert_eq!(music_level_filter(level.clone(), -1.0, true), level);
        let short = music_level_filter(level.clone(), 0.6, true);
        assert!(short.contains("afade=t=in:st=0:d=0.200"));
        assert!(short.contains("afade=t=out:st=0.400:d=0.200"));
        let long = music_level_filter(level, 10.0, true);
        assert!(long.contains("afade=t=in:st=0:d=0.800"));
        assert!(long.contains("afade=t=out:st=9.200:d=0.800"));
    }

    #[test]
    fn exports_looped_music_at_the_requested_gain_with_or_without_source_audio() {
        let folder = tempfile::tempdir().unwrap();
        let music = folder.path().join("background music.wav");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=880:sample_rate=48000",
                    "-t",
                    "0.25",
                ])
                .arg(&music),
            "ffmpeg",
            "Could not make test music",
        )
        .unwrap();
        for source_audio in [false, true] {
            let video = folder.path().join("source.mp4");
            let mut fixture = ffmpeg();
            fixture.args(["-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24"]);
            if source_audio {
                fixture.args(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]);
            }
            output(
                fixture.args(["-t", "2", "-c:v", "libx264"]).arg(&video),
                "ffmpeg",
                "Could not make test video",
            )
            .unwrap();
            let destination = folder.path().join("mixed.mp4");
            encode_with(
                &video,
                Clip {
                    start: 0.5,
                    end: 1.5,
                },
                "null",
                Quality::Compatible.args(),
                &destination,
                CaptionLayers {
                    legacy: None,
                    overlay: None,
                    design: None,
                },
                Some(&MusicMix {
                    path: music.clone(),
                    volume: 25,
                    source_audio,
                    start: 0.0,
                    fade: false,
                }),
                None,
                &AtomicBool::new(false),
                |_| {},
            )
            .unwrap();
            let mut decode = ffmpeg();
            decode.args(["-ss", "0.8"]);
            let audio = output(
                input(&mut decode, &destination).args([
                    "-t", "0.1", "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1",
                ]),
                "ffmpeg",
                "Could not read mixed audio near the end of the clip",
            )
            .unwrap();
            let samples: Vec<_> = audio
                .stdout
                .chunks_exact(4)
                .map(|bytes| f32::from_le_bytes(bytes.try_into().unwrap()))
                .collect();
            assert_eq!(samples.len(), 4800);
            let amplitude = |frequency: f32| {
                let (sin, cos) =
                    samples
                        .iter()
                        .enumerate()
                        .fold((0.0, 0.0), |(sin, cos), (index, sample)| {
                            let phase = std::f32::consts::TAU * frequency * index as f32 / 48000.0;
                            (sin + sample * phase.sin(), cos + sample * phase.cos())
                        });
                2.0 * sin.hypot(cos) / samples.len() as f32
            };
            assert!((0.025..0.038).contains(&amplitude(880.0)));
            if source_audio {
                assert!((0.11..0.14).contains(&amplitude(440.0)));
            } else {
                assert!(amplitude(440.0) < 0.005);
            }
        }
    }

    /// A short test source: `seconds` of picture, with a 440 Hz tone when `audio` is set.
    fn joined_test_source(folder: &Path, size: &str, seconds: u32, audio: bool) -> PathBuf {
        let source = folder.join("joined-source.mp4");
        let mut fixture = ffmpeg();
        fixture.args(["-f", "lavfi", "-i", &format!("testsrc2=size={size}:rate=30")]);
        if audio {
            fixture.args(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]);
        }
        output(
            fixture
                .args(["-t", &seconds.to_string(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        source
    }

    #[test]
    fn joined_ranges_keep_the_sound_under_music_and_work_when_the_source_is_silent() {
        let folder = tempfile::tempdir().unwrap();
        let music = folder.path().join("music.wav");
        output(
            ffmpeg()
                .args(["-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000", "-t", "0.25"])
                .arg(&music),
            "ffmpeg",
            "Could not make test music",
        )
        .unwrap();
        let parts = [Clip { start: 0.0, end: 1.0 }, Clip { start: 2.0, end: 3.0 }];
        for source_audio in [false, true] {
            let source = joined_test_source(folder.path(), "160x90", 4, source_audio);
            let destination = folder.path().join("joined-mixed.mp4");
            encode_with_threads(
                &source,
                Clip { start: 0.0, end: 2.0 },
                Some(&parts),
                "null",
                Quality::Compatible.args(),
                &destination,
                CaptionLayers::default(),
                Some(&MusicMix { path: music.clone(), volume: 25, source_audio, start: 0.0, fade: false }),
                None,
                &AtomicBool::new(false),
                DEFAULT_JOB_THREADS,
                false,
                Finish::default(),
                1.0,
                |_| {},
            )
            .unwrap();
            let info = probe(destination.clone()).unwrap();
            assert!((info.duration - 2.0).abs() < 0.2, "kept 1s + 1s, got {}", info.duration);
            // Listen to the second kept range, which only exists after the join.
            let mut decode = ffmpeg();
            decode.args(["-ss", "1.2"]);
            let audio = output(
                input(&mut decode, &destination).args(["-t", "0.1", "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"]),
                "ffmpeg",
                "Could not read the joined audio",
            )
            .unwrap();
            let samples: Vec<f32> = audio.stdout.chunks_exact(4).map(|bytes| f32::from_le_bytes(bytes.try_into().unwrap())).collect();
            assert_eq!(samples.len(), 4800);
            let amplitude = |frequency: f32| {
                let (sin, cos) = samples.iter().enumerate().fold((0.0, 0.0), |(sin, cos), (index, sample)| {
                    let phase = std::f32::consts::TAU * frequency * index as f32 / 48000.0;
                    (sin + sample * phase.sin(), cos + sample * phase.cos())
                });
                2.0 * sin.hypot(cos) / samples.len() as f32
            };
            assert!((0.025..0.038).contains(&amplitude(880.0)), "music is mixed in");
            if source_audio {
                assert!((0.11..0.14).contains(&amplitude(440.0)), "the kept footage's own sound is still there");
            } else {
                assert!(amplitude(440.0) < 0.005, "a silent source stays silent apart from the music");
            }
        }
    }

    #[test]
    fn leveling_the_loudness_keeps_the_sound_whether_it_is_joined_or_straight_from_the_source() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 4, true);
        let parts = [Clip { start: 0.0, end: 1.0 }, Clip { start: 2.0, end: 3.0 }];
        for joined in [false, true] {
            let destination = folder.path().join("leveled.mp4");
            encode_with_threads(
                &source,
                Clip { start: 0.0, end: if joined { 2.0 } else { 1.5 } },
                joined.then_some(&parts[..]),
                "scale=320:180",
                Quality::Compatible.args(),
                &destination,
                CaptionLayers::default(),
                None,
                None,
                &AtomicBool::new(false),
                DEFAULT_JOB_THREADS,
                false,
                Finish { loudness: Some(-14.0), ..Finish::default() },
                1.0,
                |_| {},
            )
            .unwrap();
            assert!(audio_stream(&destination, None).unwrap(), "joined: {joined}");
        }
    }

    #[test]
    fn edit_handoff_cuts_only_selected_footage_and_cleans_partial_files() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 4, true);
        let dir = folder.path().join("edits");
        let render = |parts, canceled| render_edit_clip(
            &source, parts, 4.0, "scale=320:180", &dir, &AtomicBool::new(canceled), |_| {},
        );
        let part = Clip { start: 1.0, end: 2.0 };
        for parts in [vec![part], vec![part, Clip { start: 3.0, end: 3.5 }]] {
            let expected: f64 = parts.iter().map(|p| p.end - p.start).sum();
            let (file, info) = render(parts, false).unwrap();
            assert_eq!(info.path, file.to_path_buf());
            assert!((info.duration - expected).abs() < 0.1);
            assert!(audio_stream(&file, None).unwrap());
        }
        assert!(render(vec![], false).is_err());
        assert!(render(vec![Clip { start: 3.0, end: 5.0 }], false).is_err());
        assert!(render(vec![part], true).is_err());
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 0);
    }

    #[test]
    fn a_joined_export_without_music_or_bookends_has_picture_and_sound_for_the_whole_length() {
        let folder = tempfile::tempdir().unwrap();
        let parts = [Clip { start: 0.0, end: 1.0 }, Clip { start: 2.0, end: 3.5 }];
        for source_audio in [false, true] {
            let source = joined_test_source(folder.path(), "160x90", 4, source_audio);
            let destination = folder.path().join("joined-plain.mp4");
            encode_with_threads(
                &source,
                Clip { start: 0.0, end: 2.5 },
                Some(&parts),
                "scale=320:180",
                Quality::Compatible.args(),
                &destination,
                CaptionLayers::default(),
                None,
                None,
                &AtomicBool::new(false),
                DEFAULT_JOB_THREADS,
                false,
                Finish::default(),
                1.0,
                |_| {},
            )
            .unwrap();
            let info = probe(destination.clone()).unwrap();
            assert!((info.duration - 2.5).abs() < 0.2, "got {}", info.duration);
            assert_eq!((info.width, info.height), (320, 180));
            assert!(audio_stream(&destination, None).unwrap(), "the export always has a sound track after a join");
        }
    }

    /// Hundreds of cuts once made a command longer than Windows allows.
    #[test]
    fn a_clip_with_hundreds_of_cuts_keeps_its_length_sound_and_pictures() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "320x180", 30, true);
        // Two frames kept out of every three, for 300 parts.
        let parts: Vec<Clip> = (0..300).map(|at| Clip { start: at as f64 * 0.1, end: at as f64 * 0.1 + 2.0 / 30.0 }).collect();
        let destination = folder.path().join("cuts.mp4");
        encode_with_threads(
            &source, Clip { start: 0.0, end: 20.0 }, Some(&parts), "scale=320:180", Quality::Compact.args(), &destination,
            CaptionLayers::default(), None, None, &AtomicBool::new(false), DEFAULT_JOB_THREADS, false, Finish { loudness: Some(-14.0), ..Finish::default() }, 1.0, |_| {},
        ).unwrap();
        let info = probe(destination.clone()).unwrap();
        assert!((info.duration - 20.0).abs() < 0.2, "got {}", info.duration);
        let mut read = ffprobe_rate(&destination);
        read.retain(|c| !c.is_whitespace());
        assert_eq!(read, "48000", "leveling the loudness keeps the usual sample rate");
        // The picture at 10 s of the clip is the one at 15 s of the source.
        let still = |path: &Path, at: &str| {
            let mut cmd = ffmpeg();
            cmd.args(["-ss", at]);
            output(input(&mut cmd, path).args(["-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"]), "ffmpeg", "Could not read a frame").unwrap().stdout
        };
        let apart = |a: &[u8], b: &[u8]| a.iter().zip(b).map(|(a, b)| f64::from(a.abs_diff(*b))).sum::<f64>() / a.len() as f64;
        let made = still(&destination, "10.01");
        let (right, wrong) = (apart(&made, &still(&source, "15.01")), apart(&made, &still(&source, "10.01")));
        assert!(right * 2.0 < wrong, "right {right}, wrong {wrong}");
    }

    fn ffprobe_rate(path: &Path) -> String {
        let made = output(command("ffprobe").args(["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate", "-of", "csv=p=0"]).arg(path), "ffprobe", "Could not read the sound").unwrap();
        String::from_utf8_lossy(&made.stdout).into_owned()
    }

    #[test]
    fn a_joined_export_reports_progress_and_stops_at_once_when_canceled() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "1280x720", 40, true);
        let parts = [Clip { start: 0.0, end: 15.0 }, Clip { start: 20.0, end: 35.0 }];
        let cancel = AtomicBool::new(false);
        let seen = std::cell::RefCell::new(Vec::new());
        let started = std::time::Instant::now();
        let result = encode_with_threads(
            &source,
            Clip { start: 0.0, end: 30.0 },
            Some(&parts),
            "scale=1920:1080",
            Quality::Lossless.args(),
            &folder.path().join("canceled.mp4"),
            CaptionLayers::default(),
            None,
            None,
            &cancel,
            DEFAULT_JOB_THREADS,
            false,
            Finish::default(),
            1.0,
            |fraction| {
                seen.borrow_mut().push(fraction);
                cancel.store(true, Ordering::Relaxed);
            },
        );
        assert_eq!(result, Err(EXPORT_CANCELED.to_string()));
        assert!(!seen.borrow().is_empty(), "progress is reported while joining");
        assert!(seen.borrow().iter().all(|fraction| (0.0..1.0).contains(fraction)));
        assert!(started.elapsed() < Duration::from_secs(20), "cancel kills the encode instead of waiting for it");
    }

    fn plain_export_clip(start: f64, end: f64, title: &str) -> ExportClip {
        ExportClip {
            range: Clip { start, end },
            title: Some(title.into()),
            captions: None,
            overlay_id: None,
            overlay: None,
            design_overlay_id: None,
            design_overlay: None,
            music: None,
            bookends: Bookends::default(),
            segments: None,
            rate: None,
            color: Vec::new(),
        }
    }

    fn compact_landscape() -> ExportOptions {
        ExportOptions {
            format: Format::Landscape,
            framing: Framing::Fill,
            position: FramePosition { x: 50, y: 50 },
            quality: Quality::Compatible,
            height: None, fps: None, loudness: None,
        }
    }

    #[test]
    fn a_clip_canceled_before_it_starts_is_skipped_and_the_others_still_export() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 4, true);
        let clips = [plain_export_clip(0.0, 1.0, "First"), plain_export_clip(1.0, 2.0, "Second"), plain_export_clip(2.0, 3.0, "Third")];
        let switches = [AtomicBool::new(false), AtomicBool::new(true), AtomicBool::new(false)];
        let results = encode_batch(
            &source, folder.path(), &clips, compact_landscape(), None, &EncoderCache::default(),
            &AtomicBool::new(false), &ExportControl { units: &switches, stream: None }, 1, |_| {},
        )
        .unwrap();
        assert!(matches!(results[0], ClipExport::Saved { .. }));
        assert!(matches!(results[1], ClipExport::Canceled), "the clip that was canceled");
        assert!(matches!(results[2], ClipExport::Saved { .. }));
        assert!(folder.path().join("First.mp4").exists() && folder.path().join("Third.mp4").exists());
        assert!(!folder.path().join("Second.mp4").exists(), "no file is left for a canceled clip");
    }

    #[test]
    fn a_clip_can_be_stopped_while_it_encodes_without_touching_the_one_after_it() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "1280x720", 30, true);
        let clips = [plain_export_clip(0.0, 25.0, "Long"), plain_export_clip(26.0, 27.0, "Short")];
        let switches = [AtomicBool::new(false), AtomicBool::new(false)];
        let started = std::time::Instant::now();
        let mut options = compact_landscape();
        options.quality = Quality::Lossless;
        let results = encode_batch(
            &source, folder.path(), &clips, options, None, &EncoderCache::default(), &AtomicBool::new(false), &ExportControl { units: &switches, stream: None }, 1,
            |event| {
                // As soon as the long clip is really encoding, stop just that one.
                if event.index == 0 && matches!(event.state, ClipExport::Encoding { fraction } if fraction > 0.0) {
                    switches[0].store(true, Ordering::Relaxed);
                }
            },
        )
        .unwrap();
        assert!(matches!(results[0], ClipExport::Canceled), "the long clip was stopped mid-encode");
        assert!(matches!(results[1], ClipExport::Saved { .. }), "the next clip was not affected");
        assert!(started.elapsed() < Duration::from_secs(40));
        assert!(!folder.path().join("Long.mp4").exists());
    }

    #[test]
    fn canceling_everything_sets_every_switch_and_canceling_some_sets_only_those() {
        let job = || ActiveExport {
            id: "job".into(),
            all: Arc::new(AtomicBool::new(false)),
            units: Arc::new((0..4).map(|_| AtomicBool::new(false)).collect()),
        };
        let flags = |job: &ActiveExport| job.units.iter().map(|unit| unit.load(Ordering::Relaxed)).collect::<Vec<_>>();
        let some = job();
        stop_clips(&some, Some(&[1, 3, 99]));
        assert_eq!(flags(&some), [false, true, false, true], "an index that does not exist is ignored");
        assert!(!some.all.load(Ordering::Relaxed), "the rest of the batch keeps going");
        let all = job();
        stop_clips(&all, None);
        assert_eq!(flags(&all), [true; 4]);
        assert!(all.all.load(Ordering::Relaxed));
    }

    /// Exports one clip with streaming switched on, returning what the uploader would be given.
    fn streamed_export(folder: &Path, source: &Path, hardware: Option<&'static [&'static str]>) -> (Vec<ClipExport>, Arc<Growth>, usize) {
        let caught: Mutex<Option<Arc<Growth>>> = Mutex::new(None);
        let calls = std::sync::atomic::AtomicUsize::new(0);
        let announce = |index: usize, growth: Arc<Growth>| {
            assert_eq!(index, 0);
            calls.fetch_add(1, Ordering::SeqCst);
            *caught.lock().unwrap() = Some(growth);
        };
        let cache = EncoderCache::default();
        if let Some(candidate) = hardware {
            cache.lock().unwrap().insert((Quality::Compatible, Format::Landscape), vec![candidate]);
        }
        let results = encode_batch(
            source,
            folder,
            &[plain_export_clip(0.0, 2.0, "Streamed")],
            compact_landscape(),
            None,
            &cache,
            &AtomicBool::new(false),
            &ExportControl { units: &[], stream: Some(&announce) },
            1,
            |_| {},
        )
        .unwrap();
        let growth = caught.lock().unwrap().take().expect("the clip was announced");
        (results, growth, calls.load(Ordering::SeqCst))
    }

    #[test]
    fn a_clip_exported_for_streaming_is_announced_once_written_in_pieces_and_completed_with_its_size() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 3, true);
        let (results, growth, calls) = streamed_export(folder.path(), &source, None);
        assert_eq!(calls, 1, "announced exactly once");
        let ClipExport::Saved { bytes, path, .. } = &results[0] else { panic!("the clip was not saved") };
        assert_eq!(growth.phase(), crate::streams::Phase::Done);
        assert_eq!(growth.final_len(), Some(*bytes), "the uploader is told the real size");
        let saved = std::fs::read(path).unwrap();
        assert_eq!(saved.len() as u64, *bytes);
        // Written front to back: the header comes first, then pieces (moof), and nothing is patched at the end.
        let find = |needle: &[u8]| saved.windows(needle.len()).position(|window| window == needle);
        let (moov, first_piece) = (find(b"moov").expect("a header"), find(b"moof").expect("pieces"));
        assert!(moov < first_piece, "the header is at the front, so the file can be read while it grows");
        let info = probe(PathBuf::from(path)).unwrap();
        assert!((info.duration - 2.0).abs() < 0.3, "still a complete, playable video: {}", info.duration);
        assert!(audio_stream(Path::new(path), None).unwrap());
        assert!(!path.contains(".minividcut-"), "saved under its real name, like any other export");
    }

    #[test]
    fn a_normal_export_is_not_streamable_and_is_not_announced() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 3, true);
        let results = encode_batch(
            &source, folder.path(), &[plain_export_clip(0.0, 2.0, "Plain")], compact_landscape(), None, &EncoderCache::default(),
            &AtomicBool::new(false), &ExportControl::default(), 1, |_| {},
        )
        .unwrap();
        let ClipExport::Saved { path, .. } = &results[0] else { panic!("not saved") };
        let saved = std::fs::read(path).unwrap();
        assert!(!saved.windows(4).any(|window| window == b"moof"), "ordinary exports keep the normal layout (fast start)");
    }

    #[test]
    fn when_a_second_encoder_has_to_take_over_the_stream_is_marked_unusable() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 3, true);
        // The first choice cannot encode, so the software encoder starts the file over.
        let (results, growth, _) = streamed_export(folder.path(), &source, Some(&["-c:v", "no_such_encoder"]));
        assert!(matches!(results[0], ClipExport::Saved { .. }), "the export itself still succeeds");
        assert_eq!(growth.phase(), crate::streams::Phase::Restarted, "what was read earlier can no longer be trusted");
        assert_eq!(growth.final_len(), None);
    }

    #[test]
    fn a_failed_or_canceled_clip_tells_the_uploader_it_will_never_be_complete() {
        let folder = tempfile::tempdir().unwrap();
        let source = joined_test_source(folder.path(), "160x90", 3, true);
        for ending in ["fail", "cancel"] {
            let caught: Mutex<Option<Arc<Growth>>> = Mutex::new(None);
            let switches = [AtomicBool::new(false)];
            // The person cancels the clip right after it has started being made.
            let announce = |_: usize, growth: Arc<Growth>| {
                *caught.lock().unwrap() = Some(growth);
                if ending == "cancel" {
                    switches[0].store(true, Ordering::SeqCst);
                }
            };
            // A range past the end of the source makes the encode itself fail.
            let clip = if ending == "fail" { plain_export_clip(100.0, 101.0, "Broken") } else { plain_export_clip(0.0, 2.0, "Stopped") };
            let results = encode_batch(
                &source, folder.path(), &[clip], compact_landscape(), None, &EncoderCache::default(), &AtomicBool::new(false),
                &ExportControl { units: &switches, stream: Some(&announce) }, 1, |_| {},
            )
            .unwrap();
            let growth = caught.lock().unwrap().take().expect("announced before it started");
            if ending == "cancel" {
                assert!(matches!(results[0], ClipExport::Canceled));
                assert_eq!(growth.phase(), crate::streams::Phase::Canceled);
            } else {
                assert!(matches!(results[0], ClipExport::Failed { .. }), "{:?}", results.len());
                // After a fallback encoder has already restarted the file, that ending wins; either way it is unusable.
                assert!(matches!(growth.phase(), crate::streams::Phase::Failed | crate::streams::Phase::Restarted), "{:?}", growth.phase());
            }
            assert_eq!(growth.final_len(), None);
        }
    }

    #[test]
    fn assembles_intro_main_and_outro_with_an_audio_crossfade_and_a_silent_segment() {
        let directory = tempfile::tempdir().unwrap();
        let make_video = |name: &str, color: &str, audio: bool| {
            let path = directory.path().join(name);
            let mut fixture = ffmpeg();
            fixture.args(["-f", "lavfi", "-i", color]);
            if audio {
                fixture.args(["-f", "lavfi", "-i", "sine=frequency=660"]);
            }
            output(
                fixture.args(["-t", "1", "-c:v", "libx264"]).arg(&path),
                "ffmpeg",
                "Could not make test video",
            )
            .unwrap();
            path
        };
        let intro = make_video("intro clip.mp4", "color=red:s=128x72:r=24", true);
        let main = make_video("main.mp4", "color=green:s=160x90:r=30", false);
        let outro = make_video("outro clip.mp4", "color=blue:s=128x96:r=25", true);
        let mut cache = AssetCache::default();
        for (effect, expected) in [("cut", 3.0), ("fade", 2.0), ("slide", 2.0)] {
            let settings = serde_json::from_value(serde_json::json!({
                "intro": { "path": intro, "transition": effect },
                "outro": { "path": outro, "transition": effect }
            }))
            .unwrap();
            let assembly = bookends::resolve(&settings, &mut cache, false, Format::Landscape, BASE_HEIGHT)
                .unwrap()
                .unwrap();
            let destination = directory.path().join(format!("{effect}.mp4"));
            encode_with(
                &main,
                Clip {
                    start: 0.0,
                    end: 1.0,
                },
                "scale=1920:1080",
                Quality::Compatible.args(),
                &destination,
                CaptionLayers {
                    legacy: None,
                    overlay: None,
                    design: None,
                },
                None,
                Some((&assembly, None)),
                &AtomicBool::new(false),
                |_| {},
            )
            .unwrap();
            let duration = probe(destination.clone()).unwrap().duration;
            assert!((duration - expected).abs() <= 0.034, "{effect}: {duration}");
            assert!(audio_stream(&destination, None).unwrap());
            for (time, dominant) in [("0.1".to_owned(), 0), ((expected - 0.1).to_string(), 2)] {
                let mut sample = ffmpeg();
                sample.args(["-ss", &time]);
                let pixel = output(
                    input(&mut sample, &destination).args([
                        "-vf",
                        "scale=2:2,format=rgb24",
                        "-frames:v",
                        "1",
                        "-f",
                        "rawvideo",
                        "pipe:1",
                    ]),
                    "ffmpeg",
                    "Could not sample the exported video",
                )
                .unwrap()
                .stdout;
                assert!(pixel[dominant] > 200, "{effect}, {time}: {pixel:?}");
            }
        }
    }

    #[test]
    fn exports_still_bookends_at_the_configured_duration_and_position() {
        let directory = tempfile::tempdir().unwrap();
        let image = directory.path().join("title %03d.png");
        let main = directory.path().join("main.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "color=red:s=90x160",
                    "-frames:v",
                    "1",
                    "-update",
                    "1",
                ])
                .arg(&image),
            "ffmpeg",
            "Could not create a test image",
        )
        .unwrap();
        output(
            ffmpeg()
                .args(["-f", "lavfi", "-i", "color=green:s=160x90:r=30", "-t", "1"])
                .arg(&main),
            "ffmpeg",
            "Could not create a test video",
        )
        .unwrap();
        let settings = serde_json::from_value(serde_json::json!({
            "intro": {"path": image, "transition": "cut", "duration": 0.5, "position": {"x": 0, "y": 50}},
            "outro": {"path": image, "transition": "fade", "duration": 1, "position": {"x": 100, "y": 50}}
        })).unwrap();
        let assembly = bookends::resolve(
            &settings,
            &mut AssetCache::default(),
            false,
            Format::Landscape, BASE_HEIGHT,
        )
        .unwrap()
        .unwrap();
        let destination = directory.path().join("images.mp4");
        encode_with(
            &main,
            Clip {
                start: 0.0,
                end: 1.0,
            },
            "scale=1920:1080",
            Quality::Compatible.args(),
            &destination,
            CaptionLayers {
                legacy: None,
                overlay: None,
                design: None,
            },
            None,
            Some((&assembly, Some("scale=960:540"))),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        assert!((probe(destination.clone()).unwrap().duration - 2.0).abs() < 0.035);
        for (time, x, should_be_red) in [
            ("0.2", 32, true),
            ("0.2", 920, false),
            ("1.8", 32, false),
            ("1.8", 920, true),
        ] {
            let mut sample = ffmpeg();
            sample.args(["-ss", time]);
            let bytes = output(
                input(&mut sample, &destination).args([
                    "-vf",
                    &format!("crop=2:2:{x}:250,format=rgb24"),
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ]),
                "ffmpeg",
                "Could not sample image position",
            )
            .unwrap()
            .stdout;
            assert_eq!(bytes[0] > 200, should_be_red, "{time}, {x}: {bytes:?}");
        }
    }

    #[test]
    fn exports_ten_compact_clips_in_order_and_reports_their_sizes() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("test source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-t",
                    "2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let clips: Vec<_> = (0..10)
            .map(|index| {
                let start = f64::from(index) / 8.0;
                ExportClip {
                    range: Clip {
                        start,
                        end: start + 0.125,
                    },
                    title: (index == 0).then(|| "Opening".to_owned()),
                    captions: None,
                    overlay_id: None,
                    overlay: None,
                    design_overlay_id: None,
                    design_overlay: None,
                    music: None,
                    bookends: Bookends::default(),
                    segments: None,
                    rate: None,
                    color: Vec::new(),
                }
            })
            .collect();
        let mut saved = [false; 10];
        let results = encode_batch(
            &source,
            folder.path(),
            &clips,
            ExportOptions {
                format: Format::Landscape,
                framing: Framing::Fill,
                position: FramePosition { x: 50, y: 50 },
                quality: Quality::Compact,
                height: None, fps: None, loudness: None,
            },
            None,
            &EncoderCache::default(),
            &AtomicBool::new(false),
            &ExportControl::default(),
            2,
            |event| {
                if matches!(event.state, ClipExport::Saved { .. }) {
                    assert!(!saved[event.index]);
                    saved[event.index] = true;
                }
            },
        )
        .unwrap();
        assert!(saved.into_iter().all(|value| value));
        for (index, result) in results.into_iter().enumerate() {
            let ClipExport::Saved {
                bytes,
                encoder,
                path: reported,
            } = result
            else {
                panic!("clip {} failed", index + 1)
            };
            let filename = if index == 0 {
                "Opening.mp4".into()
            } else {
                format!("test source - Clip {:02}.mp4", index + 1)
            };
            let path = folder.path().join(filename);
            assert_eq!(PathBuf::from(&reported), path, "the saved path is reported");
            assert_eq!(std::fs::metadata(&path).unwrap().len(), bytes);
            assert!(bytes > 0);
            eprintln!("Compact clip {} encoder: {encoder}", index + 1);
            assert!(
                Quality::Compact
                    .hardware_candidates()
                    .iter()
                    .any(|args| args[1] == encoder)
                    || encoder == Quality::Compact.args()[1]
            );
        }
        let encoded = output(
            command("ffprobe")
                .args([
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=codec_name",
                    "-of",
                    "csv=p=0",
                ])
                .arg(folder.path().join("test source - Clip 10.mp4")),
            "ffprobe",
            "Could not inspect the exported clip",
        )
        .unwrap();
        assert_eq!(String::from_utf8_lossy(&encoded.stdout).trim(), "hevc");
        let first = thumbnail_at(&source, 0.0).unwrap();
        let later = thumbnail_at(&source, 1.0).unwrap();
        assert!(first.starts_with("data:image/jpeg;base64,"));
        assert_ne!(first, later);
    }

    #[test]
    fn ripple_delete_exports_one_file_with_kept_ranges_back_to_back() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000",
                    "-t",
                    "6",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-preset",
                    "ultrafast",
                    "-c:a",
                    "aac",
                    "-shortest",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let clips = [ExportClip {
            range: Clip {
                start: 0.0,
                end: 4.0,
            },
            title: Some("Ripple".into()),
            captions: None,
            overlay_id: None,
            overlay: None,
            design_overlay_id: None,
            design_overlay: None,
            music: None,
            bookends: Bookends::default(),
            // Delete 2–4s: keep the first and last two seconds.
            segments: Some(vec![
                Clip {
                    start: 0.0,
                    end: 2.0,
                },
                Clip {
                    start: 4.0,
                    end: 6.0,
                },
            ]),
            rate: None,
            color: Vec::new(),
        }];
        let results = encode_batch(
            &source,
            folder.path(),
            &clips,
            ExportOptions {
                format: Format::Landscape,
                framing: Framing::Fill,
                position: FramePosition { x: 50, y: 50 },
                quality: Quality::Compact,
                height: None, fps: None, loudness: None,
            },
            None,
            &EncoderCache::default(),
            &AtomicBool::new(false),
            &ExportControl::default(),
            1,
            |_| {},
        )
        .unwrap();
        assert_eq!(results.len(), 1, "a ripple delete must produce one file");
        assert!(matches!(results[0], ClipExport::Saved { .. }));
        let exported = folder.path().join("Ripple.mp4");
        assert!(exported.exists());
        let info = probe(exported.clone()).unwrap();
        assert!(
            (info.duration - 4.0).abs() < 0.15,
            "expected 4s of kept footage, got {}",
            info.duration
        );
        let frames = output(
            command("ffprobe")
                .args([
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-count_frames",
                    "-show_entries",
                    "stream=nb_read_frames",
                    "-of",
                    "csv=p=0",
                ])
                .arg(&exported),
            "ffprobe",
            "Could not count exported frames",
        )
        .unwrap();
        let count: u64 = String::from_utf8_lossy(&frames.stdout)
            .trim()
            .parse()
            .unwrap();
        assert!(
            (count as i64 - 96).abs() <= 4,
            "expected ~96 frames, got {count}"
        );
    }

    #[test]
    fn ripple_delete_exports_full_intro_and_outro_around_the_kept_ranges() {
        let folder = tempfile::tempdir().unwrap();
        let make = |name: &str, source: &str, seconds: u32| {
            let path = folder.path().join(name);
            output(
                ffmpeg()
                    .args([
                        "-f",
                        "lavfi",
                        "-i",
                        source,
                        "-f",
                        "lavfi",
                        "-i",
                        "sine=frequency=440:sample_rate=48000",
                        "-t",
                        &seconds.to_string(),
                        "-c:v",
                        "libx264",
                        "-pix_fmt",
                        "yuv420p",
                        "-preset",
                        "ultrafast",
                        "-c:a",
                        "aac",
                        "-shortest",
                    ])
                    .arg(&path),
                "ffmpeg",
                "Could not make a test source",
            )
            .unwrap();
            path
        };
        let source = make("source.mp4", "testsrc2=size=320x180:rate=24", 6);
        let intro = make("intro.mp4", "color=red:s=320x180:r=24", 2);
        let outro = make("outro.mp4", "color=blue:s=320x180:r=24", 2);
        let bookends: Bookends = serde_json::from_value(serde_json::json!({
            "intro": { "path": intro, "transition": "cut" },
            "outro": { "path": outro, "transition": "cut" }
        }))
        .unwrap();
        // Mirror production: the kept ranges are joined inside the one export
        // encode, together with the resolved bookend assembly.
        let segments = [
            Clip {
                start: 0.0,
                end: 2.0,
            },
            Clip {
                start: 4.0,
                end: 6.0,
            },
        ];
        let main_duration: f64 = segments.iter().map(|part| part.end - part.start).sum();
        let assembly = bookends::resolve(
            &bookends,
            &mut AssetCache::default(),
            false,
            Format::Landscape, BASE_HEIGHT,
        )
        .unwrap();
        let exported = folder.path().join("Full.mp4");
        encode_with_threads(
            &source,
            Clip {
                start: 0.0,
                end: main_duration,
            },
            Some(&segments),
            "scale=1920:1080",
            Quality::Compatible.args(),
            &exported,
            CaptionLayers::default(),
            None,
            assembly.as_ref().map(|value| (value, None)),
            &AtomicBool::new(false),
            DEFAULT_JOB_THREADS,
            false,
            Finish::default(),
            1.0,
            |_| {},
        )
        .unwrap();
        let info = probe(exported.clone()).unwrap();
        assert!(
            (info.duration - 8.0).abs() < 0.25,
            "expected 2s intro + 4s kept + 2s outro, got {}",
            info.duration
        );
        let average_color = |at: f64| -> (u32, u32, u32) {
            let raw = output(
                ffmpeg().args([
                    "-ss",
                    &at.to_string(),
                    "-i",
                    exported.to_str().unwrap(),
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ]),
                "ffmpeg",
                "Could not sample a frame",
            )
            .unwrap()
            .stdout;
            let pixels = raw.chunks_exact(3).count().max(1) as u32;
            let (r, g, b) = raw.chunks_exact(3).fold((0, 0, 0), |sum, pixel| {
                (
                    sum.0 + pixel[0] as u32,
                    sum.1 + pixel[1] as u32,
                    sum.2 + pixel[2] as u32,
                )
            });
            (r / pixels, g / pixels, b / pixels)
        };
        let (r, g, b) = average_color(0.5);
        assert!(
            r > g + 60 && r > b + 60,
            "intro frame should be red, got {r},{g},{b}"
        );
        let (r, g, b) = average_color(7.5);
        assert!(
            b > r + 60 && b > g + 60,
            "outro frame should be blue, got {r},{g},{b}"
        );
    }

    #[test]
    fn cancellation_keeps_finished_clips_and_cleans_up_temporary_outputs() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-t",
                    "2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let clips: Vec<_> = (0..3)
            .map(|index| ExportClip {
                range: Clip {
                    start: 0.0,
                    end: 2.0,
                },
                title: Some(format!("Clip {index}")),
                captions: None,
                overlay_id: None,
                overlay: None,
                design_overlay_id: None,
                design_overlay: None,
                music: None,
                bookends: Bookends::default(),
                segments: None,
                rate: None,
                color: Vec::new(),
            })
            .collect();
        let cancel = AtomicBool::new(false);
        let cache = EncoderCache::new(HashMap::from([(
            (Quality::Compatible, Format::Landscape),
            Vec::new(),
        )]));
        let results = encode_batch(
            &source,
            folder.path(),
            &clips,
            ExportOptions {
                format: Format::Landscape,
                framing: Framing::Fit,
                position: FramePosition { x: 50, y: 50 },
                quality: Quality::Compatible,
                height: None, fps: None, loudness: None,
            },
            None,
            &cache,
            &cancel,
            &ExportControl::default(),
            1,
            |event| {
                if event.index == 0 && matches!(event.state, ClipExport::Saved { .. }) {
                    cancel.store(true, Ordering::Relaxed);
                }
            },
        )
        .unwrap();
        assert!(results
            .iter()
            .any(|state| matches!(state, ClipExport::Canceled)));
        assert!(results
            .iter()
            .any(|state| matches!(state, ClipExport::Saved { .. })));
        for (index, state) in results.iter().enumerate() {
            assert_eq!(
                folder.path().join(format!("Clip {index}.mp4")).exists(),
                matches!(state, ClipExport::Saved { .. })
            );
        }
        assert!(!std::fs::read_dir(folder.path()).unwrap().any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".minividcut-")));
    }

    #[test]
    fn active_encode_observes_cancellation_and_releases_the_output() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-t",
                    "2",
                    "-c:v",
                    "libx264",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let destination = tempfile::NamedTempFile::new_in(folder.path()).unwrap();
        let path = destination.path().to_owned();
        let cancel = AtomicBool::new(false);
        let result = encode_with(
            &source,
            Clip {
                start: 0.0,
                end: 2.0,
            },
            "scale=1920:1080",
            Quality::Compatible.args(),
            &path,
            CaptionLayers {
                legacy: None,
                overlay: None,
                design: None,
            },
            None,
            None,
            &cancel,
            |_| cancel.store(true, Ordering::Relaxed),
        );
        assert_eq!(result.unwrap_err(), EXPORT_CANCELED);
        destination.close().unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn tries_other_gpu_encoders_before_cpu_and_reports_the_successful_encoder() {
        let hardware: &[&[&str]] = &[&["-c:v", "hevc_nvenc"], &["-c:v", "hevc_qsv"]];
        let mut attempted = Vec::new();
        let encoder = encode_with_fallback(hardware, Quality::Compact.args(), |args| {
            attempted.push(args[1].to_owned());
            if args[1] == "hevc_nvenc" {
                Err("GPU encode failed".into())
            } else {
                Ok(())
            }
        })
        .unwrap();
        assert_eq!(encoder, "hevc_qsv");
        assert_eq!(attempted, ["hevc_nvenc", "hevc_qsv"]);

        let encoder = encode_with_fallback(hardware, Quality::Compact.args(), |args| {
            if args[1] == "libx265" {
                Ok(())
            } else {
                Err("GPU encode failed".into())
            }
        })
        .unwrap();
        assert_eq!(encoder, "libx265");
    }

    #[test]
    fn lossless_mode_preserves_rendered_video_frames() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("source.mp4");
        let destination = folder.path().join("lossless.mp4");
        output(
            ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-t",
                    "0.5",
                    "-c:v",
                    "libx264",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let filter = filter(
            Format::Portrait,
            Framing::Fit,
            FramePosition { x: 50, y: 50 },
        )
        .unwrap();
        encode_clip(
            &source,
            Clip {
                start: 0.0,
                end: 0.5,
            },
            &filter,
            Quality::Lossless,
            &destination,
            CaptionLayers::default(),
            |_| {},
        )
        .unwrap();
        let hash = |path: &Path, filters: &str| {
            let mut cmd = ffmpeg();
            input(&mut cmd, path).args([
                "-vf", filters, "-pix_fmt", "yuv420p", "-f", "hash", "pipe:1",
            ]);
            output(&mut cmd, "ffmpeg", "Could not hash the decoded frames")
                .unwrap()
                .stdout
        };
        assert_eq!(hash(&source, &filter), hash(&destination, "null"));
        let results = encode_batch(
            &source,
            folder.path(),
            &[ExportClip {
                range: Clip {
                    start: 0.0,
                    end: 0.5,
                },
                title: Some("auto-lossless".into()),
                captions: None,
                overlay_id: None,
                overlay: None,
                design_overlay_id: None,
                design_overlay: None,
                music: None,
                bookends: Bookends::default(),
                segments: None,
                rate: None,
                color: Vec::new(),
            }],
            ExportOptions {
                format: Format::Portrait,
                framing: Framing::Fit,
                position: FramePosition { x: 50, y: 50 },
                quality: Quality::Lossless,
                height: None, fps: None, loudness: None,
            },
            None,
            &EncoderCache::default(),
            &AtomicBool::new(false),
            &ExportControl::default(),
            1,
            |_| {},
        )
        .unwrap();
        let ClipExport::Saved { encoder, .. } = results[0] else {
            panic!("automatic lossless export failed");
        };
        eprintln!("Lossless export encoder: {encoder}");
        assert_eq!(
            hash(&source, &filter),
            hash(&folder.path().join("auto-lossless.mp4"), "null")
        );
    }
}

#[cfg(test)]
mod reference_tests {
    use super::*;

    /// E02 — the awkward sources a phone actually produces. Each fixture is
    /// built here so the expected numbers sit beside the file that carries them.
    fn built(args: &[&str], path: &Path) -> bool {
        ffmpeg().args(args).arg(path).status().map(|s| s.success()).unwrap_or(false)
    }

    #[test]
    fn a_rotated_phone_video_is_measured_the_way_it_is_watched() {
        let dir = tempfile::tempdir().unwrap();
        let upright = dir.path().join("upright.mp4");
        assert!(built(
            &["-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-pix_fmt", "yuv420p"],
            &upright,
        ));
        let measured = probe(upright.clone()).unwrap();
        assert_eq!((measured.width, measured.height), (640, 360));

        // The same picture, tagged the way a phone held upright tags it: a
        // display matrix, not a container tag. The stored frame is still
        // 640x360; what the viewer sees is 360x640.
        let turned = dir.path().join("turned.mp4");
        assert!(built(&["-display_rotation", "90", "-i", upright.to_str().unwrap(), "-c", "copy"], &turned));
        let turned = probe(turned).unwrap();
        assert_eq!(
            (turned.width, turned.height),
            (360, 640),
            "a quarter turn must swap the measured size, or every tile is the wrong shape"
        );
        assert!((turned.duration - 2.0).abs() < 0.1, "duration changed with rotation: {}", turned.duration);
    }

    #[test]
    fn a_variable_frame_rate_source_still_reports_a_usable_length_and_rate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vfr.mp4");
        // Frames arrive unevenly, as a screen recording's do.
        assert!(built(
            &[
                "-f", "lavfi", "-i", "testsrc=size=320x180:rate=60:duration=3",
                "-vf", "setpts=if(lt(T\\,1.5)\\,PTS\\,PTS*1.5)", "-fps_mode", "vfr", "-pix_fmt", "yuv420p",
            ],
            &path,
        ));
        let measured = probe(path).unwrap();
        assert_eq!((measured.width, measured.height), (320, 180));
        assert!(measured.duration > 1.0, "a variable rate source reported no length");
        assert!(
            measured.frame_rate.is_finite() && measured.frame_rate > 0.0,
            "frame rate was {} — the timeline divides by this",
            measured.frame_rate,
        );
    }

    #[test]
    fn a_file_with_no_sound_is_read_rather_than_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("silent.mp4");
        assert!(built(
            &["-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=1", "-an", "-pix_fmt", "yuv420p"],
            &path,
        ));
        let measured = probe(path).unwrap();
        assert_eq!((measured.width, measured.height), (320, 180));
        assert!(measured.duration >= 0.9);
    }

    #[test]
    fn a_file_that_is_not_video_is_refused_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.txt");
        std::fs::write(&path, b"not a video").unwrap();
        assert!(probe(path).is_err());
    }
}
