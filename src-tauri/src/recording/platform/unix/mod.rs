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
        10_000_000
            + (START
                .get_or_init(std::time::Instant::now)
                .elapsed()
                .as_nanos()
                / 100) as i64
    }
}
pub(in crate::recording) mod devices {
    use super::*;
    pub(in crate::recording) fn cameras() -> Result<Vec<Found>, String> {
        Ok(vec![])
    }
    pub(in crate::recording) fn microphones() -> Result<Vec<Found>, String> {
        Ok(vec![])
    }
    pub(in crate::recording) fn speakers() -> Result<Vec<SpeakerFound>, String> {
        Ok(vec![])
    }
    pub(in crate::recording) fn screen_supported() -> bool {
        false
    }
}
pub(in crate::recording) mod camera {
    use super::*;
    pub(in crate::recording) fn open(_: String, _: u32, _: u32) -> Arc<VideoFeed> {
        let feed = VideoFeed::new(true);
        feed.line.close(Err(unavailable("Camera capture")));
        feed
    }
}
pub(in crate::recording) mod audio {
    use super::*;
    pub(in crate::recording) fn default_speaker() -> Option<String> {
        None
    }
    pub(in crate::recording) fn listen(_: Option<String>, _: bool) -> Arc<AudioFeed> {
        let feed = Arc::new(AudioFeed::default());
        feed.line.close(Err(unavailable("Audio capture")));
        feed
    }
}
pub(in crate::recording) mod screen {
    use super::*;
    #[derive(Clone, PartialEq, Debug)]
    pub(in crate::recording) enum Target {}
    pub(in crate::recording) async fn select(
        _: tauri::AppHandle,
        _: &tauri::WebviewWindow,
    ) -> Result<Option<(Target, String)>, String> {
        Err(unavailable("Screen sharing").message)
    }
    pub(in crate::recording) fn is_display(target: &Target) -> bool {
        match *target {}
    }
    pub(in crate::recording) fn open(target: Target, _: u32, _: bool, _: bool) -> Arc<VideoFeed> {
        match target {}
    }
}
pub(in crate::recording) mod monitor {
    use super::*;
    pub(in crate::recording) struct Channel {
        pub id: String,
        pub feed: Arc<AudioFeed>,
        pub gain: f32,
        pub clean: bool,
    }
    pub(in crate::recording) struct Monitor;
    impl Monitor {
        pub fn start(_: Option<String>) -> Self {
            Self
        }
        pub fn set(&self, _: Vec<Channel>) {}
        pub fn playing(&self) -> String {
            String::new()
        }
        pub fn failure(&self) -> Option<Failure> {
            Some(unavailable("Monitoring"))
        }
    }
}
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
pub(in crate::recording) mod decode {
    use super::*;
    pub(in crate::recording) struct Session;
    impl Session {
        pub fn start() -> Result<Self, Failure> {
            Err(unavailable("Phone camera"))
        }
    }
    pub(in crate::recording) struct Decoder;
    impl Decoder {
        pub fn open() -> Result<Self, Failure> {
            Err(unavailable("Phone camera"))
        }
        pub fn give(&mut self, _: &[u8], _: i64, _: &VideoFeed) -> Result<(), Failure> {
            Err(unavailable("Phone camera"))
        }
    }
    pub(in crate::recording) fn firewall_ready() -> bool {
        false
    }
}
