//! Small JPEG copies of what is being recorded. At most one is on its way at a time,
//! so a slow window loses preview frames and never recorded ones.
use super::{
    clock::{now, SECOND},
    compositor::{compose, frame_bytes, to_rgb_pixels_into, Layer, Painters, Picture},
    compositor::Frame,
    feed::{lock, VideoFeed},
    scene::{Look, Tile},
    usage::{timed, Stage},
};
use jpeg_encoder::{ColorType, Encoder};
use std::sync::{
    atomic::{AtomicBool, AtomicI64, Ordering::Relaxed},
    Arc, Mutex,
};

type Sink = Arc<dyn Fn(Vec<u8>) + Send + Sync>;

/// The two large buffers a preview frame needs, kept rather than made thirty times a
/// second. Only one preview is encoded at a time, so one set is enough.
#[derive(Default)]
struct Scratch {
    nv12: Vec<u8>,
    rgb: Vec<u8>,
}

#[derive(Default)]
pub(crate) struct Preview {
    sink: Mutex<Option<Sink>>,
    scratch: Arc<Mutex<Scratch>>,
    /// When the frame the window has not confirmed yet was sent. Zero when none is.
    pending: Arc<AtomicI64>,
    encoding: Arc<AtomicBool>,
    last: AtomicI64,
}

/// Names the picture of one whole source that the crop tool draws on.
const WHOLE: &str = "whole";

/// `id` is empty for the composed preview. One byte gives its length.
fn message(id: &str, picture: Picture, look: Look, width: usize, height: usize, quality: u8, scratch: &mut Scratch) -> Option<Vec<u8>> {
    scratch.nv12.clear();
    scratch.nv12.resize(frame_bytes(width, height), 0);
    let tile = Tile::new("");
    compose(&mut scratch.nv12, width, height, &[Layer { frame: picture, tile: &tile, look }], &Painters::alone());
    let mut out = vec![id.len() as u8];
    out.extend(id.as_bytes());
    to_rgb_pixels_into(&scratch.nv12, width, height, &mut scratch.rgb);
    Encoder::new(&mut out, quality).encode(&scratch.rgb, width as u16, height as u16, ColorType::Rgb).ok()?;
    Some(out)
}

impl Preview {
    pub fn connect(&self, sink: Option<Sink>) {
        *lock(&self.sink) = sink;
        self.pending.store(0, Relaxed);
    }

    /// The window has shown the last frame and is ready for another.
    pub fn confirm(&self) {
        self.pending.store(0, Relaxed);
    }

    pub fn wants(&self, time: i64, interval: i64) -> bool {
        let pending = self.pending.load(Relaxed);
        let free = pending == 0 || time - pending > SECOND / 2;
        // Allows for the frame loop waking a little early.
        let due = time - self.last.load(Relaxed) >= interval - SECOND / 200;
        free && due && !self.encoding.load(Relaxed) && lock(&self.sink).is_some()
    }

    pub fn send(&self, frame: Arc<Vec<u8>>, width: usize, height: usize) {
        let scale = (1280.0 / width.max(height) as f64).min(1.0);
        let [w, h] = [width, height].map(|side| (side as f64 * scale / 2.0).round().max(1.0) as usize * 2);
        let scratch = self.scratch.clone();
        self.encode(move || {
            let picture = Picture { width, height, data: &frame, bt709: true, full_range: false };
            message("", picture, Look::default(), w, h, 82, &mut lock(&scratch))
        });
    }

    /// One source as it arrives, before any crop.
    pub(super) fn send_whole(&self, frame: Arc<Frame>, look: Look) {
        let scale = (1280.0 / frame.width.max(frame.height) as f64).min(1.0);
        let [w, h] = [frame.width, frame.height].map(|side| (side as f64 * scale / 2.0).round().max(1.0) as usize * 2);
        let scratch = self.scratch.clone();
        self.encode(move || message(WHOLE, frame.view(), look, w, h, 85, &mut lock(&scratch)));
    }

    fn encode(&self, work: impl FnOnce() -> Option<Vec<u8>> + Send + 'static) {
        let Some(sink) = lock(&self.sink).clone() else { return };
        self.last.store(now(), Relaxed);
        self.encoding.store(true, Relaxed);
        let (pending, encoding) = (self.pending.clone(), self.encoding.clone());
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(data) = timed(Stage::Preview, work) {
                pending.store(now(), Relaxed);
                sink(data);
            }
            encoding.store(false, Relaxed);
        });
    }

    /// One small picture of every source for the list on the left.
    pub(super) fn thumbnails(&self, sources: &[(String, Arc<VideoFeed>, Look)]) {
        let Some(sink) = lock(&self.sink).clone() else { return };
        // These are tiny and come round twice a second, so they keep out of the preview's way.
        let mut scratch = Scratch::default();
        for (id, feed, look) in sources {
            if let Some(data) = feed.frame(None).and_then(|frame| message(id, frame.view(), *look, 104, 88, 75, &mut scratch)) {
                sink(data);
            }
        }
    }
}

#[test]
fn one_frame_waits_until_the_window_confirms_it() {
    let preview = Preview::default();
    assert!(!preview.wants(SECOND, 0));
    let sent = Arc::new(Mutex::new(Vec::new()));
    let seen = sent.clone();
    preview.connect(Some(Arc::new(move |data| lock(&seen).push(data))));
    assert!(preview.wants(now(), 0));
    preview.send(Arc::new(vec![128; frame_bytes(64, 64)]), 64, 64);
    while lock(&sent).is_empty() || preview.encoding.load(Relaxed) {
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    assert_eq!(lock(&sent)[0][..3], [0, 0xFF, 0xD8]);
    assert!(!preview.wants(now(), 0));
    assert!(preview.wants(now() + SECOND, 0));
    preview.confirm();
    assert!(preview.wants(now(), 0));
}
