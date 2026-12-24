//! Microphones, the sound this computer plays, and the outputs it can play on.
use crate::recording::{
    clock::{now, RATE, SECOND},
    feed::{lock, AudioFeed},
    mixer::Sample,
};
use std::{sync::Arc, time::Duration};
use windows::{
    core::{w, Owned, Result, HSTRING},
    Win32::{
        Devices::FunctionDiscovery::{PKEY_Device_EnumeratorName, PKEY_Device_FriendlyName},
        Media::{Audio::*, Multimedia::WAVE_FORMAT_IEEE_FLOAT},
        System::{
            Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL, STGM_READ},
            Threading::{AvSetMmThreadCharacteristicsW, CreateEventW, WaitForSingleObject},
        },
    },
};

/// Windows converts every device to 48 kHz stereo, so the mixer sees one format.
pub(in crate::recording) const FORMAT: WAVEFORMATEX = WAVEFORMATEX {
    wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16,
    nChannels: 2,
    nSamplesPerSec: RATE,
    nAvgBytesPerSec: RATE * 8,
    nBlockAlign: 8,
    wBitsPerSample: 32,
    cbSize: 0,
};

/// `path` names a device from the device list. With `played`, it records what that output
/// plays instead of what it hears. `None` means whichever output or microphone Windows is using.
/// That is how system audio is recorded, and how the echo canceller hears what to remove.
pub(in crate::recording) fn listen(path: Option<String>, played: bool) -> Arc<AudioFeed> {
    // A microphone always delivers. A speaker with nothing playing does not.
    let feed = Arc::new(AudioFeed { steady: !played, ..AudioFeed::default() });
    let shared = feed.clone();
    let what = if played { "system audio" } else { "microphone" };
    spawn(what, move || {
        // SAFETY: every COM object lives and dies on this thread.
        let mut result = unsafe { capture(path.as_deref(), played, &shared) };
        // System audio follows Windows when headphones are plugged in or another output is chosen.
        while path.is_none() && played && !shared.line.stopping() && moved(&shared) {
            result = unsafe { capture(None, played, &shared) };
        }
        shared.line.close(super::closing(result, what));
    });
    feed
}

pub(in crate::recording) fn spawn(name: &str, work: impl FnOnce() + Send + 'static) {
    super::ready();
    let _ = std::thread::Builder::new().name(format!("recording-{name}")).spawn(work);
}

/// `\\?\SWD#MMDEVAPI#{0.0.1.00000000}.{…}#{class}` to the part Core Audio uses.
fn endpoint(path: &str) -> &str {
    let path = path.split_once("MMDEVAPI#").map_or(path, |(_, rest)| rest);
    path.split_once('#').map_or(path, |(id, _)| id)
}

pub(in crate::recording) unsafe fn device(path: Option<&str>) -> Result<IMMDevice> {
    let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    match path {
        Some(path) => list.GetDevice(&HSTRING::from(endpoint(path))),
        None => list.GetDefaultAudioEndpoint(eRender, eConsole),
    }
}

/// The one people talk to each other with, which is what a headset is chosen as.
unsafe fn default_microphone() -> Result<IMMDevice> {
    let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    list.GetDefaultAudioEndpoint(eCapture, eConsole)
}

unsafe fn client(device: &IMMDevice, loopback: bool) -> Result<IAudioClient> {
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    let convert = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    let flags = convert | if loopback { AUDCLNT_STREAMFLAGS_LOOPBACK } else { AUDCLNT_STREAMFLAGS_EVENTCALLBACK };
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, SECOND / 5, 0, &FORMAT, None)?;
    Ok(client)
}

/// True when Windows now plays on another output than the one being recorded.
fn moved(feed: &AudioFeed) -> bool {
    let current = lock(&feed.device).clone();
    default_speaker().is_some_and(|speaker| speaker != current)
}

unsafe fn capture(path: Option<&str>, played: bool, feed: &AudioFeed) -> Result<()> {
    let device = if path.is_none() && !played { default_microphone()? } else { device(path)? };
    *lock(&feed.device) = identity(&device)?;
    let client = client(&device, played)?;
    // A microphone wakes this thread the moment it has sound, because monitoring plays it
    // straight away. A loopback is looked at on a timer, as nothing waits for it.
    let _ = AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0);
    let heard = Owned::new(CreateEventW(None, false, false, None)?);
    if !played {
        client.SetEventHandle(*heard)?;
    }
    let reader: IAudioCaptureClient = client.GetService()?;
    client.Start()?;
    if played {
        // Nothing arrives while the computer is quiet, and that is fine.
        feed.line.arrived();
    }
    let mut looked = now();
    while !feed.line.stopping() {
        if played && path.is_none() && now() - looked > SECOND {
            if moved(feed) {
                break;
            }
            looked = now();
        }
        let mut size = reader.GetNextPacketSize()?;
        while size > 0 {
            let (mut data, mut frames, mut flags, mut time) = (std::ptr::null_mut(), 0, 0, 0);
            reader.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut time))?;
            let bad = flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0;
            let length = i64::from(frames) * SECOND / i64::from(RATE);
            let time = if bad || time == 0 { now() - length } else { time as i64 };
            if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                feed.push(time, &vec![[0.0; 2]; frames as usize]);
            } else {
                let samples = std::slice::from_raw_parts(data.cast::<Sample>(), frames as usize);
                feed.push(time, samples);
            }
            reader.ReleaseBuffer(frames)?;
            size = reader.GetNextPacketSize()?;
        }
        if played {
            std::thread::sleep(Duration::from_millis(5));
        } else {
            // Also wakes without sound, so stopping never hangs on a stalled microphone.
            let _ = WaitForSingleObject(*heard, 100);
        }
    }
    client.Stop()
}

/// One output people can listen on.
pub(in crate::recording) struct Speaker {
    pub path: String,
    pub name: String,
    pub wireless: bool,
    pub default: bool,
}

pub(in crate::recording) fn speakers() -> Result<Vec<Speaker>> {
    super::ready();
    // SAFETY: plain COM calls. Nothing is opened or played.
    unsafe {
        let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let default = default_speaker();
        let devices = list.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        (0..devices.GetCount()?).map(|index| {
            let device = devices.Item(index)?;
            let path = identity(&device)?;
            let facts = device.OpenPropertyStore(STGM_READ)?;
            let name = facts.GetValue(&PKEY_Device_FriendlyName)?.to_string();
            let bus = facts.GetValue(&PKEY_Device_EnumeratorName)?.to_string();
            Ok(Speaker { wireless: wireless(&bus, &name), default: default.as_ref() == Some(&path), path, name })
        }).collect()
    }
}

/// Bluetooth outputs sit on a bus whose name starts with BTH. Some laptops route them
/// through the sound chip, where only the name gives them away.
fn wireless(bus: &str, name: &str) -> bool {
    let name = name.to_lowercase();
    bus.to_uppercase().starts_with("BTH") || ["bluetooth", "airpods"].iter().any(|word| name.contains(word))
}

pub(in crate::recording) fn default_speaker() -> Option<String> {
    super::ready();
    // SAFETY: plain COM calls.
    unsafe { device(None).and_then(|device| identity(&device)).ok() }
}

/// The name Core Audio knows a device by.
pub(in crate::recording) unsafe fn identity(device: &IMMDevice) -> Result<String> {
    let id = device.GetId()?;
    let text = id.to_string();
    CoTaskMemFree(Some(id.as_ptr().cast()));
    Ok(text.unwrap_or_default())
}

#[test]
fn bluetooth_is_recognised() {
    assert!(wireless("BTHENUM", "Headphones (WH-1000XM4)"));
    assert!(wireless("INTELAUDIO", "Headphones (Ada's AirPods Pro)"));
    assert!(!wireless("HDAUDIO", "Speakers (Conexant)"));
    assert!(!wireless("USB", "Headset (USB Audio)"));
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
    let inventory = crate::recording::devices::scan().unwrap();
    let microphones = inventory.inputs.iter().filter(|input| input.kind == "microphone");
    let mut feeds: Vec<_> = microphones.map(|input| (input.name.clone(), listen(Some(input.path.clone()), false))).collect();
    feeds.push(("system".into(), listen(None, true)));
    // Every output can be listened to by name, which is what echo cancellation needs.
    for speaker in speakers().unwrap() {
        feeds.push((format!("played on {}", speaker.name), listen(Some(speaker.path), true)));
    }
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
            crate::recording::mixer::decibels(peaks[index]), ring.drift_ms(), ring.gaps, silent[index], feed.line.failure());
        feed.line.stop();
    }
    assert!(feeds.iter().all(|(_, feed)| feed.line.wait(Duration::from_secs(2))));
}
