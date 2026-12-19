//! One thread per webcam or capture card, reading through Media Foundation.
use crate::recording::{
    clock::{now, SECOND},
    compositor::{frame_bytes, Frame},
    feed::{lock, Control, VideoFeed},
};
use std::{sync::Arc, time::Duration};
use windows::{
    core::{Error, Interface, Result, HSTRING},
    Win32::Media::{DirectShow::*, MediaFoundation::*},
};

const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
const AUTO: i32 = 1;
const MANUAL: i32 = 2;

/// Opens the camera at `path`. Pictures no taller than `target` are preferred.
pub(in crate::recording) fn open(path: String, target: u32, fps: u32) -> Arc<VideoFeed> {
    super::ready();
    let feed = VideoFeed::new(true);
    let shared = feed.clone();
    let worker = std::thread::Builder::new().name("recording-camera".into()).spawn(move || {
        // SAFETY: every Media Foundation object lives and dies on this thread.
        let result = unsafe {
            let result = MFStartup(MF_VERSION, MFSTARTUP_LITE).and_then(|()| run(&path, target, fps, &shared));
            let _ = MFShutdown();
            result
        };
        shared.line.close(super::closing(result, "camera"));
    });
    if let Err(error) = worker {
        feed.line.close(super::closing(Err(error.into()), "camera"));
    }
    feed
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Mode {
    index: u32,
    width: u32,
    height: u32,
    rate: f64,
    compressed: bool,
}

/// Prefers full frame rate, then the size closest to `target`, then cheap decoding.
fn best(modes: &[Mode], target: u32, fps: u32) -> Option<Mode> {
    let cost = |mode: &Mode| {
        let slow = (29.0 - mode.rate).max(0.0) * 100.0
            + (f64::from(fps) - 1.0 - mode.rate).max(0.0) * 3.0;
        let size = f64::from(mode.height) / f64::from(target);
        let size = if size >= 1.0 { (size - 1.0) * 200.0 } else { (1.0 / size - 1.0) * 300.0 };
        let shape = (f64::from(mode.width) / f64::from(mode.height) - 16.0 / 9.0).abs() * 60.0;
        let fast = (mode.rate - f64::from(fps) - 1.0).max(0.0) * 2.0;
        slow + size + shape + fast + if mode.compressed { 1.0 } else { 0.0 }
    };
    modes.iter().copied().min_by(|a, b| cost(a).total_cmp(&cost(b)))
}

fn pair(value: u64) -> (u32, u32) {
    ((value >> 32) as u32, value as u32)
}

unsafe fn modes(reader: &IMFSourceReader) -> Vec<Mode> {
    let mut found = Vec::new();
    for index in 0.. {
        let Ok(kind) = reader.GetNativeMediaType(VIDEO, index) else { break };
        let (Ok(size), Ok(rate), Ok(format)) =
            (kind.GetUINT64(&MF_MT_FRAME_SIZE), kind.GetUINT64(&MF_MT_FRAME_RATE), kind.GetGUID(&MF_MT_SUBTYPE))
        else {
            continue;
        };
        let ((width, height), (top, bottom)) = (pair(size), pair(rate));
        // Infrared sensors report formats the reader cannot turn into a picture.
        let usable = [MFVideoFormat_NV12, MFVideoFormat_YUY2, MFVideoFormat_UYVY, MFVideoFormat_I420];
        let compressed = [MFVideoFormat_MJPG, MFVideoFormat_H264].contains(&format);
        if width >= 160 && height >= 120 && bottom > 0 && (compressed || usable.contains(&format)) {
            found.push(Mode { index, width, height, rate: f64::from(top) / f64::from(bottom), compressed });
        }
    }
    found
}

unsafe fn run(path: &str, target: u32, fps: u32, feed: &VideoFeed) -> Result<()> {
    let mut attributes = None;
    MFCreateAttributes(&mut attributes, 2)?;
    let attributes = attributes.ok_or_else(Error::empty)?;
    attributes.SetGUID(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID)?;
    attributes.SetString(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK, &HSTRING::from(path))?;
    let source = MFCreateDeviceSource(&attributes)?;
    let controls = Controls::new(&source);
    let result = capture(&source, &controls, target, fps, feed);
    controls.restore();
    let _ = source.Shutdown();
    result
}

unsafe fn capture(source: &IMFMediaSource, controls: &Controls, target: u32, fps: u32, feed: &VideoFeed) -> Result<()> {
    let mut options = None;
    MFCreateAttributes(&mut options, 2)?;
    let options = options.ok_or_else(Error::empty)?;
    options.SetUINT32(&MF_SOURCE_READER_ENABLE_ADVANCED_VIDEO_PROCESSING, 1)?;
    options.SetUINT32(&MF_LOW_LATENCY, 1)?;
    let reader = MFCreateSourceReaderFromMediaSource(source, &options)?;
    let mode = best(&modes(&reader), target, fps).ok_or(Error::from_hresult(MF_E_INVALIDMEDIATYPE))?;
    reader.SetCurrentMediaType(VIDEO, None, &reader.GetNativeMediaType(VIDEO, mode.index)?)?;
    let nv12 = MFCreateMediaType()?;
    nv12.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
    nv12.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
    nv12.SetUINT64(&MF_MT_FRAME_SIZE, u64::from(mode.width) << 32 | u64::from(mode.height))?;
    reader.SetCurrentMediaType(VIDEO, None, &nv12)?;
    *lock(&feed.controls) = controls.list();

    let mut format = Format::read(&reader)?;
    *lock(&feed.mode) = format!("{} × {} · {:.0} fps", format.width, format.height, mode.rate);
    while !feed.line.stopping() {
        let requests = std::mem::take(&mut *lock(&feed.requests));
        if !requests.is_empty() {
            requests.iter().for_each(|(id, value)| controls.set(id, *value));
            *lock(&feed.controls) = controls.list();
        }
        let (mut flags, mut sample) = (0, None);
        reader.ReadSample(VIDEO, 0, None, Some(&mut flags), None, Some(&mut sample))?;
        if flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0 as u32 != 0 {
            format = Format::read(&reader)?;
        }
        if flags & (MF_SOURCE_READERF_ERROR.0 | MF_SOURCE_READERF_ENDOFSTREAM.0) as u32 != 0 {
            return Err(Error::from_hresult(MF_E_VIDEO_RECORDING_DEVICE_INVALIDATED));
        }
        let Some(sample) = sample else {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        };
        // Device timestamps are exact. Without one, arrival is the best estimate.
        let arrival = now();
        let time = sample
            .GetUINT64(&MFSampleExtension_DeviceTimestamp)
            .ok()
            .map(|time| time as i64)
            .filter(|time| (arrival - SECOND / 2..=arrival).contains(time))
            .unwrap_or(arrival);
        let mut data = feed.buffer();
        if format.copy(&sample.ConvertToContiguousBuffer()?, &mut data)? {
            let Format { width, height, bt709, full_range, .. } = format;
            feed.push(Frame { width, height, data, time, bt709, full_range });
        }
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub(in crate::recording) struct Format {
    width: usize,
    height: usize,
    stride: usize,
    bt709: bool,
    full_range: bool,
}

impl Format {
    pub(in crate::recording) fn dimensions(self) -> (usize, usize) { (self.width, self.height) }

    unsafe fn read(reader: &IMFSourceReader) -> Result<Self> {
        Self::from_type(&reader.GetCurrentMediaType(VIDEO)?)
    }

    pub(in crate::recording) unsafe fn from_type(kind: &IMFMediaType) -> Result<Self> {
        let (width, height) = pair(kind.GetUINT64(&MF_MT_FRAME_SIZE)?);
        // H.264 codes 1080 lines as 1088, and the frame size above says 1088. The picture is
        // the aperture the decoder declares beside it; the rows past it are padding, and a
        // compositor that stretches them shows a squashed frame with a strip of nothing.
        let mut blob = [0u8; size_of::<MFVideoArea>()];
        let area = kind.GetBlob(&MF_MT_MINIMUM_DISPLAY_APERTURE, &mut blob, None).map(|()| blob.as_ptr().cast::<MFVideoArea>().read_unaligned());
        let area = area.unwrap_or_default();
        let aperture = (area.OffsetX.value, area.OffsetY.value) == (0, 0)
            && (1..=width as i32).contains(&area.Area.cx)
            && (1..=height as i32).contains(&area.Area.cy);
        let (shown, lines) = if aperture { (area.Area.cx as usize, area.Area.cy as usize) } else { (width as usize, height as usize) };
        let stride = kind.GetUINT32(&MF_MT_DEFAULT_STRIDE).map_or(0, |stride| stride as i32);
        let matrix = kind.GetUINT32(&MF_MT_YUV_MATRIX).unwrap_or(0) as i32;
        let range = kind.GetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE).unwrap_or(0) as i32;
        Ok(Self {
            width: shown & !1,
            height: lines & !1,
            // Rows are as long as the coded width, whatever part of them is shown.
            stride: (stride.max(0) as usize).max(width as usize),
            // Webcams that say nothing follow the JPEG and USB video default, BT.601.
            bt709: matrix == MFVideoTransferMatrix_BT709.0,
            full_range: range == MFNominalRange_0_255.0,
        })
    }

    /// Copies a picture row by row, dropping any padding the decoder added.
    pub(in crate::recording) unsafe fn copy(&self, buffer: &IMFMediaBuffer, out: &mut Vec<u8>) -> Result<bool> {
        let (mut data, mut length) = (std::ptr::null_mut(), 0);
        buffer.Lock(&mut data, None, Some(&mut length))?;
        let bytes = std::slice::from_raw_parts(data, length as usize);
        let Self { width, height, stride, .. } = *self;
        // Decoders may pad the height to a multiple of 16, which moves the chroma plane.
        let rows = (bytes.len() * 2 / 3 / stride).max(height);
        let complete = bytes.len() >= stride * (rows + height / 2);
        if complete {
            out.clear();
            out.reserve_exact(frame_bytes(width, height));
            for start in (0..height).chain(rows..rows + height / 2) {
                out.extend_from_slice(&bytes[start * stride..][..width]);
            }
        }
        buffer.Unlock()?;
        Ok(complete)
    }
}

type Setting = (&'static str, bool, i32);
const SETTINGS: [Setting; 3] = [
    ("exposure", true, CameraControl_Exposure.0),
    ("whiteBalance", false, VideoProcAmp_WhiteBalance.0),
    ("focus", true, CameraControl_Focus.0),
];

/// KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY. At 1 a camera in a dim room may expose each
/// frame longer and drop its frame rate to do it, which shows as lag and smeared movement. At 0
/// it keeps its rate and raises gain instead. Not offered as a control: it is simply held at 0.
const EXPOSURE_PRIORITY: Setting = ("exposurePriority", true, 19);

/// The camera's own adjustments. Whatever it was set to before comes back on release.
struct Controls {
    lens: Option<IAMCameraControl>,
    picture: Option<IAMVideoProcAmp>,
    original: Vec<(Setting, i32, i32)>,
    priority: Option<(i32, i32)>,
}

impl Controls {
    fn new(source: &IMFMediaSource) -> Self {
        let mut controls = Self { lens: source.cast().ok(), picture: source.cast().ok(), original: Vec::new(), priority: None };
        controls.original = SETTINGS
            .into_iter()
            .filter_map(|setting| controls.get(setting).map(|(value, flags)| (setting, value, flags)))
            .collect();
        // Many drivers do not have it, and then nothing is changed or restored.
        controls.priority = controls.get(EXPOSURE_PRIORITY);
        if controls.priority.is_some_and(|(value, _)| value != 0) {
            controls.put(EXPOSURE_PRIORITY, 0, MANUAL);
        }
        controls
    }

    fn get(&self, (_, lens, property): Setting) -> Option<(i32, i32)> {
        let (mut value, mut flags) = (0, 0);
        // SAFETY: both interfaces only write to the two local integers.
        unsafe {
            if lens {
                self.lens.as_ref()?.Get(property, &mut value, &mut flags).ok()?;
            } else {
                self.picture.as_ref()?.Get(property, &mut value, &mut flags).ok()?;
            }
        }
        Some((value, flags))
    }

    fn range(&self, (_, lens, property): Setting) -> Option<[i32; 5]> {
        let [mut min, mut max, mut step, mut default, mut flags] = [0; 5];
        // SAFETY: as above.
        unsafe {
            if lens {
                self.lens.as_ref()?.GetRange(property, &mut min, &mut max, &mut step, &mut default, &mut flags).ok()?;
            } else {
                self.picture.as_ref()?.GetRange(property, &mut min, &mut max, &mut step, &mut default, &mut flags).ok()?;
            }
        }
        (max > min).then_some([min, max, step.max(1), default, flags])
    }

    fn put(&self, (_, lens, property): Setting, value: i32, flags: i32) {
        // SAFETY: plain calls on interfaces owned by this thread.
        let _ = unsafe {
            match (lens, &self.lens, &self.picture) {
                (true, Some(lens), _) => lens.Set(property, value, flags),
                (false, _, Some(picture)) => picture.Set(property, value, flags),
                _ => Ok(()),
            }
        };
    }

    fn list(&self) -> Vec<Control> {
        SETTINGS
            .into_iter()
            .filter_map(|setting| {
                let [min, max, step, _, caps] = self.range(setting)?;
                let (value, flags) = self.get(setting)?;
                Some(Control {
                    id: setting.0,
                    min,
                    max,
                    step,
                    value: value.clamp(min, max),
                    auto: flags & AUTO != 0,
                    can_auto: caps & AUTO != 0,
                    can_manual: caps & MANUAL != 0,
                })
            })
            .collect()
    }

    fn set(&self, id: &str, value: Option<i32>) {
        let Some(setting) = SETTINGS.into_iter().find(|setting| setting.0 == id) else { return };
        let Some([min, max, step, default, _]) = self.range(setting) else { return };
        match value {
            Some(value) => self.put(setting, min + (value.clamp(min, max) - min) / step * step, MANUAL),
            None => self.put(setting, default, AUTO),
        }
    }

    fn restore(&self) {
        for &(setting, value, flags) in &self.original {
            if self.get(setting) != Some((value, flags)) {
                self.put(setting, value, flags);
            }
        }
        if let Some((value, flags)) = self.priority.filter(|&(value, _)| value != 0) {
            self.put(EXPOSURE_PRIORITY, value, flags);
        }
    }
}

#[test]
fn camera_modes_favour_smooth_pictures_near_the_wanted_size() {
    let mode = |index, width, height, rate, compressed| Mode { index, width, height, rate, compressed };
    let modes = [
        mode(0, 640, 480, 30.0, false),
        mode(1, 1920, 1080, 5.0, false),
        mode(2, 1920, 1080, 30.0, true),
        mode(3, 1280, 720, 30.0, true),
        mode(4, 1280, 720, 10.0, false),
        mode(5, 3840, 2160, 30.0, true),
    ];
    assert_eq!(best(&modes, 1080, 30).unwrap().index, 2);
    assert_eq!(best(&modes, 720, 30).unwrap().index, 3);
    assert_eq!(best(&modes[..2], 1080, 30).unwrap().index, 0);
    assert!(best(&[], 1080, 30).is_none());
    let smooth = [mode(0, 1920, 1080, 30.0, false), mode(1, 1920, 1080, 60.0, true)];
    assert_eq!(best(&smooth, 1080, 60).unwrap().index, 1);
    assert_eq!(best(&modes, 2160, 30).unwrap().index, 5);
}

/// Uses the cameras attached to this computer. Nothing is saved.
#[test]
#[ignore = "opens every physical camera at once"]
fn cameras_run_together_and_release() {
    let inventory = crate::recording::devices::scan().unwrap();
    let cameras: Vec<_> = inventory.inputs.iter().filter(|input| input.kind == "camera").collect();
    let round = |label: &str| {
        let feeds: Vec<_> = cameras.iter().map(|camera| open(camera.path.clone(), 1080, 30)).collect();
        std::thread::sleep(Duration::from_secs(4));
        let start: Vec<_> = feeds.iter().map(|feed| feed.frame(None).map(|frame| frame.time)).collect();
        let mut seen = vec![std::collections::BTreeSet::new(); feeds.len()];
        let mut delay = vec![0i64; feeds.len()];
        for _ in 0..1000 {
            for (index, feed) in feeds.iter().enumerate() {
                if let Some(frame) = feed.frame(None) {
                    if seen[index].insert(frame.time) {
                        delay[index] = delay[index].max(now() - frame.time);
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        for (index, feed) in feeds.iter().enumerate() {
            let times: Vec<_> = seen[index].iter().copied().collect();
            let span = times.last().zip(times.first()).map_or(0.0, |(b, a)| (b - a) as f64 / SECOND as f64);
            let luma = feed.frame(None).map(|f| {
                f.data[..f.width * f.height].iter().map(|&y| u64::from(y)).sum::<u64>() / (f.width * f.height) as u64
            });
            eprintln!(
                "{label} camera {index}: {} · opened {} · {:.1} fps measured · worst delay {} ms · mean luma {luma:?} · {:?} · {:?}",
                lock(&feed.mode), start[index].is_some(), (times.len().max(1) - 1) as f64 / span.max(0.001),
                delay[index] / 10_000, lock(&feed.controls).iter().map(|c| (c.id, c.min, c.max, c.value, c.auto)).collect::<Vec<_>>(), feed.line.failure()
            );
        }
        feeds.iter().for_each(|feed| feed.line.stop());
        let start = std::time::Instant::now();
        assert!(feeds.iter().all(|feed| feed.line.wait(Duration::from_secs(5))), "a camera was not released");
        eprintln!("released in {:?}", start.elapsed());
    };
    round("first");
    round("reopened");
}
