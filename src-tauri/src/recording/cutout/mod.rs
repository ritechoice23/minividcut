//! Removing the background behind a camera, while recording, with a model that runs on this
//! computer. Nothing leaves the PC: the only download is the model and its runtime, once,
//! when someone asks for them.
//!
//! The pieces, from the camera's picture to the finished one:
//! - `stage` keeps a fresh outline of the person for one camera, on its own thread, and
//!   times itself so it can never hold the recording back;
//! - `runtime` runs a model from `catalog` on the graphics card or the processor;
//! - `matte` smooths, cleans and sharpens what the model said;
//! - `backdrop` makes what goes behind, and `blend` lays the person over it.
pub(crate) mod backdrop;
pub(crate) mod catalog;
pub(crate) mod commands;
pub(crate) mod install;
pub(crate) mod offline;
mod preference;
pub(crate) mod runtime;
pub(crate) mod settings;
mod stage;
#[cfg(test)]
mod real_tests;

use backdrop::Library;
use std::{path::PathBuf, sync::Arc};

// The pixel work is in its own crate, so development builds compile it optimized.
pub(crate) use recording_picture::{blend, matte};
pub(crate) use settings::Cutout;
pub(crate) use stage::{Stage, Status};

/// What every camera's background removal shares: where the files are kept.
pub(crate) struct Hub {
    pub root: PathBuf,
    pub library: Arc<Library>,
}

impl Hub {
    pub fn new(root: PathBuf) -> Arc<Self> {
        let library = Arc::new(Library::open(root.join("backdrops")));
        Arc::new(Self { root, library })
    }
}
