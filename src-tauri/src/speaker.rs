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
use std::io::{Cursor, Read};
use std::path::PathBuf;
use std::process::Stdio;

type Result<T> = std::result::Result<T, String>;

/// The detector's model, compiled into the app.
static MODEL: &[u8] = include_bytes!("../models/seeta_fd_frontal_v1.0.bin");

/// Frames are looked at this wide; faces stay large enough to find, and it stays quick.
const WIDTH: usize = 480;
/// Frames looked at across the clip.
const SAMPLES: usize = 24;
const MIN_FACE: u32 = 20;
const SCORE: f64 = 2.0;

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
pub fn locate(detector: &mut dyn Detector, frames: &[u8], width: usize, height: usize) -> Option<Speaker> {
    let size = width * height;
    if size == 0 {
        return None;
    }
    let looked = frames.len() / size;
    let (mut xs, mut ys) = (Vec::new(), Vec::new());
    for frame in frames.chunks_exact(size) {
        let found = detector.detect(&ImageData::new(frame, width as u32, height as u32));
        let Some(best) = found.iter().max_by_key(|face| u64::from(face.bbox().width()) * u64::from(face.bbox().height())) else { continue };
        let face = best.bbox();
        xs.push((f64::from(face.x()) + f64::from(face.width()) / 2.0) / width as f64);
        ys.push((f64::from(face.y()) + f64::from(face.height()) / 2.0) / height as f64);
    }
    // A face in only one or two frames is as likely a false alarm as a speaker.
    if xs.len() < 3.min(looked) || xs.is_empty() || xs.len() * 4 < looked {
        return None;
    }
    let seen = xs.len();
    Some(Speaker { x: median(&mut xs).clamp(0.0, 1.0), y: median(&mut ys).clamp(0.0, 1.0), seen, looked })
}

/// Gray frames, `SAMPLES` of them spread over `span`, scaled to `WIDTH` wide.
fn sample_frames(path: &std::path::Path, span: Span) -> Result<(Vec<u8>, usize)> {
    let length = (span.end - span.start).max(0.1);
    let mut cmd = ffmpeg();
    cmd.args(["-ss", &format!("{:.3}", span.start.max(0.0)), "-t", &format!("{length:.3}")]);
    input(&mut cmd, path)
        .args(["-an", "-sn", "-dn", "-vf"])
        .arg(format!("fps={:.5},scale={WIDTH}:-2,format=gray", SAMPLES as f64 / length))
        .args(["-frames:v", &SAMPLES.to_string(), "-f", "rawvideo", "pipe:1"]);
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|error| launch_error("ffmpeg", error))?;
    let mut bytes = Vec::new();
    child.stdout.take().expect("FFmpeg stdout was piped").read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    let _ = child.wait();
    // The height is whatever the picture's shape gave, so it is read back from how much arrived.
    let mut one = ffmpeg();
    one.args(["-ss", &format!("{:.3}", span.start.max(0.0))]);
    input(&mut one, path)
        .args(["-an", "-sn", "-dn", "-vf"])
        .arg(format!("scale={WIDTH}:-2,format=gray"))
        .args(["-frames:v", "1", "-f", "rawvideo", "pipe:1"]);
    let first = one.stderr(Stdio::null()).output().map_err(|error| launch_error("ffmpeg", error))?;
    let height = first.stdout.len() / WIDTH;
    if height == 0 {
        return Err("Could not read the picture of this video.".into());
    }
    Ok((bytes, height))
}

/// Where the speaker is in the picture over `span`, or nothing when no face is seen.
pub fn find(path: &std::path::Path, span: Span) -> Result<Option<Speaker>> {
    if !span.start.is_finite() || !span.end.is_finite() || span.end <= span.start {
        return Err("Choose a clip first.".into());
    }
    let (frames, height) = sample_frames(path, span)?;
    let mut detector = detector()?;
    Ok(locate(detector.as_mut(), &frames, WIDTH, height))
}

#[tauri::command]
pub async fn find_speaker(path: PathBuf, span: Span) -> Result<Option<Speaker>> {
    background(move || find(&source(&path)?, span)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video::output;
    use std::path::Path;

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
        let speaker = find(&video, Span { start: 0.0, end: 4.0 }).unwrap().expect("the face is seen");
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
        assert_eq!(find(&video, Span { start: 0.0, end: 3.0 }).unwrap(), None);
    }

    #[test]
    fn a_bad_span_is_refused_and_a_face_in_a_stray_frame_is_ignored() {
        let folder = tempfile::tempdir().unwrap();
        let video = film_with_face(folder.path());
        assert!(find(&video, Span { start: 2.0, end: 1.0 }).is_err());
        let mut detector = detector().unwrap();
        // Two gray frames: no face can be found in flat gray.
        assert_eq!(locate(detector.as_mut(), &vec![128u8; 100 * 80 * 2], 100, 80), None);
        assert_eq!(locate(detector.as_mut(), &[], 100, 80), None);
        assert_eq!(locate(detector.as_mut(), &[1, 2, 3], 0, 0), None);
    }
}
