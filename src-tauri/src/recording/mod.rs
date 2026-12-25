//! Local recording.
use recording_picture::{compositor, scene};

mod platform;
use platform::{audio,camera,monitor,screen};
mod clock;
pub(crate) mod commands;
pub(crate) mod devices;
pub(crate) mod ear;
mod echo;
mod engine;
mod feed;
mod focus;
mod fixtures;
pub(crate) mod live;
pub(crate) mod look;
mod check;
pub(crate) mod cutout;
mod mixer;
mod phone;
mod phone_sound;
mod preview;
mod stream;
mod studio;
mod take;
mod usage;
mod voice;
mod writer;
pub(crate) mod studio_media;
