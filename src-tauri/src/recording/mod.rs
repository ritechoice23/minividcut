//! Local recording.
use recording_picture::{compositor, scene};

mod platform;
use platform::{audio,camera,monitor,screen};
mod clock;
pub(crate) mod commands;
pub(crate) mod devices;
mod echo;
mod engine;
mod feed;
mod focus;
mod fixtures;
mod check;
mod mixer;
mod phone;
mod preview;
mod studio;
mod take;
mod usage;
mod voice;
mod writer;
pub(crate) mod studio_media;
