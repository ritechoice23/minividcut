//! Unix recorder support. Device entry points fail explicitly until a capture provider is available.
pub(in crate::recording) mod disk;
pub(in crate::recording) mod machine;
pub(in crate::recording) mod pipes;
use crate::recording::{
    feed::{AudioFeed, Failure, Reason, VideoFeed},
    platform::{Found, Shortcut, SpeakerFound},
};
use std::sync::Arc;
pub(in crate::recording) fn ready() {}
fn unavailable(kind: &str) -> Failure {
    Failure {
        reason: Reason::Denied,
        message: format!("{kind} is unavailable on this system."),
    }
}
pub(in crate::recording) mod clock {
    pub(in crate::recording) fn now() -> i64 {
        static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
        10_000_000 + (START.get_or_init(std::time::Instant::now).elapsed().as_nanos() / 100) as i64
    }
}
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(in crate::recording) use macos::{audio,camera,devices,screen,monitor};
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub(in crate::recording) use linux::{audio,camera,devices,screen,monitor};
pub(in crate::recording) mod shortcuts {
    use super::*;
    pub(in crate::recording) struct Shortcuts;
    impl Shortcuts {
        pub fn register() -> Self {
            Self
        }
        pub fn can_stop(&self) -> bool {
            false
        }
        pub fn pressed(&mut self) -> Vec<Shortcut> {
            Vec::new()
        }
    }
}
pub(in crate::recording) use super::ffmpeg as decode;
