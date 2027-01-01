//! Bounded local inputs for the Edits workspace.
use crate::video;
use std::{io::Write, path::PathBuf, process::Stdio};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager,
};

#[tauri::command]
pub async fn edit_samples(
    app: AppHandle,
    path: PathBuf,
    start: f64,
    seconds: f64,
    count: u32,
) -> Result<Response, String> {
    if !app.asset_protocol_scope().is_allowed(&path)
        || !(0.0..=172800.).contains(&start)
        || !(0.05..=180.).contains(&seconds)
        || !(2..=180).contains(&count)
    {
        return Err("Select up to three minutes of available video.".into());
    }
    video::background(move || {
        let mut cmd = video::ffmpeg();
        cmd.args([
            "-threads",
            "2",
            "-ss",
            &start.to_string(),
            "-t",
            &seconds.to_string(),
        ]);
        video::input(&mut cmd, &video::source(&path)?);
        let output = cmd
            .args([
                "-an",
                "-vf",
                &format!("fps={},scale=96:54", count as f64 / seconds),
                "-frames:v",
                &count.to_string(),
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "pipe:1",
            ])
            .stderr(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() || output.stdout.len() < 96 * 54 * 3 * 2 {
            return Err("Not enough frames to analyze.".into());
        }
        Ok(Response::new(output.stdout))
    })
    .await
}

/// Noise reduction in dB when none is chosen.
pub const NOISE: f64 = 10.;

/// The noise filter an export applies to a sound marked "Reduce noise". The audition
/// uses the same text, so what is heard is what is exported.
pub fn noise_filter(strength: f64) -> String {
    let strength = if strength.is_finite() { strength.clamp(3., 30.) } else { NOISE };
    format!("highpass=f=80,afftdn=nr={strength}")
}

/// What makes a voice sound as if it was recorded in a studio: rumble out, warmth in, less of the
/// boxy middle, more of what makes words clear, no sharp s, and quiet words nearer to loud ones.
const STUDIO: &str = "highpass=f=70,equalizer=f=170:t=q:w=0.9:g=1.5,equalizer=f=420:t=q:w=1:g=-2.5,equalizer=f=3200:t=q:w=0.9:g=1.5,deesser=i=0.35:m=0.5:f=0.5,acompressor=threshold=-22dB:ratio=2:attack=10:release=160:makeup=2dB";
/// The loudness a voice has as it goes in. The parts that answer to level would dull a loud recording
/// and leave a quiet one as it was, so every recording meets them at the same level.
const STUDIO_IN: f64 = -17.;

/// The studio treatment for the voice in a file. It gives the voice back at about the loudness it came with.
pub(crate) fn studio_filter(path: &std::path::Path) -> Result<String, String> {
    type Heard = std::collections::HashMap<(PathBuf, u64, Option<std::time::SystemTime>), f64>;
    static HEARD: std::sync::LazyLock<std::sync::Mutex<Heard>> = std::sync::LazyLock::new(Default::default);
    let about = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let key = (path.to_path_buf(), about.len(), about.modified().ok());
    let known = HEARD.lock().map_err(|_| "The voice could not be measured.")?.get(&key).copied();
    let loud = match known {
        Some(loud) => loud,
        None => {
            // A cut-up recording is one voice, so the file is measured and not each of its pieces.
            let loud = measure_loudness(path, 0., 600.)?.unwrap_or(STUDIO_IN);
            let mut all = HEARD.lock().map_err(|_| "The voice could not be measured.")?;
            if all.len() > 200 {
                all.clear();
            }
            all.insert(key, loud);
            loud
        }
    };
    let gain = (STUDIO_IN - loud).clamp(-30., 30.);
    Ok(format!("volume={gain:.2}dB,{STUDIO},volume={:.2}dB", -gain))
}

/// How loud a file is over a stretch of it, in LUFS, or nothing when it is silent there.
#[tauri::command]
pub async fn edit_loudness(app: AppHandle, path: PathBuf, start: f64, seconds: f64) -> Result<Option<f64>, String> {
    if !app.asset_protocol_scope().is_allowed(&path)
        || !(0.0..=172800.).contains(&start)
        || !(0.5..=900.).contains(&seconds)
    {
        return Err("Choose a stretch of a file that is open in this edit.".into());
    }
    video::background(move || measure_loudness(&video::source(&path)?, start, seconds)).await
}

pub(crate) fn measure_loudness(path: &std::path::Path, start: f64, seconds: f64) -> Result<Option<f64>, String> {
    let mut cmd = video::ffmpeg();
    // The result is written to the log, which is otherwise kept to errors.
    cmd.args(["-nostats", "-loglevel", "info", "-ss", &start.to_string(), "-t", &seconds.to_string()]);
    video::input(&mut cmd, path);
    let output = cmd
        .args(["-vn", "-af", "ebur128=framelog=quiet", "-f", "null", "-"])
        .stdout(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err("This file has no sound to measure.".into());
    }
    Ok(integrated_loudness(&String::from_utf8_lossy(&output.stderr)))
}

/// The "I:" line of FFmpeg's summary. It says -70 for silence.
pub(crate) fn integrated_loudness(report: &str) -> Option<f64> {
    let summary = &report[report.rfind("Integrated loudness")?..];
    let line = summary.lines().find_map(|line| line.trim().strip_prefix("I:"))?;
    let value: f64 = line.trim().strip_suffix("LUFS")?.trim().parse().ok()?;
    (value > -69.).then_some(value)
}

/// A few seconds of one file as an export would play it, so a setting that only
/// shows up in the exported file can be heard first. Returns a small WAV.
#[tauri::command]
pub async fn edit_audition(
    app: AppHandle,
    path: PathBuf,
    start: f64,
    seconds: f64,
    enhance: bool,
    noise: Option<f64>,
    studio: Option<bool>,
) -> Result<Response, String> {
    if !app.asset_protocol_scope().is_allowed(&path)
        || !(0.0..=172800.).contains(&start)
        || !(0.5..=15.).contains(&seconds)
    {
        return Err("Choose up to fifteen seconds of a file that is open in this edit.".into());
    }
    video::background(move || {
        let out = tempfile::Builder::new()
            .suffix(".wav")
            .tempfile()
            .map_err(|e| e.to_string())?;
        let mut cmd = video::ffmpeg();
        cmd.args(["-y", "-ss", &start.to_string(), "-t", &seconds.to_string()]);
        video::input(&mut cmd, &video::source(&path)?);
        cmd.args(["-vn", "-ac", "1", "-ar", "32000"]);
        let mut filters = Vec::new();
        if enhance {
            filters.push(noise_filter(noise.unwrap_or(NOISE)));
        }
        if studio.unwrap_or(false) {
            filters.push(studio_filter(&video::source(&path)?)?);
        }
        if !filters.is_empty() {
            cmd.args(["-af", &filters.join(",")]);
        }
        let status = cmd
            .args(["-c:a", "pcm_s16le"])
            .arg(out.path())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("This file has no sound to play.".into());
        }
        let bytes = std::fs::read(out.path()).map_err(|e| e.to_string())?;
        Ok(Response::new(bytes))
    })
    .await
}

#[tauri::command]
pub async fn edit_voice(app: AppHandle, request: Request<'_>) -> Result<PathBuf, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected microphone audio".into());
    };
    if bytes.is_empty() || bytes.len() > 64 * 1024 * 1024 {
        return Err("Choose a shorter take.".into());
    }
    let data = bytes.clone();
    video::background(move || {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("voiceovers");
        write_voice(dir, &data)
    })
    .await
}

/// Turns a browser recording into a WAV: one channel, 16 bits, 48000 samples a second.
pub(crate) fn write_voice(dir: PathBuf, data: &[u8]) -> Result<PathBuf, String> {
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = tempfile::Builder::new()
        .prefix("Voice-")
        .suffix(".wav")
        .tempfile_in(dir)
        .map_err(|e| e.to_string())?;
    let mut child = video::ffmpeg()
        .args([
            "-protocol_whitelist",
            "pipe",
            "-format_whitelist",
            "matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,wav",
            "-i",
            "pipe:0",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "48000",
            "-t",
            "600",
            "-c:a",
            "pcm_s16le",
        ])
        .arg(file.path())
        .stdin(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let sent = child
        .stdin
        .take()
        .ok_or("Microphone encoder unavailable")?
        .write_all(data);
    if !child.wait().map_err(|e| e.to_string())?.success() || sent.is_err() {
        return Err("Cannot decode this microphone recording.".into());
    }
    let (_, path) = file.keep().map_err(|e| e.to_string())?;
    Ok(path)
}

/// Reads a subtitle file the person chose (SRT, VTT, ASS or SSA), at most 4 MB of text.
/// The text of a ready-made color file, which the editor reads.
#[tauri::command]
pub async fn edit_read_cube(path: PathBuf) -> Result<String, String> {
    if !path.is_absolute() || !path.extension().is_some_and(|v| v.eq_ignore_ascii_case("cube")) {
        return Err("Choose a .cube color file.".into());
    }
    crate::video::background(move || {
        let meta = std::fs::metadata(&path).map_err(|_| "Could not open that color file.".to_string())?;
        if !meta.is_file() || meta.len() > 64 * 1024 * 1024 {
            return Err("That color file is too large.".into());
        }
        let bytes = std::fs::read(&path).map_err(|_| "Could not read that color file.".to_string())?;
        // A title in an old encoding is no reason to refuse the numbers.
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    })
    .await
}

#[tauri::command]
pub fn edit_read_subtitles(path: PathBuf) -> Result<String, String> {
    let known = path
        .extension()
        .and_then(|v| v.to_str())
        .is_some_and(|v| ["srt", "vtt", "ass", "ssa"].iter().any(|k| v.eq_ignore_ascii_case(k)));
    if !known || !path.is_absolute() {
        return Err("Choose an SRT, VTT, ASS or SSA subtitle file.".into());
    }
    let meta = std::fs::metadata(&path).map_err(|_| "Could not open that file.".to_string())?;
    if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
        return Err("That subtitle file is too large.".into());
    }
    let bytes = std::fs::read(&path).map_err(|_| "Could not read that file.".to_string())?;
    String::from_utf8(bytes).map_err(|_| "That file is not UTF-8 text. Save it as UTF-8 and try again.".to_string())
}

#[tauri::command]
pub fn edit_subtitles(path: PathBuf, text: String) -> Result<(), String> {
    if text.len() > 8 * 1024 * 1024
        || !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|v| v.eq_ignore_ascii_case("srt") || v.eq_ignore_ascii_case("vtt") || v.eq_ignore_ascii_case("ass"))
    {
        return Err("Choose a new SRT, VTT or ASS file.".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing destination")?)
        .map_err(|e| e.to_string())?;
    file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    file.persist_noclobber(path)
        .map_err(|e| format!("Could not save subtitles: {e}"))?;
    Ok(())
}

/// The app's own logo and the plain picture behind a closing frame.
#[derive(serde::Serialize)]
pub struct BrandFiles {
    logo: PathBuf,
    backdrop: PathBuf,
}

/// Puts the logo where an edit can use it like any other picture. An edit remembers the path,
/// so the files stay in one place from one version to the next.
#[tauri::command]
pub async fn brand_files(app: AppHandle) -> Result<BrandFiles, String> {
    video::background(move || {
        let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("brand");
        write_brand(&dir)
    })
    .await
}

fn write_brand(dir: &std::path::Path) -> Result<BrandFiles, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let put = |name: &str, bytes: &[u8]| -> Result<PathBuf, String> {
        let path = dir.join(name);
        if std::fs::read(&path).is_ok_and(|there| there == bytes) {
            return Ok(path);
        }
        let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        file.write_all(bytes).map_err(|e| e.to_string())?;
        file.persist(&path).map_err(|e| format!("Could not save the logo: {e}"))?;
        Ok(path)
    };
    Ok(BrandFiles {
        logo: put("minividcut-logo.png", include_bytes!("../brand/minividcut-logo.png"))?,
        backdrop: put("minividcut-backdrop.png", include_bytes!("../brand/minividcut-backdrop.png"))?,
    })
}

/// Saves a finished thumbnail where the person chose in the Save window.
#[tauri::command]
pub async fn save_thumbnail(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("The thumbnail could not be read.".into());
    };
    let path = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("Choose where to save it.")?;
    let path = PathBuf::from(urlencoding_decode(path)?);
    let data = data.clone();
    video::background(move || write_thumbnail(&path, &data)).await
}

/// Header values are plain letters only, so the page sends the path percent-encoded.
fn urlencoding_decode(text: &str) -> Result<String, String> {
    let (bytes, mut at) = (text.as_bytes(), 0);
    let mut out = Vec::with_capacity(bytes.len());
    while at < bytes.len() {
        if bytes[at] == b'%' {
            let pair = bytes.get(at + 1..at + 3).and_then(|p| std::str::from_utf8(p).ok()).and_then(|p| u8::from_str_radix(p, 16).ok());
            out.push(pair.ok_or("The place to save it could not be read.")?);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "The place to save it could not be read.".into())
}

fn write_thumbnail(path: &std::path::Path, data: &[u8]) -> Result<(), String> {
    let ending = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    let matches = match ending.as_str() {
        "png" => data.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => data.starts_with(&[0xff, 0xd8, 0xff]),
        _ => false,
    };
    if !path.is_absolute() || !matches || data.len() > 4_000_000 {
        return Err("A thumbnail is saved as a PNG or JPG picture.".into());
    }
    let dir = path.parent().ok_or("Choose a folder.")?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| format!("Could not save here: {e}"))?;
    file.write_all(data).map_err(|e| format!("Could not save the thumbnail: {e}"))?;
    file.persist(path).map_err(|e| format!("Could not save the thumbnail: {e}"))?;
    Ok(())
}

/// Shows a finished video in the folder it was saved in. Nothing is opened or run.
#[tauri::command]
pub fn show_exported_video(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let video = path.extension().is_some_and(|ending| ending.eq_ignore_ascii_case("mp4"));
    if !path.is_absolute() || !video || !path.is_file() {
        return Err("The video is no longer where it was saved.".into());
    }
    app.opener().reveal_item_in_dir(path).map_err(|_| "Could not open the folder.".into())
}

/// Which of these media files are no longer where the edit remembers them. Only paths
/// are read; nothing is opened, and an unreadable folder counts as missing.
#[tauri::command]
pub fn edit_missing_media(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    paths
        .into_iter()
        .take(200)
        .filter(|path| !path.is_absolute() || !path.is_file())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_thumbnail_is_only_written_as_a_picture() {
        let dir = tempfile::tempdir().unwrap();
        let png = b"\x89PNG\r\n\x1a\nrest";
        let path = dir.path().join("Año 1.png");
        write_thumbnail(&path, png).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), png);
        assert!(write_thumbnail(&dir.path().join("a.exe"), png).is_err());
        assert!(write_thumbnail(&dir.path().join("a.png"), b"MZ").is_err());
        assert!(write_thumbnail(std::path::Path::new("a.png"), png).is_err());
        assert_eq!(urlencoding_decode("C%3A%5CA%C3%B1o%201.png").unwrap(), "C:\\Año 1.png");
        assert!(urlencoding_decode("%zz").is_err());
        assert!(urlencoding_decode("%C3").is_err());
    }

    #[test]
    fn missing_media_lists_only_files_that_are_gone() {
        let dir = tempfile::tempdir().unwrap();
        let here = dir.path().join("here.mp4");
        std::fs::write(&here, b"x").unwrap();
        let gone = dir.path().join("gone.mp4");
        assert_eq!(
            edit_missing_media(vec![here.clone(), gone.clone(), dir.path().to_path_buf()]),
            vec![gone, dir.path().to_path_buf()]
        );
    }
    #[test]
    fn the_logo_is_written_once_and_put_back_when_damaged() {
        let dir = tempfile::tempdir().unwrap();
        let files = write_brand(dir.path()).unwrap();
        let logo = std::fs::read(&files.logo).unwrap();
        assert!(logo.starts_with(b"\x89PNG"));
        assert!(std::fs::read(&files.backdrop).unwrap().starts_with(b"\x89PNG"));
        std::fs::write(&files.logo, b"broken").unwrap();
        assert_eq!(std::fs::read(write_brand(dir.path()).unwrap().logo).unwrap(), logo);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }
    /// The audition and the export share one filter. It must be one FFmpeg accepts,
    /// and it must change the sound, or the audition would play nothing different.
    #[test]
    fn the_noise_filter_runs_and_changes_the_sound() {
        let dir = tempfile::tempdir().unwrap();
        let render = |filter: Option<&str>| {
            let out = dir.path().join(if filter.is_some() { "clean.wav" } else { "raw.wav" });
            let mut cmd = video::ffmpeg();
            cmd.args(["-y", "-f", "lavfi", "-i", "anoisesrc=d=1:c=pink:a=0.3:r=32000"]);
            if let Some(filter) = filter {
                cmd.args(["-af", filter]);
            }
            assert!(cmd.args(["-c:a", "pcm_s16le"]).arg(&out).status().unwrap().success());
            std::fs::read(out).unwrap()
        };
        assert_ne!(render(None), render(Some(&noise_filter(NOISE))));
        assert_ne!(render(Some(&noise_filter(NOISE))), render(Some(&noise_filter(30.))));
        assert_eq!(noise_filter(500.), noise_filter(30.));
        assert_eq!(noise_filter(f64::NAN), noise_filter(NOISE));
    }
    #[test]
    fn a_quieter_file_measures_quieter_and_silence_measures_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let level = |name: &str, source: &str| {
            let out = dir.path().join(name);
            assert!(video::ffmpeg().args(["-y", "-f", "lavfi", "-i", source, "-t", "3"]).arg(&out)
                .stderr(Stdio::null()).status().unwrap().success());
            measure_loudness(&out, 0., 3.).unwrap()
        };
        let loud = level("loud.wav", "sine=frequency=800:sample_rate=48000,volume=1").unwrap();
        let soft = level("soft.wav", "sine=frequency=800:sample_rate=48000,volume=0.25").unwrap();
        assert!((loud - soft - 12.).abs() < 1., "{loud} {soft}");
        assert_eq!(level("none.wav", "anullsrc=r=48000"), None);
    }
    #[test]
    fn subtitles_never_overwrite_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("subtitles.srt");
        let text = "1\n00:00:00,000 --> 00:00:01,000\nLake\n";
        edit_subtitles(path.clone(), text.into()).unwrap();
        assert!(edit_subtitles(path.clone(), "replacement".into()).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), text);
        assert!(edit_subtitles(dir.path().join("wrong.mp4"), text.into()).is_err());
        edit_subtitles(dir.path().join("subtitles.vtt"), "WEBVTT\n".into()).unwrap();
    }
    #[test]
    fn voice_input_becomes_local_pcm_and_bad_input_leaves_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let take = video::ffmpeg()
            .args([
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=350:duration=0.5",
                "-c:a",
                "libopus",
                "-f",
                "webm",
                "pipe:1",
            ])
            .output()
            .unwrap();
        assert!(take.status.success());
        let file = write_voice(dir.path().to_owned(), &take.stdout).unwrap();
        assert!(std::fs::metadata(file).unwrap().len() > 45000);
        assert!(write_voice(dir.path().to_owned(), b"invalid").is_err());
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }
}
