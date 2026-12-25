//! The outline of a person in a finished video, one picture after another and without a hurry.
//! The steps are the ones `stage` takes for a camera. There is no clock to keep up with here, so
//! every picture gets its own outline, and models are shown more of the detail.
//!
//! `Finder` asks the model and `Shaper` cleans up its answer. They work side by side on two
//! threads, which takes about half as long as one after the other.
use super::{
    catalog::{self, Kind, Model},
    install,
    matte::{self as shaping, Region, Small},
    preference,
    runtime::{self, Matter},
    settings::Cutout,
};
use recording_picture::compositor::Frame;
use std::path::{Path, PathBuf};

/// Best result first. How long each takes matters less here than while recording.
const BEST: [&str; 3] = ["steady", "balanced", "fast"];

/// The model outlines are made with: the chosen one if it is here, or else the best one that is.
pub(crate) fn model(root: &Path) -> Option<&'static Model> {
    let chosen = preference::chosen(root);
    let ids = std::iter::once(chosen.as_str()).chain(BEST);
    let found = ids.filter_map(catalog::find).find(|model| install::usable(root, model));
    found
}

/// How large a picture a model is shown, for a picture this wide and high.
fn size(model: &Model, width: usize, height: usize) -> catalog::Size {
    let (w, h, share) = match model.kind {
        Kind::Selfie => return model.sizes[0],
        // Smaller than this it leaves holes in light clothes.
        Kind::Modnet => (672, 384, 100),
        // It looks at a copy of half the size, and finds the edge in the larger one.
        Kind::Rvm => (640, 384, 50),
    };
    if height > width { (h, w, share) } else { (w, h, share) }
}

/// A picture on the grid, and what the model said about it.
pub(crate) struct Found {
    small: Small,
    raw: Vec<f32>,
    size: (usize, usize),
    /// It begins another shot.
    cut: bool,
}

pub(crate) struct Finder {
    root: PathBuf,
    model: &'static Model,
    matter: Matter,
    before: Vec<u8>,
    rgb: Vec<f32>,
}

fn open(root: &Path, model: &'static Model, width: usize, height: usize) -> Result<Matter, String> {
    let environment = runtime::environment(&install::library(root))?;
    let (path, size) = (install::model_path(root, model), size(model, width, height));
    let threads = (std::thread::available_parallelism().map_or(2, |count| count.get()) / 2).clamp(1, 6);
    if model.gpu && runtime::can_accelerate() {
        match Matter::open(environment, model, &path, size, true, threads) {
            Ok(matter) => return Ok(matter),
            Err(_) => runtime::card_failed(),
        }
    }
    Matter::open(environment, model, &path, size, false, threads)
}

impl Finder {
    pub fn new(root: &Path, model: &'static Model, width: usize, height: usize) -> Result<Self, String> {
        Ok(Self { root: root.into(), model, matter: open(root, model, width, height)?, before: Vec::new(), rgb: Vec::new() })
    }

    /// Looks for the person in one picture. The pictures have to follow each other.
    pub fn next(&mut self, frame: &Frame) -> Result<Found, String> {
        let mut small = Small::default();
        shaping::sample_yuv(frame, (frame.width / 2, frame.height / 2), &mut small);
        let changed = self.before.iter().zip(&small.y).map(|(a, b)| u64::from(a.abs_diff(*b))).sum::<u64>();
        let cut = changed > small.y.len() as u64 * 35;
        if cut {
            self.matter.reset();
        }
        self.before.clone_from(&small.y);
        let mut raw = Vec::new();
        for again in [false, true] {
            shaping::sample_rgb(frame, Region::WHOLE, self.matter.size, &mut self.rgb);
            shaping::lift_dark(&mut self.rgb);
            match self.matter.infer(&self.rgb, &mut raw) {
                Ok(()) => break,
                Err(error) if again || !self.matter.on_card => return Err(error),
                // The card stopped half way, so the processor goes on from here.
                Err(_) => {
                    runtime::card_failed();
                    self.matter = open(&self.root, self.model, frame.width, frame.height)?;
                }
            }
        }
        Ok(Found { small, raw, size: self.matter.size, cut })
    }
}

#[derive(Default)]
pub(crate) struct Shaper {
    temporal: shaping::Temporal,
    settle: shaping::Settle,
    guided: shaping::Guided,
    alpha: Vec<f32>,
    scratch: Vec<f32>,
    labels: Vec<u32>,
    stack: Vec<usize>,
    class: Vec<u8>,
    /// How much of the picture the person usually fills.
    stable: f32,
    /// How many outlines in a row were not believed because the person was suddenly gone.
    held: u32,
    out: Vec<u8>,
}

impl Shaper {
    /// The outline in a picture, a byte for each of its pixels.
    pub fn next(&mut self, frame: &Frame, found: &Found) -> &[u8] {
        let (small, w, h) = (&found.small, found.small.w, found.small.h);
        if found.cut {
            // Nothing of the shot before may show through.
            self.temporal.reset();
            self.settle.reset();
            (self.stable, self.held) = (0., 0);
        }
        shaping::place(&found.raw, found.size, Region::WHOLE, (w, h), &mut self.alpha, &mut self.scratch);
        self.temporal.apply(&mut self.alpha, &small.y);
        shaping::keep_main(&mut self.alpha, w, h, &mut self.labels, &mut self.stack);
        let _ = shaping::fill_holes(&mut self.alpha, w, h, &mut self.labels, &mut self.stack);
        shaping::reach_bottom(&mut self.alpha, w, h);
        let area = self.alpha.iter().filter(|&&value| value >= 0.5).count() as f32 / (w * h) as f32;
        // Nobody vanishes between two pictures, so the last outline stays until that is certain.
        if self.stable > 0.02 && area < self.stable * 0.4 && self.held < 20 {
            self.held += 1;
            return &self.out;
        }
        self.stable = if self.held > 0 || self.stable == 0. { area } else { self.stable * 0.9 + area * 0.1 };
        self.held = 0;
        let plain = Cutout::default();
        shaping::shape(&mut self.alpha, plain.edge, plain.softness);
        self.settle.apply(&mut self.alpha, &small.y, w, h);
        shaping::classify(&self.alpha, w, h, &mut self.class);
        self.guided.fit(&self.alpha, &small.y, w, h, (w / 160).clamp(1, 3), 1.5e-3);
        self.settle.coefficients(&mut self.guided.a, &mut self.guided.b);
        shaping::at_full_size(&self.guided, &self.class, (w, h), &frame.data, (frame.width, frame.height), &mut self.out);
        &self.out
    }
}
