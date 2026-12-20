//! Runs a model on one small picture: ONNX Runtime, loaded from the downloaded library, on
//! the graphics card when there is one that works and on the processor when there is not.
use super::catalog::{Kind, Model, Size};
use ort::{
    environment::Environment,
    ep,
    session::{builder::GraphOptimizationLevel, Session},
    value::Tensor,
};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicU8, Ordering::Relaxed},
        OnceLock,
    },
    time::Instant,
};

static ENVIRONMENT: OnceLock<Result<Environment, String>> = OnceLock::new();
/// 0 not known yet, 1 works, 2 does not. Set when a session on the card fails once, so
/// later requests go straight to the processor.
static ACCELERATED: AtomicU8 = AtomicU8::new(0);

/// What the graphics path is called on this computer.
pub(crate) const fn accelerator_name() -> &'static str {
    if cfg!(windows) {
        "DirectML"
    } else if cfg!(target_os = "macos") {
        "CoreML"
    } else {
        ""
    }
}

/// Setting `MINIVIDCUT_CUTOUT_CPU` keeps the models on the processor, for finding out
/// whether a problem is the graphics driver's.
pub(crate) fn can_accelerate() -> bool {
    !accelerator_name().is_empty() && ACCELERATED.load(Relaxed) != 2 && std::env::var_os("MINIVIDCUT_CUTOUT_CPU").is_none()
}

pub(crate) fn accelerated() -> Option<bool> {
    match ACCELERATED.load(Relaxed) {
        1 => Some(true),
        2 => Some(false),
        _ => None,
    }
}

/// Loads the runtime library once. Loading can only be done one way for the whole run, so a
/// failure is remembered too.
pub(crate) fn environment(library: &Path) -> Result<&'static Environment, String> {
    ENVIRONMENT
        .get_or_init(|| {
            let builder = ort::init_from(library).map_err(|error| format!("The background engine could not start: {error}"))?;
            builder.with_telemetry(false).build().map_err(|error| format!("The background engine could not start: {error}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// One model open at one size, on one device.
pub(crate) struct Matter {
    session: Session,
    kind: Kind,
    pub size: (usize, usize),
    ratio: f32,
    pub on_card: bool,
    /// What Robust Video Matting remembers from the last picture.
    memory: Vec<(Vec<i64>, Vec<f32>)>,
    input: Vec<f32>,
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("The background model failed: {error}")
}

impl Matter {
    pub fn open(environment: &Environment, model: &Model, path: &Path, (width, height, share): Size, card: bool, threads: usize) -> Result<Self, String> {
        let card = card && model.gpu && can_accelerate();
        let mut builder = Session::builder(environment)
            .map_err(failed)?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(failed)?
            .with_intra_threads(threads.max(1))
            .map_err(failed)?
            .with_inter_threads(1)
            .map_err(failed)?
            // Waiting threads would spin and use a core for nothing between pictures.
            .with_intra_op_spinning(false)
            .map_err(failed)?;
        if card {
            builder = builder
                .with_parallel_execution(false)
                .map_err(failed)?
                .with_memory_pattern(false)
                .map_err(failed)?
                .with_dimension_override("batch_size", 1)
                .map_err(failed)?
                .with_dimension_override("height", height as i64)
                .map_err(failed)?
                .with_dimension_override("width", width as i64)
                .map_err(failed)?;
            #[cfg(windows)]
            {
                builder = builder.with_execution_providers([ep::DirectML::default().build().error_on_failure()]).map_err(failed)?;
            }
            #[cfg(target_os = "macos")]
            {
                builder = builder.with_execution_providers([ep::CoreML::default().with_static_input_shapes(true).build().error_on_failure()]).map_err(failed)?;
            }
        }
        let session = builder.commit_from_file(path).map_err(failed)?;
        let mut matter = Self {
            session,
            kind: model.kind,
            size: (width, height),
            ratio: share as f32 / 100.0,
            on_card: card,
            memory: Vec::new(),
            input: Vec::new(),
        };
        matter.reset();
        // A first run, so a card that cannot really run this model is found out now.
        let mut out = Vec::new();
        matter.infer(&vec![0.5; width * height * 3], &mut out)?;
        matter.reset();
        if card {
            ACCELERATED.store(1, Relaxed);
        }
        Ok(matter)
    }

    /// Forgets the last picture, for a new scene or after a gap.
    pub fn reset(&mut self) {
        self.memory = if self.kind == Kind::Rvm { (0..4).map(|_| (vec![1, 1, 1, 1], vec![0.0])).collect() } else { Vec::new() };
    }

    /// Takes planar red, green and blue between 0 and 1; gives back one value per pixel.
    pub fn infer(&mut self, rgb: &[f32], out: &mut Vec<f32>) -> Result<(), String> {
        let (width, height) = self.size;
        let shape = [1i64, 3, height as i64, width as i64];
        let tensor = match self.kind {
            Kind::Modnet => {
                self.input.clear();
                self.input.extend(rgb.iter().map(|value| (value - 0.5) * 2.0));
                Tensor::from_array((shape, self.input.clone())).map_err(failed)?
            }
            _ => Tensor::from_array((shape, rgb.to_vec())).map_err(failed)?,
        };
        let name = match self.kind {
            Kind::Selfie => "alphas",
            Kind::Modnet => "output",
            Kind::Rvm => "pha",
        };
        match self.kind {
            Kind::Selfie | Kind::Modnet => {
                let key = if self.kind == Kind::Selfie { "pixel_values" } else { "input" };
                let outputs = self.session.run(ort::inputs![key => tensor]).map_err(failed)?;
                let (_, values) = outputs[name].try_extract_tensor::<f32>().map_err(failed)?;
                out.clear();
                out.extend_from_slice(values);
            }
            Kind::Rvm => {
                let ratio = Tensor::from_array(([1i64], vec![self.ratio])).map_err(failed)?;
                let mut states = Vec::with_capacity(4);
                for (shape, values) in &self.memory {
                    states.push(Tensor::from_array((shape.clone(), values.clone())).map_err(failed)?);
                }
                let mut states = states.into_iter();
                let (r1, r2, r3, r4) = (states.next().ok_or("state")?, states.next().ok_or("state")?, states.next().ok_or("state")?, states.next().ok_or("state")?);
                let outputs = self
                    .session
                    .run(ort::inputs!["src" => tensor, "r1i" => r1, "r2i" => r2, "r3i" => r3, "r4i" => r4, "downsample_ratio" => ratio])
                    .map_err(failed)?;
                let (_, values) = outputs[name].try_extract_tensor::<f32>().map_err(failed)?;
                out.clear();
                out.extend_from_slice(values);
                for (at, key) in ["r1o", "r2o", "r3o", "r4o"].into_iter().enumerate() {
                    let (shape, values) = outputs[key].try_extract_tensor::<f32>().map_err(failed)?;
                    let slot = &mut self.memory[at];
                    slot.0.clear();
                    slot.0.extend(shape.iter().copied());
                    slot.1.clear();
                    slot.1.extend_from_slice(values);
                }
            }
        }
        if out.len() != width * height {
            return Err(failed("an answer of the wrong size"));
        }
        Ok(())
    }
}

/// How long one picture takes, in milliseconds, with the model warmed up.
pub(crate) fn time_it(environment: &Environment, model: &Model, path: &Path, size: Size, card: bool, threads: usize) -> Result<f32, String> {
    let mut matter = Matter::open(environment, model, path, size, card, threads)?;
    // A gradient with a bright blob: a plausible picture, not a blank one.
    let (width, height) = matter.size;
    let mut rgb = vec![0f32; width * height * 3];
    for y in 0..height {
        for x in 0..width {
            let blob = (((x as f32 - width as f32 / 2.0).powi(2) + (y as f32 - height as f32 / 2.0).powi(2)).sqrt() < height as f32 / 3.0) as u8 as f32;
            for channel in 0..3 {
                rgb[channel * width * height + y * width + x] = 0.2 + 0.4 * blob + 0.2 * x as f32 / width as f32;
            }
        }
    }
    let mut out = Vec::new();
    for _ in 0..3 {
        matter.infer(&rgb, &mut out)?;
    }
    let start = Instant::now();
    const RUNS: u32 = 10;
    for _ in 0..RUNS {
        matter.infer(&rgb, &mut out)?;
    }
    Ok(start.elapsed().as_secs_f32() * 1000.0 / RUNS as f32)
}

/// Marks the card as unusable, after a session on it failed at run time.
pub(crate) fn card_failed() {
    ACCELERATED.store(2, Relaxed);
}
