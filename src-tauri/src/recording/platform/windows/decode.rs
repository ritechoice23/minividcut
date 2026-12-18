//! H.264 from a phone, through the decoder Windows already has.
//!
//! One synchronous transform per receiver. Every COM call stays on the owning MTA thread,
//! which is the thread `str0m` is already being driven from, so nothing here crosses one.
use super::camera::Format;
use crate::recording::{
    compositor::Frame,
    feed::{lock, Failure, VideoFeed},
    platform::backend::failure,
};
use std::mem::ManuallyDrop;
use windows::{
    core::{Error, Result as WinResult},
    Win32::{
        Media::MediaFoundation::*,
        System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
    },
};

/// One synchronous transform per receiver. All COM calls stay on the owning MTA thread.
pub(in crate::recording) struct Decoder {
    transform: IMFTransform,
    output: Option<IMFSample>,
    format: Option<Format>,
}

unsafe fn sample(size: u32) -> WinResult<IMFSample> {
    let sample = MFCreateSample()?;
    sample.AddBuffer(&MFCreateMemoryBuffer(size)?)?;
    Ok(sample)
}

impl Decoder {
    unsafe fn new() -> WinResult<Self> {
        let transform: IMFTransform = CoCreateInstance(&CLSID_MSH264DecoderMFT, None, CLSCTX_INPROC_SERVER)?;
        transform.GetAttributes()?.SetUINT32(&MF_LOW_LATENCY, 1)?;
        let input = MFCreateMediaType()?;
        input.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
        input.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        transform.SetInputType(0, &input, 0)?;
        let mut decoder = Self {
            transform,
            output: None,
            format: None,
        };
        decoder.configure()?;
        decoder.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        decoder.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        Ok(decoder)
    }

    unsafe fn configure(&mut self) -> WinResult<()> {
        for index in 0..32 {
            let kind = self.transform.GetOutputAvailableType(0, index)?;
            if kind.GetGUID(&MF_MT_SUBTYPE)? != MFVideoFormat_NV12 {
                continue;
            }
            self.transform.SetOutputType(0, &kind, 0)?;
            let info = self.transform.GetOutputStreamInfo(0)?;
            if info.cbSize > 64 * 1024 * 1024 {
                return Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE));
            }
            self.output = if info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 == 0 {
                Some(sample(info.cbSize.max(1))?)
            } else {
                None
            };
            self.format = Format::from_type(&kind).ok();
            return Ok(());
        }
        Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE))
    }

    unsafe fn push(&mut self, bytes: &[u8], time: i64, feed: &VideoFeed) -> WinResult<()> {
        // ProcessInput can retain a compressed sample, so only recycle the synchronous output.
        let input = sample(bytes.len().try_into().map_err(|_| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?)?;
        let buffer = input.GetBufferByIndex(0)?;
        let mut dst = std::ptr::null_mut();
        buffer.Lock(&mut dst, None, None)?;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(bytes.len() as u32)?;
        input.SetSampleTime(time)?;
        self.transform.ProcessInput(0, &input, 0)?;
        self.read(feed)
    }

    unsafe fn read(&mut self, feed: &VideoFeed) -> WinResult<()> {
        loop {
            if let Some(sample) = &self.output {
                sample.GetBufferByIndex(0)?.SetCurrentLength(0)?;
            }
            let mut slot = [MFT_OUTPUT_DATA_BUFFER {
                pSample: ManuallyDrop::new(self.output.clone()),
                ..Default::default()
            }];
            let result = self.transform.ProcessOutput(0, &mut slot, &mut 0);
            // Windows bindings leave both COM references to the caller on every exit path.
            let picture = ManuallyDrop::take(&mut slot[0].pSample);
            ManuallyDrop::drop(&mut slot[0].pEvents);
            match result {
                Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(()),
                Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                    self.configure()?;
                    continue;
                }
                other => other?,
            }
            let picture = picture.ok_or_else(|| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?;
            let format = self.format.ok_or_else(|| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?;
            let (width, height) = format.dimensions();
            if width == 0 || height == 0 || width.max(height) > 4096 {
                return Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE));
            }
            let time = picture.GetSampleTime()?;
            let mut data = feed.buffer();
            if format.copy(&picture.ConvertToContiguousBuffer()?, &mut data)? {
                if feed.frame(None).is_none_or(|old| (old.width, old.height) != (width, height)) {
                    *lock(&feed.mode) = format!("{width} × {height}");
                }
                feed.push(Frame {
                    width,
                    height,
                    data,
                    time,
                    bt709: height >= 720,
                    full_range: false,
                });
            }
        }
    }
}

impl Decoder {
    /// Opens the decoder. The caller is on the thread that will feed it and no other.
    pub(in crate::recording) fn open(_: &std::sync::Arc<VideoFeed>) -> Result<Self, Failure> {
        // SAFETY: every COM object made here lives and dies on this thread.
        unsafe { Self::new() }.map_err(|error| failure(&error, "phone camera"))
    }

    /// Hands one Annex B access unit to the decoder and pushes whatever comes out into the
    /// feed. `time` is on the recorder's own timeline, not the phone's.
    pub(in crate::recording) fn give(&mut self, bytes: &[u8], time: i64, feed: &VideoFeed) -> Result<(), Failure> {
        // SAFETY: as above; `bytes` outlives the copy into the input sample.
        unsafe { self.push(bytes, time, feed) }.map_err(|error| failure(&error, "phone camera"))
    }
}

pub(in crate::recording) fn firewall_ready() -> Option<bool> {
    use windows::Win32::NetworkManagement::WindowsFirewall::*;
    super::ready();
    fn check() -> WinResult<bool> {
        // SAFETY: read-only policy access from a blocking MTA thread.
        unsafe {
            let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
            let rule = policy.Rules()?.Item(&"MiniVidCut Phone Camera".into())?;
            let path = rule.ApplicationName()?.to_string();
            Ok(rule.Enabled()?.as_bool()
                && rule.Profiles()? == NET_FW_PROFILE2_PRIVATE.0
                && rule.Action()? == NET_FW_ACTION_ALLOW
                && rule.Direction()? == NET_FW_RULE_DIR_IN
                && rule.Protocol()? == NET_FW_IP_PROTOCOL_UDP.0
                && std::env::current_exe().is_ok_and(|exe| exe.to_string_lossy().eq_ignore_ascii_case(&path)))
        }
    }
    Some(check().unwrap_or(false))
}

pub(in crate::recording) struct Session;
impl Session {
    pub fn start() -> WinResult<Self> {
        super::ready();
        // SAFETY: the session outlives the decoder on this thread.
        unsafe {
            MFStartup(MF_VERSION, MFSTARTUP_LITE)?;
        }
        Ok(Self)
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
        }
    }
}

#[cfg(test)]
#[path = "decode_tests.rs"]
mod tests;
