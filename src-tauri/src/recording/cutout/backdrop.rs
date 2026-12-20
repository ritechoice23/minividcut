//! What goes behind the person: a colour, a blurred copy of the room, a picture, or a short
//! looping video. Everything is produced as NV12 at the camera's own size, so it lines up
//! with the frame it is laid under and nothing else in the recording has to know about it.
use super::super::compositor::Frame;
use super::settings::Backdrop;
use recording_picture::pixels::{fill, flip, soften};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Arc, Mutex, PoisonError,
    },
};

const IMAGES: [&str; 6] = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];
const VIDEOS: [&str; 5] = ["mp4", "mov", "mkv", "webm", "m4v"];
const MOST_IMAGE: u64 = 64 * 1024 * 1024;
const MOST_VIDEO: u64 = 1024 * 1024 * 1024;

fn lock<T>(value: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Entry {
    id: String,
    name: String,
    video: bool,
    file: String,
}

/// An imported background, as the window sees it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Item {
    pub id: String,
    pub name: String,
    pub video: bool,
    /// A small picture as a data address, so the window needs no access to the folder.
    pub thumbnail: String,
}

/// The backgrounds people have added, kept in the app's own folder: a copy, so moving or
/// deleting the original later does not break a recording setup.
pub(crate) struct Library {
    dir: PathBuf,
    entries: Mutex<Vec<Entry>>,
}

impl Library {
    pub fn open(dir: PathBuf) -> Self {
        let entries = fs::read(dir.join("library.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { dir, entries: Mutex::new(entries) }
    }

    fn save(&self, entries: &[Entry]) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(entries).map_err(|error| error.to_string())?;
        fs::write(self.dir.join("library.json"), text).map_err(|_| "MiniVidCut couldn’t save your backgrounds.".to_string())
    }

    pub fn list(&self) -> Vec<Item> {
        lock(&self.entries)
            .iter()
            .filter(|entry| self.dir.join(&entry.file).is_file())
            .map(|entry| {
                let thumbnail = fs::read(self.dir.join(format!("{}.jpg", entry.id))).ok().map(|bytes| {
                    use base64::{engine::general_purpose::STANDARD, Engine};
                    format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes))
                });
                Item { id: entry.id.clone(), name: entry.name.clone(), video: entry.video, thumbnail: thumbnail.unwrap_or_default() }
            })
            .collect()
    }

    pub fn import(&self, source: &Path) -> Result<Item, String> {
        let extension = source.extension().and_then(|text| text.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
        let video = VIDEOS.contains(&extension.as_str());
        if !video && !IMAGES.contains(&extension.as_str()) {
            return Err("Choose a picture (PNG, JPG, WebP) or a short video (MP4, MOV, WebM).".into());
        }
        let size = fs::metadata(source).map_err(|_| "MiniVidCut couldn’t open that file.")?.len();
        if size > if video { MOST_VIDEO } else { MOST_IMAGE } {
            return Err(if video { "Choose a video under 1 GB." } else { "Choose a picture under 64 MB." }.into());
        }
        fs::create_dir_all(&self.dir).map_err(|error| error.to_string())?;
        let mut random = [0u8; 6];
        getrandom::fill(&mut random).map_err(|error| error.to_string())?;
        let id: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let file = format!("{id}.{extension}");
        let target = self.dir.join(&file);
        fs::copy(source, &target).map_err(|_| "MiniVidCut couldn’t copy that file.")?;
        let thumbnail = self.dir.join(format!("{id}.jpg"));
        let made = crate::video::command("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-y", "-i"])
            .arg(&target)
            .args(["-frames:v", "1", "-vf", "scale=192:-2", "-q:v", "4"])
            .arg(&thumbnail)
            .stdin(Stdio::null())
            .status()
            .is_ok_and(|status| status.success())
            && thumbnail.is_file();
        if !made {
            let _ = fs::remove_file(&target);
            return Err("MiniVidCut couldn’t read that picture or video.".into());
        }
        let name = source.file_stem().and_then(|text| text.to_str()).unwrap_or("Background").chars().take(40).collect::<String>();
        let mut entries = lock(&self.entries);
        entries.push(Entry { id: id.clone(), name, video, file });
        self.save(&entries)?;
        drop(entries);
        self.list().into_iter().find(|item| item.id == id).ok_or_else(|| "MiniVidCut couldn’t add that background.".into())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut entries = lock(&self.entries);
        if let Some(at) = entries.iter().position(|entry| entry.id == id) {
            let entry = entries.remove(at);
            let _ = fs::remove_file(self.dir.join(&entry.file));
            let _ = fs::remove_file(self.dir.join(format!("{}.jpg", entry.id)));
            self.save(&entries)?;
        }
        Ok(())
    }

    fn path(&self, id: &str) -> Option<PathBuf> {
        lock(&self.entries).iter().find(|entry| entry.id == id).map(|entry| self.dir.join(&entry.file)).filter(|path| path.is_file())
    }
}

/// How the frame's own colour is described, so a picture is converted the same way.
fn colour_filter(frame: &Frame) -> String {
    let matrix = if frame.bt709 { "bt709" } else { "bt601" };
    let range = if frame.full_range { "full" } else { "limited" };
    format!("out_color_matrix={matrix}:out_range={range}")
}

/// One picture, scaled to cover the frame and cut to its size, as NV12.
fn picture(path: &Path, frame: &Frame) -> Result<Vec<u8>, String> {
    let (width, height) = (frame.width, frame.height);
    let filter = format!("scale={width}:{height}:force_original_aspect_ratio=increase:{},crop={width}:{height},format=nv12", colour_filter(frame));
    let output = crate::video::command("ffmpeg")
        .args(["-nostdin", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf", &filter, "-f", "rawvideo", "-pix_fmt", "nv12", "pipe:1"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|error| crate::video::launch_error("ffmpeg", error))?;
    if output.stdout.len() != width * height * 3 / 2 {
        return Err("MiniVidCut couldn’t read that background.".into());
    }
    Ok(output.stdout)
}

/// A looping video, decoded in real time into the newest picture. Stopped when dropped.
struct Player {
    latest: Arc<Mutex<Arc<Vec<u8>>>>,
    stop: Arc<AtomicBool>,
    child: Child,
}

impl Player {
    fn start(path: &Path, frame: &Frame) -> Result<Self, String> {
        let (width, height) = (frame.width, frame.height);
        let filter = format!("scale={width}:{height}:force_original_aspect_ratio=increase:{},crop={width}:{height},fps=30,format=nv12", colour_filter(frame));
        let mut child = crate::video::command("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-re", "-stream_loop", "-1", "-threads", "2", "-i"])
            .arg(path)
            .args(["-an", "-vf", &filter, "-f", "rawvideo", "-pix_fmt", "nv12", "pipe:1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| crate::video::launch_error("ffmpeg", error))?;
        let mut pipe = child.stdout.take().ok_or("MiniVidCut couldn’t play that video.")?;
        let latest = Arc::new(Mutex::new(Arc::new(fill(frame, [24, 24, 24]))));
        let stop = Arc::new(AtomicBool::new(false));
        let (shared, stopped, bytes) = (latest.clone(), stop.clone(), width * height * 3 / 2);
        std::thread::Builder::new()
            .name("recording-backdrop".into())
            .spawn(move || {
                let mut buffer = vec![0u8; bytes];
                while !stopped.load(Relaxed) && pipe.read_exact(&mut buffer).is_ok() {
                    *lock(&shared) = Arc::new(buffer.clone());
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(Self { latest, stop, child })
    }

    fn newest(&self) -> Arc<Vec<u8>> {
        lock(&self.latest).clone()
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

enum Ready {
    Flat(Arc<Vec<u8>>),
    Picture { normal: Arc<Vec<u8>>, flipped: Arc<Vec<u8>> },
    Video(Player),
    Blur,
}

/// Makes the picture that goes behind the person, once per size and again only when the
/// choice changes.
pub(crate) struct Painter {
    library: Arc<Library>,
    prepared: Option<(Backdrop, (usize, usize), Ready)>,
    blurred: Option<(i64, Arc<Vec<u8>>)>,
    /// Why the last choice could not be used.
    pub problem: Option<String>,
}

impl Painter {
    pub fn new(library: Arc<Library>) -> Self {
        Self { library, prepared: None, blurred: None, problem: None }
    }

    fn prepare(&self, backdrop: &Backdrop, frame: &Frame) -> Result<Ready, String> {
        let (width, height) = (frame.width, frame.height);
        match backdrop {
            Backdrop::Colour { colour } => Ok(Ready::Flat(Arc::new(fill(frame, *colour)))),
            Backdrop::Blur { .. } => Ok(Ready::Blur),
            Backdrop::Image { id } => {
                let path = self.library.path(id).ok_or("That background is no longer in your library.")?;
                let normal = picture(&path, frame)?;
                let flipped = flip(&normal, width, height);
                Ok(Ready::Picture { normal: Arc::new(normal), flipped: Arc::new(flipped) })
            }
            Backdrop::Video { id } => {
                let path = self.library.path(id).ok_or("That background is no longer in your library.")?;
                Ok(Ready::Video(Player::start(&path, frame)?))
            }
        }
    }

    /// The new background for `frame`, flipped when the picture is shown mirrored.
    pub fn paint(&mut self, backdrop: &Backdrop, frame: &Frame, mirror: bool) -> Arc<Vec<u8>> {
        let size = (frame.width, frame.height);
        let stale = !matches!(&self.prepared, Some((chosen, at, _)) if chosen == backdrop && *at == size);
        if stale {
            self.blurred = None;
            self.prepared = None;
            match self.prepare(backdrop, frame) {
                Ok(ready) => {
                    self.problem = None;
                    self.prepared = Some((backdrop.clone(), size, ready));
                }
                Err(message) => {
                    self.problem = Some(message);
                    // Something plain, so the person is still cut out.
                    self.prepared = Some((backdrop.clone(), size, Ready::Flat(Arc::new(fill(frame, [24, 24, 24])))));
                }
            }
        }
        let Some((_, _, ready)) = &self.prepared else { return Arc::new(fill(frame, [24, 24, 24])) };
        match ready {
            Ready::Flat(data) => data.clone(),
            Ready::Picture { normal, flipped } => if mirror { flipped.clone() } else { normal.clone() },
            Ready::Video(player) => {
                let newest = player.newest();
                if mirror { Arc::new(flip(&newest, size.0, size.1)) } else { newest }
            }
            Ready::Blur => {
                let amount = if let Backdrop::Blur { amount } = backdrop { *amount } else { 0.5 };
                // A blur changes slowly, so it is remade a few times a second, not every frame.
                if let Some((time, data)) = &self.blurred {
                    if (frame.time - time).abs() < super::super::clock::SECOND / 8 {
                        return data.clone();
                    }
                }
                let mut data = Vec::new();
                soften(frame, amount, &mut data);
                let data = Arc::new(data);
                self.blurred = Some((frame.time, data.clone()));
                data
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: usize, height: usize) -> Frame {
        let mut data: Vec<u8> = (0..width * height).map(|i| (i % width * 255 / width) as u8).collect();
        data.extend(std::iter::repeat([100u8, 150u8]).take(width * height / 4).flatten());
        Frame { width, height, data, time: 0, bt709: true, full_range: false }
    }

    #[test]
    fn a_missing_background_is_replaced_by_something_plain() {
        let directory = tempfile::tempdir().unwrap();
        let mut painter = Painter::new(Arc::new(Library::open(directory.path().to_path_buf())));
        let source = frame(16, 8);
        let made = painter.paint(&Backdrop::Image { id: "gone".into() }, &source, false);
        assert_eq!(made.len(), source.data.len());
        assert!(painter.problem.is_some());
        painter.paint(&Backdrop::Colour { colour: [1, 2, 3] }, &source, false);
        assert!(painter.problem.is_none());
    }

    #[test]
    fn the_library_refuses_what_is_not_a_picture_or_video() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path().join("backdrops"));
        let text = directory.path().join("notes.txt");
        fs::write(&text, "hello").unwrap();
        assert!(library.import(&text).is_err());
        assert!(library.import(&directory.path().join("missing.png")).is_err());
        assert!(library.list().is_empty());
        assert!(library.remove("nothing").is_ok());
    }
}
