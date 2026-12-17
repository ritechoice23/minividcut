//! Microphones, the sound this computer plays, and optional monitoring.
use super::{
    clock::{now, RATE, SECOND},
    feed::{lock, AudioFeed, Line},
    mixer::Sample,
};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::Duration,
};
use windows::{
    core::{Error, Result, HSTRING},
    Win32::{
        Media::{Audio::*, Multimedia::WAVE_FORMAT_IEEE_FLOAT},
        System::Com::{CoCreateInstance, CLSCTX_ALL},
    },
};

/// Windows converts every device to 48 kHz stereo, so the mixer sees one format.
const FORMAT: WAVEFORMATEX = WAVEFORMATEX {
    wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16,
    nChannels: 2,
    nSamplesPerSec: RATE,
    nAvgBytesPerSec: RATE * 8,
    nBlockAlign: 8,
    wBitsPerSample: 32,
    cbSize: 0,
};

/// `path` is a microphone from the device list. `None` records what the speakers play.
pub(super) fn listen(path: Option<String>) -> Arc<AudioFeed> {
    let feed = Arc::new(AudioFeed { steady: path.is_some(), ..AudioFeed::default() });
    let shared = feed.clone();
    let what = if path.is_some() { "microphone" } else { "system audio" };
    spawn(what, move || {
        // SAFETY: every COM object lives and dies on this thread.
        let result = unsafe { capture(path.as_deref(), &shared) };
        shared.line.close(result, what);
    });
    feed
}

fn spawn(name: &str, work: impl FnOnce() + Send + 'static) {
    super::feed::apartment();
    let _ = std::thread::Builder::new().name(format!("recording-{name}")).spawn(work);
}

/// `\\?\SWD#MMDEVAPI#{0.0.1.00000000}.{…}#{class}` to the part Core Audio uses.
fn endpoint(path: &str) -> &str {
    let path = path.split_once("MMDEVAPI#").map_or(path, |(_, rest)| rest);
    path.split_once('#').map_or(path, |(id, _)| id)
}

unsafe fn device(path: Option<&str>) -> Result<IMMDevice> {
    let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    match path {
        Some(path) => list.GetDevice(&HSTRING::from(endpoint(path))),
        None => list.GetDefaultAudioEndpoint(eRender, eConsole),
    }
}

unsafe fn client(device: &IMMDevice, loopback: bool) -> Result<IAudioClient> {
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    let convert = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    let flags = convert | if loopback { AUDCLNT_STREAMFLAGS_LOOPBACK } else { 0 };
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, SECOND / 5, 0, &FORMAT, None)?;
    Ok(client)
}

unsafe fn capture(path: Option<&str>, feed: &AudioFeed) -> Result<()> {
    let client = client(&device(path)?, path.is_none())?;
    let reader: IAudioCaptureClient = client.GetService()?;
    client.Start()?;
    if path.is_none() {
        // Nothing arrives while the computer is quiet, and that is fine.
        feed.line.arrived();
    }
    while !feed.line.stopping() {
        let mut size = reader.GetNextPacketSize()?;
        while size > 0 {
            let (mut data, mut frames, mut flags, mut time) = (std::ptr::null_mut(), 0, 0, 0);
            reader.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut time))?;
            let bad = flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0;
            let length = i64::from(frames) * SECOND / i64::from(RATE);
            let time = if bad || time == 0 { now() - length } else { time as i64 };
            if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                lock(&feed.ring).push(time, &vec![[0.0; 2]; frames as usize]);
            } else {
                let samples = std::slice::from_raw_parts(data.cast::<Sample>(), frames as usize);
                lock(&feed.ring).push(time, samples);
            }
            reader.ReleaseBuffer(frames)?;
            feed.line.arrived();
            size = reader.GetNextPacketSize()?;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    client.Stop()
}

/// Plays the mix to the default output so people can hear themselves.
pub(super) struct Monitor {
    queue: Arc<(Mutex<VecDeque<Sample>>, Line)>,
}

impl Monitor {
    pub fn start() -> Self {
        let queue = Arc::new((Mutex::default(), Line::default()));
        let shared = queue.clone();
        spawn("monitor", move || {
            // SAFETY: every COM object lives and dies on this thread.
            let result = unsafe { play(&shared) };
            shared.1.close(result, "speaker");
        });
        Self { queue }
    }

    pub fn push(&self, block: &[Sample]) {
        let mut queue = lock(&self.queue.0);
        queue.extend(block);
        // Skip ahead rather than let the delay grow.
        let extra = queue.len().saturating_sub(RATE as usize / 8);
        queue.drain(..extra);
    }

    pub fn failed(&self) -> bool {
        self.queue.1.failure().is_some()
    }
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.queue.1.stop();
    }
}

unsafe fn play((queue, line): &(Mutex<VecDeque<Sample>>, Line)) -> Result<()> {
    let client = client(&device(None)?, false)?;
    let writer: IAudioRenderClient = client.GetService()?;
    let size = client.GetBufferSize()?.min(RATE / 20);
    client.Start()?;
    while !line.stopping() {
        let free = size.saturating_sub(client.GetCurrentPadding()?);
        if free > 0 {
            let data = writer.GetBuffer(free)?;
            if data.is_null() {
                return Err(Error::empty());
            }
            let out = std::slice::from_raw_parts_mut(data.cast::<Sample>(), free as usize);
            let mut queue = lock(queue);
            out.iter_mut().for_each(|cell| *cell = queue.pop_front().unwrap_or_default());
            drop(queue);
            writer.ReleaseBuffer(free, 0)?;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    client.Stop()
}

#[test]
fn endpoint_ids_come_out_of_device_paths() {
    let id = "{0.0.1.00000000}.{C4AAC55F-06D2-4FED-B61E-C20744101565}";
    let path = format!(r"\\?\SWD#MMDEVAPI#{id}#{{2eef81be-33fa-4800-9670-1cd474972c3f}}");
    assert_eq!(endpoint(&path), id);
    assert_eq!(endpoint(id), id);
}

/// Measures levels and timing only. No sound is kept.
#[test]
#[ignore = "opens every microphone and the speaker loopback"]
fn microphones_share_the_clock() {
    let inventory = super::devices::scan().unwrap();
    let microphones = inventory.inputs.iter().filter(|input| input.kind == "microphone");
    let mut feeds: Vec<_> = microphones.map(|input| (input.name.clone(), listen(Some(input.path.clone())))).collect();
    feeds.push(("system".into(), listen(None)));
    std::thread::sleep(Duration::from_secs(1));
    let mut peaks = vec![0f32; feeds.len()];
    let mut silent = vec![0usize; feeds.len()];
    for _ in 0..300 {
        std::thread::sleep(Duration::from_millis(33));
        for (index, (_, feed)) in feeds.iter().enumerate() {
            let mut block = [[0.0; 2]; 1600];
            lock(&feed.ring).read(now() - SECOND / 10, &mut block);
            peaks[index] = block.iter().fold(peaks[index], |peak, sample| peak.max(sample[0].abs()));
            silent[index] += block.iter().filter(|sample| **sample == [0.0; 2]).count();
        }
    }
    for (index, (name, feed)) in feeds.iter().enumerate() {
        let ring = lock(&feed.ring);
        eprintln!("{name}: peak {:.1} dB · drift {:.2} ms in 10 s · gaps {} · exact zero samples {} · {:?}",
            super::mixer::decibels(peaks[index]), ring.drift_ms(), ring.gaps, silent[index], feed.line.failure());
        feed.line.stop();
    }
    assert!(feeds.iter().all(|(_, feed)| feed.line.wait(Duration::from_secs(2))));
}
