//! Outlines of the person in footage, so an edit can put something else behind them.
//!
//! An outline belongs to a file, not to an edit: cutting, moving and slowing a clip changes nothing
//! about it, and every edit that uses the file shares it. It is kept in parts of 30 pictures each, so
//! only the seconds that are used have to be made, and a clip that is made longer adds to what is
//! there. The folder is a cache. Anything missing from it can be made again.
use recording_picture::compositor::Frame;
use crate::recording::{cutout::{catalog::Model, offline::{self, Finder, Shaper}, Hub}};
use crate::video;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{atomic::{AtomicBool, Ordering::Relaxed}, Arc, Mutex},
    time::UNIX_EPOCH,
};
use tauri::{ipc::{Channel, Response}, State};

/// Pictures in one part.
const PER: u32 = 30;
/// The longer side of an outline.
const LONG: u64 = 960;
/// What all outlines together may take up. The ones used longest ago go first.
const MOST: u64 = 3 << 30;
const CANCELED: &str = "Canceled.";
const PICTURES: [&str; 6] = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

/// How one file was outlined.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Shape {
    /// Pictures a second. A photo has one picture.
    rate: f64,
    frames: u32,
    width: usize,
    height: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outline {
    #[serde(flatten)]
    shape: Shape,
    per: u32,
    parts: Vec<u32>,
    /// The model that would make the rest, or nothing when none is on this computer yet.
    model: Option<&'static str>,
}

/// The outline being made now. There is only ever one, because each uses all the computer has to give.
static MAKING: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn making() -> std::sync::MutexGuard<'static, Option<Arc<AtomicBool>>> {
    MAKING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The folder of a file's outline. It changes with the file, so another file under the same name starts afresh.
fn folder(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let about = fs::metadata(path).map_err(|_| "This file can’t be found.".to_string())?;
    let changed = about.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_millis());
    let name = Sha256::digest(format!("{}|{}|{changed}", path.to_string_lossy(), about.len()));
    Ok(root.join("outlines").join(name[..16].iter().map(|byte| format!("{byte:02x}")).collect::<String>()))
}

fn part_file(folder: &Path, part: u32) -> PathBuf {
    folder.join(format!("{part:06}.png"))
}

fn parts_in(folder: &Path) -> Vec<u32> {
    let mut parts: Vec<u32> = fs::read_dir(folder).into_iter().flatten().flatten()
        .filter_map(|entry| entry.file_name().to_str()?.strip_suffix(".png")?.parse().ok())
        .collect();
    parts.sort_unstable();
    parts
}

fn known_shape(folder: &Path) -> Option<Shape> {
    serde_json::from_slice(&fs::read(folder.join("shape.json")).ok()?).ok()
}

fn is_photo(path: &Path) -> bool {
    path.extension().and_then(|end| end.to_str()).is_some_and(|end| PICTURES.contains(&end.to_ascii_lowercase().as_str()))
}

fn fitted(width: u64, height: u64) -> (usize, usize) {
    let long = width.max(height).max(1);
    let to = |side: u64| ((side * LONG.min(long) / long).max(32) / 2 * 2) as usize;
    (to(width), to(height))
}

fn measure(path: &Path) -> Result<Shape, String> {
    if is_photo(path) {
        let read = video::command("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(path).output().map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&read.stdout);
        let mut sides = text.trim().split(',').filter_map(|side| side.parse::<u64>().ok());
        let (Some(width), Some(height)) = (sides.next(), sides.next()) else { return Err("This picture can’t be read.".into()) };
        let (width, height) = fitted(width, height);
        return Ok(Shape { rate: 1., frames: 1, width, height });
    }
    let about = video::probe(path.into())?;
    let rate = if about.frame_rate > 1. { about.frame_rate.min(60.) } else { 30. };
    let (width, height) = fitted(about.width, about.height);
    Ok(Shape { rate, frames: ((about.duration * rate).ceil() as u32).max(1), width, height })
}

fn shape_of(folder: &Path, path: &Path) -> Result<Shape, String> {
    known_shape(folder).map_or_else(|| measure(path), Ok)
}

/// The parts that hold some stretches of a file, in its own seconds.
fn wanted(shape: &Shape, ranges: &[[f64; 2]]) -> BTreeSet<u32> {
    let frame = |time: f64| ((time.max(0.) * shape.rate + 0.01) as u32).min(shape.frames - 1);
    ranges.iter().filter(|[from, to]| from.is_finite() && to.is_finite() && to >= from).flat_map(|&[from, to]| frame(from) / PER..=frame(to) / PER).collect()
}

/// Parts next to each other are made in one go, so the outline stays steady across them.
fn runs(parts: &BTreeSet<u32>) -> Vec<(u32, u32)> {
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for &part in parts {
        match runs.last_mut() {
            Some(run) if run.1 + 1 == part => run.1 = part,
            _ => runs.push((part, part)),
        }
    }
    runs
}

fn save_part(file: &Path, shape: &Shape, pictures: &[u8]) -> Result<(), String> {
    let written = fs::File::create(file).map_err(|e| e.to_string())?;
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(written), shape.width as u32, (pictures.len() / shape.width) as u32);
    encoder.set_color(png::ColorType::Grayscale);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder.set_filter(png::FilterType::Up);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(pictures).and_then(|()| writer.finish()).map_err(|_| "The outline could not be saved. Check that there is free disk space.".to_string())
}

fn read_part(file: &Path) -> Result<Vec<u8>, String> {
    let gone = |_| "This part of the outline is missing.".to_string();
    let mut reader = png::Decoder::new(std::io::BufReader::new(fs::File::open(file).map_err(|_| gone(()))?)).read_info().map_err(|_| gone(()))?;
    let mut pictures = vec![0; reader.output_buffer_size()];
    let read = reader.next_frame(&mut pictures).map_err(|_| gone(()))?;
    pictures.truncate(read.buffer_size());
    Ok(pictures)
}

/// Gives every picture from the first to the last of some parts to `each`, in order.
fn pictures(path: &Path, shape: &Shape, (first, last): (u32, u32), mut each: impl FnMut(u32, Frame) -> Result<(), String>) -> Result<(), String> {
    let (begin, end) = (first * PER, ((last + 1) * PER).min(shape.frames));
    let mut read = video::ffmpeg();
    if begin > 0 {
        // A little before the picture that is meant, so rounding can never skip it.
        read.args(["-ss", &format!("{:.6}", (f64::from(begin) - 0.25) / shape.rate)]);
    }
    video::input(&mut read, path);
    let pace = if is_photo(path) { String::new() } else { format!("fps=fps={}:round=near:start_time=0,", shape.rate) };
    read.args(["-map", "0:v:0", "-frames:v", &(end - begin).to_string()])
        .args(["-vf", &format!("{pace}scale={}:{}:out_color_matrix=bt709:out_range=tv,format=nv12", shape.width, shape.height), "-f", "rawvideo", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = read.spawn().map_err(|e| e.to_string())?;
    let mut from = child.stdout.take().unwrap();
    let mut data = vec![0; shape.width * shape.height * 3 / 2];
    let mut done = Ok(());
    for at in begin..end {
        if from.read_exact(&mut data).is_err() {
            // A file is often a picture or two shorter than it says; the last one stands for those.
            if at == begin {
                done = Err("This part of the file can’t be read.".into());
                break;
            }
        }
        done = each(at, Frame { width: shape.width, height: shape.height, data: data.clone(), time: 0, bt709: true, full_range: false });
        if done.is_err() {
            break;
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    done
}

/// Makes the outline of some stretches of a file. Nothing is added to the folder before all of it is done.
fn make(root: &Path, model: &'static Model, path: &Path, ranges: &[[f64; 2]], afresh: bool, stop: &AtomicBool, report: impl Fn(f64)) -> Result<(), String> {
    let folder = folder(root, path)?;
    let shape = shape_of(&folder, path)?;
    let mut parts = wanted(&shape, ranges);
    if !afresh {
        for have in parts_in(&folder) {
            parts.remove(&have);
        }
    }
    if parts.is_empty() {
        return Ok(());
    }
    let outlines = root.join("outlines");
    fs::create_dir_all(&outlines).map_err(|e| e.to_string())?;
    let fresh = tempfile::Builder::new().prefix("making-").tempdir_in(&outlines).map_err(|e| e.to_string())?;
    let (mut done, total) = (0u32, (parts.len() as u32 * PER).min(shape.frames));
    for run in runs(&parts) {
        let mut finder = Finder::new(root, model, shape.width, shape.height)?;
        let (found, waiting) = std::sync::mpsc::sync_channel::<(u32, Frame, offline::Found)>(4);
        let shape = &shape;
        std::thread::scope(|scope| {
            let finding = scope.spawn(move || pictures(path, shape, run, |at, frame| {
                if stop.load(Relaxed) {
                    return Err(CANCELED.into());
                }
                let seen = finder.next(&frame)?;
                // The other side is only ever gone because it failed, and it says why itself.
                found.send((at, frame, seen)).map_err(|_| String::new())
            }));
            let shaped = (|| {
                let mut shaper = Shaper::default();
                let mut held = Vec::with_capacity(shape.width * shape.height * PER as usize);
                for (at, frame, seen) in waiting {
                    held.extend_from_slice(shaper.next(&frame, &seen));
                    done += 1;
                    report(f64::from(done) / f64::from(total));
                    if (at + 1) % PER == 0 || at + 1 == shape.frames {
                        save_part(&part_file(fresh.path(), at / PER), shape, &held)?;
                        held.clear();
                    }
                }
                Ok(())
            })();
            let found = finding.join().map_err(|_| "The outline could not be made.".to_string())?;
            shaped.and(found)
        })?;
    }
    if afresh {
        let _ = fs::remove_dir_all(&folder);
    }
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    fs::write(folder.join("shape.json"), serde_json::to_vec(&shape).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    for part in &parts {
        fs::rename(part_file(fresh.path(), *part), part_file(&folder, *part)).map_err(|e| e.to_string())?;
    }
    tidy(&outlines, &folder, MOST);
    Ok(())
}

/// Lets go of the outlines used longest ago once there are too many, and of what a crash left behind.
fn tidy(outlines: &Path, keep: &Path, most: u64) {
    let mut all: Vec<(std::time::SystemTime, u64, PathBuf)> = fs::read_dir(outlines).into_iter().flatten().flatten().filter_map(|entry| {
        let size = fs::read_dir(entry.path()).ok()?.flatten().filter_map(|file| file.metadata().ok()).map(|file| file.len()).sum();
        let used = fs::metadata(entry.path().join("shape.json")).or_else(|_| entry.metadata()).and_then(|about| about.modified()).ok()?;
        if entry.file_name().to_string_lossy().starts_with("making-") {
            let _ = fs::remove_dir_all(entry.path());
            return None;
        }
        Some((used, size, entry.path()))
    }).collect();
    all.sort();
    let mut total: u64 = all.iter().map(|one| one.1).sum();
    for (_, size, path) in all {
        if path != keep && total > most && fs::remove_dir_all(&path).is_ok() {
            total -= size;
        }
    }
}

async fn away<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

/// What is known of a file's outline, and what could make the rest of it.
#[tauri::command]
pub async fn outline_of(hub: State<'_, Arc<Hub>>, path: PathBuf) -> Result<Outline, String> {
    let root = hub.root.clone();
    away(move || {
        let folder = folder(&root, &path)?;
        let shape = shape_of(&folder, &path)?;
        // Marks it as used, so it is among the last to go.
        if let Ok(file) = fs::File::options().append(true).open(folder.join("shape.json")) {
            let _ = file.set_modified(std::time::SystemTime::now());
        }
        Ok(Outline { shape, per: PER, parts: parts_in(&folder), model: offline::model(&root).map(|model| model.name) })
    }).await
}

#[tauri::command]
pub async fn outline_make(hub: State<'_, Arc<Hub>>, path: PathBuf, ranges: Vec<[f64; 2]>, afresh: bool, progress: Channel<f64>) -> Result<(), String> {
    let root = hub.root.clone();
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut making = making();
        if making.is_some() {
            return Err("Another outline is still being made.".into());
        }
        *making = Some(stop.clone());
    }
    let done = away(move || {
        let model = offline::model(&root).ok_or("Download a background model first.")?;
        let last = std::cell::Cell::new(-1.);
        make(&root, model, &path, &ranges, afresh, &stop, |share| {
            let percent = (share * 100.).floor();
            if percent > last.get() {
                last.set(percent);
                let _ = progress.send(percent);
            }
        })
    }).await;
    *making() = None;
    done
}

#[tauri::command]
pub fn outline_cancel() {
    if let Some(stop) = &*making() {
        stop.store(true, Relaxed);
    }
}

/// The outlines of 30 pictures, one after the other, a byte for each pixel.
#[tauri::command]
pub async fn outline_part(hub: State<'_, Arc<Hub>>, path: PathBuf, part: u32) -> Result<Response, String> {
    let root = hub.root.clone();
    away(move || read_part(&part_file(&folder(&root, &path)?, part)).map(Response::new)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHAPE: Shape = Shape { rate: 25., frames: 260, width: 64, height: 36 };

    #[test]
    fn only_the_parts_that_are_used_are_made() {
        let parts = wanted(&SHAPE, &[[0., 1.], [5., 6.1], [10., 400.]]);
        assert_eq!(parts.iter().copied().collect::<Vec<_>>(), [0, 4, 5, 8]);
        assert_eq!(runs(&parts), [(0, 0), (4, 5), (8, 8)]);
        assert!(wanted(&SHAPE, &[[2., 1.], [f64::NAN, 3.]]).is_empty());
        assert_eq!(fitted(1920, 1080), (960, 540));
        assert_eq!(fitted(1080, 1920), (540, 960));
        assert_eq!(fitted(640, 361), (640, 360));
    }

    #[test]
    fn a_part_is_read_back_exactly() {
        let file = tempfile::tempdir().unwrap();
        let pictures: Vec<u8> = (0..64 * 36 * 7).map(|at| (at % 251) as u8).collect();
        save_part(&part_file(file.path(), 3), &SHAPE, &pictures).unwrap();
        assert_eq!(read_part(&part_file(file.path(), 3)).unwrap(), pictures);
        assert_eq!(parts_in(file.path()), [3]);
        assert!(read_part(&part_file(file.path(), 4)).is_err());
    }

    /// Each picture is numbered by its brightness, so a part that begins one too early or late is seen.
    #[test]
    fn pictures_keep_their_number_wherever_a_part_begins() {
        let file = tempfile::Builder::new().suffix(".mp4").tempfile().unwrap();
        let made = video::ffmpeg().args(["-f", "lavfi", "-i", "color=black:s=64x64:r=30000/1001:d=5,format=yuv420p,geq=lum='20+N':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-y"]).arg(file.path()).stderr(Stdio::null()).status().unwrap();
        assert!(made.success());
        let shape = measure(file.path()).unwrap();
        assert_eq!((shape.width, shape.height), (64, 64));
        for run in [(0, 0), (1, 2), (4, 4)] {
            pictures(file.path(), &shape, run, |at, frame| {
                let bright = i32::from(frame.data[64 * 32 + 32]);
                assert!((bright - 20 - at.min(149) as i32).abs() <= 1, "picture {at} is number {}", bright - 20);
                Ok(())
            }).unwrap();
        }
    }

    #[test]
    fn the_oldest_go_first_and_what_was_left_behind_goes_too() {
        let root = tempfile::tempdir().unwrap();
        for (at, name) in ["a", "b", "c", "making-x"].iter().enumerate() {
            let one = root.path().join(name);
            fs::create_dir(&one).unwrap();
            fs::write(one.join("000000.png"), [0; 100]).unwrap();
            fs::write(one.join("shape.json"), "").unwrap();
            fs::File::options().append(true).open(one.join("shape.json")).unwrap().set_modified(UNIX_EPOCH + std::time::Duration::from_secs(at as u64)).unwrap();
        }
        tidy(root.path(), &root.path().join("a"), 250);
        let left: BTreeSet<String> = fs::read_dir(root.path()).unwrap().flatten().map(|one| one.file_name().into_string().unwrap()).collect();
        assert_eq!(left, ["a", "c"].map(String::from).into());
    }

    /// With the models and a video of this computer:
    /// `MINIVIDCUT_CUTOUT_TEST_ROOT=… MINIVIDCUT_CUTOUT_TEST_VIDEO=… cargo test --lib outlines_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn outlines_real_footage() {
        let root = PathBuf::from(std::env::var("MINIVIDCUT_CUTOUT_TEST_ROOT").unwrap());
        let path = PathBuf::from(std::env::var("MINIVIDCUT_CUTOUT_TEST_VIDEO").unwrap());
        let number = |name: &str, other: f64| std::env::var(name).ok().and_then(|text| text.parse().ok()).unwrap_or(other);
        let from = number("FROM", 0.);
        let range = [from, from + number("SECONDS", 4.)];
        let model = std::env::var("MODEL").ok().and_then(|id| crate::recording::cutout::catalog::find(&id)).or_else(|| offline::model(&root)).unwrap();
        let began = std::time::Instant::now();
        make(&root, model, &path, &[range], true, &AtomicBool::new(false), |_| {}).unwrap();
        eprintln!("{}: {:.1}s for {:.0}s of video, {:?}", model.name, began.elapsed().as_secs_f32(), range[1] - range[0], shape_of(&folder(&root, &path).unwrap(), &path).unwrap());
        eprintln!("folder {}", folder(&root, &path).unwrap().display());
        // A canceled one leaves nothing.
        let far = [range[1] + 5., range[1] + 7.];
        let before = fs::read_dir(root.join("outlines")).unwrap().count();
        assert_eq!(make(&root, model, &path, &[far], false, &AtomicBool::new(true), |_| {}), Err(CANCELED.into()));
        assert_eq!(fs::read_dir(root.join("outlines")).unwrap().count(), before);
    }
}
