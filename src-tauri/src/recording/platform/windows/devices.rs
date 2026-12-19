//! Enumeration never opens a camera or microphone. The Windows endpoint path is kept as the
//! key, because it is what every other call here takes, and it stays on this side of the
//! window: it names the computer as well as the device.
use super::audio;
use crate::recording::platform::{Found, SpeakerFound};
use windows::{
    core::Result,
    Devices::Enumeration::{DeviceClass, DeviceInformation},
    Graphics::Capture::GraphicsCaptureSession,
};

fn endpoints(class: DeviceClass) -> Result<Vec<Found>> {
    let list = DeviceInformation::FindAllAsyncDeviceClass(class)?.get()?;
    let mut rows = Vec::new();
    for i in 0..list.Size()? {
        let device = list.GetAt(i)?;
        if device.IsEnabled()? {
            rows.push(Found {
                key: device.Id()?.to_string(),
                label: device.Name()?.to_string(),
            });
        }
    }
    Ok(rows)
}

pub(in crate::recording) fn cameras() -> Result<Vec<Found>> {
    endpoints(DeviceClass::VideoCapture)
}

pub(in crate::recording) fn microphones() -> Result<Vec<Found>> {
    endpoints(DeviceClass::AudioCapture)
}

pub(in crate::recording) fn speakers() -> Result<Vec<SpeakerFound>> {
    Ok(audio::speakers()?
        .into_iter()
        .map(|speaker| SpeakerFound {
            key: speaker.path,
            label: speaker.name,
            wireless: speaker.wireless,
            default: speaker.default,
        })
        .collect())
}

/// Windows Graphics Capture is there from Windows 10 1903, but a machine can still say no.
pub(in crate::recording) fn privacy(camera: bool) -> &'static str {
    if camera {
        "ms-settings:privacy-webcam"
    } else {
        "ms-settings:privacy-microphone"
    }
}
pub(in crate::recording) fn capabilities() -> crate::recording::devices::Capabilities {
    crate::recording::devices::Capabilities {
        camera: true,
        microphone: true,
        screen: screen_supported(),
        system_audio: true,
        monitoring: true,
        phone: true,
        screen_controls: screen_supported(),
        chosen_windows: screen_supported(),
        privacy_settings: true,
        global_keys: true,
    }
}
pub(in crate::recording) fn screen_supported() -> bool {
    GraphicsCaptureSession::IsSupported().unwrap_or(false)
}
