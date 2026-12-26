//! Small pictures out of a file: one at every new shot, and one every few seconds in between.
use crate::video;
use std::{io::Read, path::Path, process::Stdio};

/// Both models look at squares of this size. The picture is squeezed into it, as they were trained.
pub(crate) const SIDE: usize = 224;
const PIXELS: usize = SIDE * SIDE * 3;
/// Pictures looked at for each second of a video, to notice a new shot.
const RATE: f64 = 2.;
/// Seconds between two stills of one shot, when something moves.
const GAP: f64 = 2.;
/// Most stills of an even length. A longer video gets them further apart.
const MOST: f64 = 3600.;
/// Mean change of brightness, of 255, from one look to the next.
const NEW_SHOT: f64 = 24.;
/// Below this nothing worth another still has changed.
const SAME: f64 = 1.5;
const PHOTOS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

pub(crate) struct Still {
    pub at: f64,
    /// The first picture of a shot.
    pub opens: bool,
    /// Red, green and blue bytes.
    pub rgb: Vec<u8>,
}

pub(crate) fn is_photo(path: &Path) -> bool {
    path.extension().and_then(|end| end.to_str()).is_some_and(|end| PHOTOS.contains(&end.to_ascii_lowercase().as_str()))
}

/// The picture in 28 by 28 patches, which noise and grain do not change.
fn rough(rgb: &[u8]) -> Vec<f64> {
    const PATCH: usize = 8;
    let side = SIDE / PATCH;
    let mut sums = vec![0u32; side * side * 3];
    for (at, value) in rgb.iter().enumerate() {
        let (x, y) = (at / 3 % SIDE / PATCH, at / 3 / SIDE / PATCH);
        sums[(y * side + x) * 3 + at % 3] += u32::from(*value);
    }
    sums.into_iter().map(|sum| f64::from(sum) / (PATCH * PATCH) as f64).collect()
}

fn change(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(a, b)| (a - b).abs()).sum::<f64>() / a.len() as f64
}

/// Decides which looks at a video are worth keeping.
struct Picker {
    gap: f64,
    last_look: Vec<f64>,
    kept: Vec<f64>,
    kept_at: f64,
}

impl Picker {
    /// Nothing when this look adds nothing, or else whether it opens a shot.
    fn pick(&mut self, at: f64, rgb: &[u8]) -> Option<bool> {
        let look = rough(rgb);
        let opens = self.last_look.is_empty() || change(&look, &self.last_look) >= NEW_SHOT;
        let keep = opens || (at - self.kept_at >= self.gap - 1e-6 && change(&look, &self.kept) >= SAME);
        if keep {
            self.kept.clone_from(&look);
            self.kept_at = at;
        }
        self.last_look = look;
        keep.then_some(opens)
    }
}

/// Gives the stills of a file to `each`, in order. An error from `each` ends it.
pub(crate) fn read(path: &Path, duration: f64, mut each: impl FnMut(Still) -> Result<(), String>) -> Result<(), String> {
    let photo = is_photo(path);
    let mut ffmpeg = video::ffmpeg();
    // Leaves the rest of the computer to the person who is editing.
    ffmpeg.args(["-threads", "2"]);
    video::input(&mut ffmpeg, path);
    let pace = if photo { String::new() } else { format!("fps=fps={RATE}:round=near:start_time=0,") };
    ffmpeg.args(["-map", "0:v:0", "-an", "-sn"]);
    if photo {
        ffmpeg.args(["-frames:v", "1"]);
    }
    ffmpeg
        .args(["-vf", &format!("{pace}scale={SIDE}:{SIDE}:flags=bilinear,format=rgb24"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = ffmpeg.spawn().map_err(|error| video::launch_error("ffmpeg", error))?;
    let mut from = child.stdout.take().ok_or("The file can’t be read.")?;
    let mut picker = Picker { gap: GAP.max(duration / MOST), last_look: Vec::new(), kept: Vec::new(), kept_at: 0. };
    let mut rgb = vec![0; PIXELS];
    let mut looks = 0u32;
    let mut done = Ok(());
    while from.read_exact(&mut rgb).is_ok() {
        let at = f64::from(looks) / RATE;
        looks += 1;
        if let Some(opens) = picker.pick(at, &rgb) {
            done = each(Still { at, opens, rgb: rgb.clone() });
            if done.is_err() {
                break;
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    if looks == 0 {
        return Err("The pictures of this file can’t be read.".into());
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stills(source: &str, suffix: &str) -> Vec<(f64, bool, [u8; 3])> {
        let file = tempfile::Builder::new().suffix(suffix).tempfile().unwrap();
        let made = video::ffmpeg().args(["-filter_complex", source, "-map", "[v]"]).arg(file.path()).status().unwrap();
        assert!(made.success());
        let mut found = Vec::new();
        read(file.path(), 10., |still| {
            let middle = (SIDE * SIDE / 2 + SIDE / 2) * 3;
            found.push((still.at, still.opens, [still.rgb[middle], still.rgb[middle + 1], still.rgb[middle + 2]]));
            Ok(())
        }).unwrap();
        found
    }

    #[test]
    fn a_new_shot_is_noticed_and_a_still_picture_is_not_repeated() {
        let found = stills("color=red:s=320x180:d=5:r=25[a];color=blue:s=320x180:d=4:r=25[b];[a][b]concat[v]", ".mp4");
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found[0].0 == 0. && found[0].1 && found[0].2[0] > 200 && found[0].2[2] < 60);
        assert!((found[1].0 - 5.).abs() <= 0.5 && found[1].1 && found[1].2[2] > 200);
    }

    #[test]
    fn a_moving_shot_gets_a_still_every_two_seconds() {
        let found = stills("testsrc=s=320x180:d=9:r=30[v]", ".mp4");
        let times: Vec<f64> = found.iter().map(|still| still.0).collect();
        assert_eq!(times, [0., 2., 4., 6., 8.]);
        assert!(found.iter().skip(1).all(|still| !still.1));
    }

    #[test]
    fn a_photo_has_one_still() {
        let found = stills("color=green:s=300x900:d=0.04:r=25,format=rgb24[v]", ".png");
        assert_eq!(found.len(), 1);
        assert!(is_photo(Path::new("a/B.JPG")) && !is_photo(Path::new("a/b.mp4")));
    }

    #[test]
    fn a_file_without_pictures_says_so() {
        let file = tempfile::Builder::new().suffix(".mp4").tempfile().unwrap();
        assert!(read(file.path(), 1., |_| Ok(())).is_err());
    }
}
