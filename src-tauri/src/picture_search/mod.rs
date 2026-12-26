//! Finding a shot by describing it. A model that runs on this computer turns stills of the footage,
//! and the words someone types, into lists of numbers that lie close together when they mean the
//! same. Nothing leaves the computer: the only download is the model and the engine that runs it,
//! once, when someone asks for them.
//!
//! - `catalog` names the models, and `install` gets them here and takes them off again;
//! - `stills` reads small pictures out of a file and notices where a new shot begins;
//! - `model` turns a still or a line of words into numbers;
//! - `index` keeps the numbers of a file, so it is only looked through once;
//! - `find` compares them, and joins neighbouring stills into one stretch of the file.
mod catalog;
pub(crate) mod commands;
mod find;
mod index;
mod install;
mod model;
mod stills;

pub(crate) use install::any as any_model;

/// Numbers that stand for one picture or line of words.
const WIDTH: usize = 768;
const CANCELED: &str = "Canceled.";
