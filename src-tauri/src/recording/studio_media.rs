use super::studio::{process, Target};
use crate::video::{command, input, source};
use std::{
    io::Cursor,
    path::{Path, PathBuf},
};

#[derive(serde::Deserialize)]
pub(crate) struct VoiceRequest {
    path: PathBuf,
    track: usize,
    amount: f64,
    target: Target,
    range: Option<[f64; 2]>,
}

#[cfg(test)]
#[test]
fn saves_a_selected_track_and_preserves_the_source() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("take.mp4");
    assert!(command("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=s=160x90:d=2",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=d=2",
            "-f",
            "lavfi",
            "-i",
            "sine=d=2:r=48000",
            "-map",
            "0:v",
            "-map",
            "1:a",
            "-map",
            "2:a",
            "-c:v",
            "libx264",
            "-c:a",
            "aac"
        ])
        .arg(&path)
        .status()
        .unwrap()
        .success());
    let original = std::fs::read(&path).unwrap();
    let mut request = VoiceRequest { path: path.clone(), track: 1, amount: 0.7, target: Target::Podcast, range: None };
    assert_eq!(tracks(&path).unwrap().len(), 2);
    let preview = compare(&request).unwrap();
    assert!(preview.len() >= 48000 * 16);
    assert!(preview.iter().any(|&byte| byte != 0));
    let saved = render(&request).unwrap();
    assert!((saved.loudness + 16.0).abs() < 1.0);
    assert!(saved.peak <= -1.0);
    assert_eq!(tracks(&saved.path).unwrap().len(), 1);
    request.range = Some([0.25, 1.25]);
    let clip = render(&request).unwrap();
    assert_ne!(saved.path, clip.path);
    assert!((crate::video::probe(clip.path).unwrap().duration - 1.0).abs() < 0.06);
    request.range = Some([1.25, 0.25]);
    assert!(render(&request).is_err());
    assert_eq!(std::fs::read(path).unwrap(), original);
}
type Result<T> = std::result::Result<T, String>;

fn tracks(path: &Path) -> Result<Vec<String>> {
    let mut probe = command("ffprobe");
    probe.args([
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index:stream_tags=title,handler_name",
        "-of",
        "json",
    ]);
    let data = input(&mut probe, &source(path)?).output().map_err(|e| e.to_string())?;
    let info: serde_json::Value = serde_json::from_slice(&data.stdout).map_err(|e| e.to_string())?;
    let streams =
        info["streams"].as_array().filter(|s| !s.is_empty() && data.status.success()).ok_or("No audio tracks found.")?;
    Ok(streams
        .iter()
        .enumerate()
        .map(|(i, stream)| {
            let tags = &stream["tags"];
            let title = tags["title"]
                .as_str()
                .or_else(|| tags["handler_name"].as_str())
                .filter(|name| !name.is_empty() && *name != "SoundHandler");
            match title {
                Some(name) => format!("{} · {name}", i + 1),
                None => format!("Track {}", i + 1),
            }
        })
        .collect())
}

fn media_input(req: &VoiceRequest, preview: bool) -> std::process::Command {
    let mut cmd = command("ffmpeg");
    cmd.args(["-nostdin", "-v", "error", "-xerror"]);
    if let Some([start, end]) = req.range {
        cmd.arg("-ss").arg(start.to_string());
        cmd.arg("-t").arg(if preview { (end - start).min(10.0) } else { end - start }.to_string());
    } else if preview {
        cmd.args(["-t", "10"]);
    }
    input(&mut cmd, &req.path);
    cmd
}

const PCM: [&str; 6] = ["-f", "f32le", "-ar", "48000", "-ac", "2"];

fn decode(req: &VoiceRequest, preview: bool) -> Result<std::fs::File> {
    if !(0.0..=1.0).contains(&req.amount) || req.range.is_some_and(|[a, b]| !a.is_finite() || !b.is_finite() || a < 0.0 || b <= a)
    {
        return Err("Check the clip range and voice amount.".into());
    }
    if req.track >= tracks(&req.path)?.len() {
        return Err("Choose an available audio track.".into());
    }
    let raw = tempfile::tempfile().map_err(|e| e.to_string())?;
    let status = media_input(req, preview)
        .arg("-map")
        .arg(format!("0:a:{}", req.track))
        .args(PCM)
        .arg("pipe:1")
        .stdout(raw.try_clone().map_err(|e| e.to_string())?)
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() || raw.metadata().map_err(|e| e.to_string())?.len() < 19200 * 8 {
        return Err("Could not read at least 0.4 seconds of audio. Check the file and free disk space.".into());
    }
    Ok(raw)
}

fn compare(req: &VoiceRequest) -> Result<Vec<u8>> {
    let mut raw = decode(req, true)?;
    let mut bytes = Vec::new();
    for amount in [None, Some(req.amount)] {
        let mut pcm = Cursor::new(Vec::new());
        process(&mut raw, &mut pcm, amount, req.target).map_err(|e| e.to_string())?;
        bytes.extend(pcm.into_inner());
    }
    Ok(bytes)
}

#[derive(serde::Serialize)]
pub(crate) struct Rendered {
    path: PathBuf,
    loudness: f64,
    peak: f64,
    seconds: f64,
    target: f64,
}

fn render(req: &VoiceRequest) -> Result<Rendered> {
    let mut raw = decode(req, false)?;
    let mut polished = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    let report = process(&mut raw, polished.as_file_mut(), Some(req.amount), req.target).map_err(|e| e.to_string())?;
    drop(raw);
    let parent = req.path.parent().ok_or("Missing video folder.")?;
    let stem = req.path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = if req.range.is_none() && req.path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("mkv")) {
        "mkv"
    } else {
        "mp4"
    };
    let staged = tempfile::Builder::new().suffix(&format!(".{ext}")).tempfile_in(parent).map_err(|e| e.to_string())?;
    let mut cmd = media_input(req, false);
    cmd.args(PCM);
    input(&mut cmd, polished.path());
    cmd.args(["-map", "0:v:0", "-map", "1:a:0"]);
    if req.range.is_some() {
        cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "17"]);
    } else {
        cmd.args(["-c:v", "copy"]);
    }
    cmd.args(["-c:a", "aac", "-b:a", "256k", "-y"]).arg(staged.path());
    if !cmd.status().map_err(|e| e.to_string())?.success() {
        return Err("Could not save the improved-voice video. Check the source and available disk space.".into());
    }
    let mut file = staged;
    for n in 1..=999 {
        let suffix = if n == 1 { String::new() } else { format!(" ({n})") };
        let path = parent.join(format!("{stem} - Improved voice{suffix}.{ext}"));
        match file.persist_noclobber(&path) {
            Ok(_) => {
                return Ok(Rendered {
                    path,
                    loudness: report.loudness,
                    peak: report.peak,
                    seconds: report.before.seconds,
                    target: report.settings.target,
                })
            }
            Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => file = err.file,
            Err(err) => return Err(err.error.to_string()),
        }
    }
    Err("Choose a different source name. Too many copies exist.".into())
}

#[tauri::command]
pub(crate) async fn studio_tracks(path: PathBuf) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || tracks(&path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn studio_compare(request: VoiceRequest) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || compare(&request).map(tauri::ipc::Response::new))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn studio_render(request: VoiceRequest) -> Result<Rendered> {
    tauri::async_runtime::spawn_blocking(move || render(&request)).await.map_err(|e| e.to_string())?
}
