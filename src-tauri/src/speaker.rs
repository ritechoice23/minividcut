//! Finds where the speaker is in the picture, so a wide video can be cropped to
//! a tall frame around them instead of around the middle.
//!
//! A handful of frames are taken from the clip, a face detector runs on each (the
//! SeetaFace model is part of the app, so nothing is downloaded and nothing leaves
//! this PC), and the typical position of the biggest face is returned as a share of
//! the picture. The interface turns that into a frame position.

use crate::video::{background, ffmpeg, input, launch_error, source};
use rustface::{Detector, ImageData};
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read, Seek};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};

type Result<T> = std::result::Result<T, String>;

/// The detector's model, compiled into the app.
static MODEL: &[u8] = include_bytes!("../models/seeta_fd_frontal_v1.0.bin");

/// Frames are looked at this wide; faces stay large enough to find, and it stays quick.
const WIDTH: usize = 480;
/// Frames looked at across the clip.
const SAMPLES: usize = 24;
const MIN_FACE: u32 = 20;
const SCORE: f64 = 2.0;
const CANCELED: &str = "Speaker search canceled.";

#[derive(Default)]
pub struct SpeakerSearch(Mutex<Option<(String, Arc<AtomicBool>)>>);

fn check_cancel(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) { Err(CANCELED.into()) } else { Ok(()) }
}

#[derive(Clone, Copy, Deserialize)]
pub struct Span {
    start: f64,
    end: f64,
}

/// Where the speaker's face usually is, from 0 to 1 across and down the picture.
#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
pub struct Speaker {
    pub x: f64,
    pub y: f64,
    /// Frames a face was found in, out of the frames looked at.
    pub seen: usize,
    pub looked: usize,
}

fn detector() -> Result<Box<dyn Detector>> {
    let model = rustface::read_model(Cursor::new(MODEL)).map_err(|error| format!("The face detector could not start: {error}"))?;
    let mut detector = rustface::create_detector_with_model(model);
    detector.set_min_face_size(MIN_FACE);
    detector.set_score_thresh(SCORE);
    detector.set_pyramid_scale_factor(0.8);
    detector.set_slide_window_step(4, 4);
    Ok(detector)
}

fn median(values: &mut [f64]) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 0 { (values[middle - 1] + values[middle]) / 2.0 } else { values[middle] }
}

/// The centre of the biggest face in each gray frame that has one, then their typical place.
/// `frames` holds whole frames of `width` x `height` bytes back to back.
fn locate(
    detector: &mut dyn Detector, frames: &[u8], width: usize, height: usize,
    cancel: &AtomicBool, mut report: impl FnMut(usize, usize),
) -> Result<Option<Speaker>> {
    let size = width * height;
    if size == 0 {
        return Ok(None);
    }
    let looked = frames.len() / size;
    let (mut xs, mut ys) = (Vec::new(), Vec::new());
    for (index, frame) in frames.chunks_exact(size).enumerate() {
        check_cancel(cancel)?;
        let found = detector.detect(&ImageData::new(frame, width as u32, height as u32));
        report(index + 1, looked);
        let Some(best) = found.iter().max_by_key(|face| u64::from(face.bbox().width()) * u64::from(face.bbox().height())) else { continue };
        let face = best.bbox();
        xs.push((f64::from(face.x()) + f64::from(face.width()) / 2.0) / width as f64);
        ys.push((f64::from(face.y()) + f64::from(face.height()) / 2.0) / height as f64);
    }
    check_cancel(cancel)?;
    // A face in only one or two frames is as likely a false alarm as a speaker.
    if xs.len() < 3.min(looked) || xs.is_empty() || xs.len() * 4 < looked {
        return Ok(None);
    }
    let seen = xs.len();
    Ok(Some(Speaker { x: median(&mut xs).clamp(0.0, 1.0), y: median(&mut ys).clamp(0.0, 1.0), seen, looked }))
}

fn read_frames(cmd: &mut Command, cancel: &AtomicBool) -> Result<Vec<u8>> {
    check_cancel(cancel)?;
    // A temporary file keeps FFmpeg from blocking on a full stdout pipe while we check for cancellation.
    let mut frames = tempfile::tempfile().map_err(|error| error.to_string())?;
    let output = frames.try_clone().map_err(|error| error.to_string())?;
    let mut child = cmd.stdout(output).stderr(Stdio::null()).spawn()
        .map_err(|error| launch_error("ffmpeg", error))?;
    loop {
        let result = check_cancel(cancel).and_then(|()| child.try_wait().map_err(|error| error.to_string()));
        match result {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("Could not read the picture of this video.".into()),
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        }
    }
    let mut bytes = Vec::new();
    frames.rewind().and_then(|()| frames.read_to_end(&mut bytes)).map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// Gray frames, `SAMPLES` of them spread over `span`, scaled to `WIDTH` wide.
fn sample_frames(path: &std::path::Path, span: Span, cancel: &AtomicBool) -> Result<(Vec<u8>, usize)> {
    let length = (span.end - span.start).max(0.1);
    let mut cmd = ffmpeg();
    cmd.args(["-ss", &format!("{:.3}", span.start.max(0.0)), "-t", &format!("{length:.3}")]);
    input(&mut cmd, path)
        .args(["-an", "-sn", "-dn", "-vf"])
        .arg(format!("fps={:.5},scale={WIDTH}:-2,format=gray", SAMPLES as f64 / length))
        .args(["-frames:v", &SAMPLES.to_string(), "-f", "rawvideo", "pipe:1"]);
    let bytes = read_frames(&mut cmd, cancel)?;
    // The height is whatever the picture's shape gave, so it is read back from how much arrived.
    let mut one = ffmpeg();
    one.args(["-ss", &format!("{:.3}", span.start.max(0.0))]);
    input(&mut one, path)
        .args(["-an", "-sn", "-dn", "-vf"])
        .arg(format!("scale={WIDTH}:-2,format=gray"))
        .args(["-frames:v", "1", "-f", "rawvideo", "pipe:1"]);
    let height = read_frames(&mut one, cancel)?.len() / WIDTH;
    if height == 0 {
        return Err("Could not read the picture of this video.".into());
    }
    Ok((bytes, height))
}

/// Where the speaker is in the picture over `span`, or nothing when no face is seen.
fn find(
    path: &std::path::Path, span: Span, cancel: &AtomicBool, report: impl FnMut(usize, usize),
) -> Result<Option<Speaker>> {
    if !span.start.is_finite() || !span.end.is_finite() || span.end <= span.start {
        return Err("Choose a clip first.".into());
    }
    let (frames, height) = sample_frames(path, span, cancel)?;
    let mut detector = detector()?;
    locate(detector.as_mut(), &frames, WIDTH, height, cancel, report)
}

#[tauri::command]
pub async fn find_speaker(
    jobs: State<'_, SpeakerSearch>, path: PathBuf, span: Span, job_id: String, progress: Channel<u32>,
) -> Result<Option<Speaker>> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = jobs.0.lock().map_err(|error| error.to_string())?;
        if active.is_some() {
            return Err("A speaker search is already running.".into());
        }
        *active = Some((job_id, Arc::clone(&cancel)));
    }
    let _ = progress.send(0);
    let result = background(move || find(&source(&path)?, span, &cancel, |done, total| {
        let _ = progress.send((done * 100 / total) as u32);
    })).await;
    *jobs.0.lock().map_err(|error| error.to_string())? = None;
    result
}

#[tauri::command]
pub fn cancel_speaker_search(jobs: State<'_, SpeakerSearch>, job_id: String) -> Result<()> {
    if let Some((id, cancel)) = jobs.0.lock().map_err(|error| error.to_string())?.as_ref() {
        if *id == job_id {
            cancel.store(true, Ordering::Relaxed);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video::output;
    use std::path::Path;

    fn find_in_video(path: &Path, span: Span) -> Result<Option<Speaker>> {
        find(path, span, &AtomicBool::new(false), |_, _| {})
    }

    /// A 1280x720 video, black except for one face placed to the right of centre.
    fn film_with_face(folder: &Path) -> PathBuf {
        let face = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/face.png");
        let video = folder.join("face.mp4");
        output(
            ffmpeg()
                .args(["-f", "lavfi", "-i", "color=c=black:s=1280x720:r=10:d=4", "-i"])
                .arg(&face)
                .args(["-filter_complex", "[0][1]overlay=800:150", "-pix_fmt", "yuv420p"])
                .arg(&video),
            "ffmpeg",
            "Could not make the test video",
        )
        .unwrap();
        video
    }

    #[test]
    fn the_model_is_part_of_the_app_and_loads() {
        assert!(MODEL.len() > 1_000_000);
        assert!(detector().is_ok());
    }

    #[test]
    fn a_face_right_of_centre_is_found_there() {
        let folder = tempfile::tempdir().unwrap();
        let video = film_with_face(folder.path());
        let speaker = find_in_video(&video, Span { start: 0.0, end: 4.0 }).unwrap().expect("the face is seen");
        // The face is centred about 1005 of 1280 across and 330 of 720 down.
        assert!((speaker.x - 0.785).abs() < 0.06, "x {}", speaker.x);
        assert!((speaker.y - 0.458).abs() < 0.08, "y {}", speaker.y);
        assert!(speaker.seen >= speaker.looked / 2, "{speaker:?}");
    }

    #[test]
    fn a_picture_without_a_face_gives_no_answer_instead_of_a_guess() {
        let folder = tempfile::tempdir().unwrap();
        let video = folder.path().join("empty.mp4");
        output(
            ffmpeg().args(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=10:d=3", "-pix_fmt", "yuv420p"]).arg(&video),
            "ffmpeg",
            "Could not make the test video",
        )
        .unwrap();
        assert_eq!(find_in_video(&video, Span { start: 0.0, end: 3.0 }).unwrap(), None);
    }

    #[test]
    fn a_bad_span_is_refused_and_a_face_in_a_stray_frame_is_ignored() {
        let folder = tempfile::tempdir().unwrap();
        let video = film_with_face(folder.path());
        assert!(find_in_video(&video, Span { start: 2.0, end: 1.0 }).is_err());
        let mut detector = detector().unwrap();
        let cancel = AtomicBool::new(false);
        // Two gray frames: no face can be found in flat gray.
        assert_eq!(locate(detector.as_mut(), &vec![128u8; 100 * 80 * 2], 100, 80, &cancel, |_, _| {}).unwrap(), None);
        assert_eq!(locate(detector.as_mut(), &[], 100, 80, &cancel, |_, _| {}).unwrap(), None);
        assert_eq!(locate(detector.as_mut(), &[1, 2, 3], 0, 0, &cancel, |_, _| {}).unwrap(), None);
    }

    #[test]
    fn canceling_while_detecting_stops_after_the_current_frame() {
        let mut detector = detector().unwrap();
        let cancel = AtomicBool::new(false);
        let frames = vec![128u8; 100 * 80 * 3];
        let mut progress = Vec::new();
        let result = locate(detector.as_mut(), &frames, 100, 80, &cancel, |done, total| {
            progress.push((done, total));
            cancel.store(true, Ordering::Relaxed);
        });
        assert_eq!(result.unwrap_err(), CANCELED);
        assert_eq!(progress, vec![(1, 3)]);
    }
}
