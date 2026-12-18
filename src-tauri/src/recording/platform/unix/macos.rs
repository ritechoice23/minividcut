use super::*;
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
    pub(in crate::recording) fn capabilities() -> crate::recording::devices::Capabilities {
        crate::recording::devices::Capabilities {
            camera: false,
            microphone: false,
            screen: screen_supported(),
            system_audio: false,
            monitoring: false,
            phone: true,
            global_keys: false,
        }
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
    pub(in crate::recording) async fn select(_: tauri::AppHandle, _: &tauri::WebviewWindow) -> Result<Option<(Target, String)>, String> {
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
