//! Local recording. Windows only until the other platforms are qualified.
use recording_picture::{compositor, scene};

mod audio;
mod camera;
mod clock;
pub(crate) mod commands;
pub(crate) mod devices;
mod echo;
mod engine;
mod feed;
#[cfg(test)]
mod fixtures;
mod mixer;
mod monitor;
mod phone;
mod preview;
mod screen;
mod studio;
mod take;
mod usage;
#[cfg(test)]
mod transport;
mod voice;
mod writer;
pub(crate) mod studio_media;
