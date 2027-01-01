//! The last step of an edit's sound: one treatment of the whole mix, so that it holds together and
//! plays well on a phone, on earphones and on large speakers. The mix is made once, measured, and
//! brought to its loudness with one fixed gain, so quiet moments are not pumped up as the video plays.
use crate::edit_render::{self, Sound};
use crate::video;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
};
use tauri::{ipc::Response, AppHandle, Manager};
use tempfile::NamedTempFile;

/// Peaks are kept under this, which leaves room for what AAC adds to them.
const CEILING: f64 = -1.8;
/// A mix that is nearly silent is not turned up further than this.
const MOST_GAIN: f64 = 30.;
/// What is left of a sound on a phone: no lows, little above 12 kHz, one speaker.
const PHONE: &str = "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,highpass=f=350:p=2,highpass=f=350:p=2,lowpass=f=12000";
const MONO: &str = "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1";

#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Master {
    /// In LUFS.
    loudness: f64,
    /// How much loud and quiet moments are brought together, 0 to 100.
    even: f64,
    /// How much of the lows small speakers are given to hear, 0 to 100.
    small: f64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MasterReport {
    /// Loudness in LUFS of the finished sound as it is, on one speaker, on a phone and in each ear.
    /// Nothing stands for silence.
    loudness: Option<f64>,
    mono: Option<f64>,
    phone: Option<f64>,
    left: Option<f64>,
    right: Option<f64>,
    /// The true peak in dB.
    peak: f64,
}

impl Master {
    fn check(&self) -> Result<(), String> {
        let share = 0.0..=100.0;
        if (-30.0..=-9.0).contains(&self.loudness) && share.contains(&self.even) && share.contains(&self.small) {
            Ok(())
        } else {
            Err("Choose a loudness between -30 and -9 LUFS, and the rest between 0 and 100.".into())
        }
    }

    /// What is done to the mix before its loudness is set. It goes on from an unnamed output.
    fn treatment(&self) -> String {
        // Nothing can play what lies under 30 Hz, and it takes room from the rest.
        let mut chain = String::from("aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,highpass=f=30");
        if self.even > 0. {
            chain += &format!(",acompressor=threshold=-22dB:ratio={:.3}:attack=25:release=220:knee=6", 1. + self.even / 100. * 2.);
        }
        // Lows go to the middle, so that none cancel out when a device plays both sides together.
        chain += ",acrossover=split=120:order=4th[m_lo][m_hi];[m_lo]pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1";
        if self.small > 0. {
            // A bent low tone has overtones, by which the ear hears the tone where a speaker cannot play it.
            chain += &format!(
                ",asplit=2[m_lo][m_low];[m_low]volume=12dB,asoftclip=type=tanh,highpass=f=170:p=2,lowpass=f=700,volume={:.4}[m_over];[m_lo][m_hi][m_over]amix=inputs=3:normalize=0",
                self.small / 100. * 0.5
            );
        } else {
            chain += "[m_lo];[m_lo][m_hi]amix=inputs=2:normalize=0";
        }
        chain
    }
}

/// Brings a mix to its loudness. Peaks are found between the samples too, at four times the rate.
fn finish(gain: f64) -> String {
    format!(
        "volume={gain:.3}dB,aresample=192000,alimiter=limit={:.5}:level=false:attack=3:release=70:latency=true,aresample=48000",
        10f64.powf(CEILING / 20.)
    )
}

/// Calls off work that is under way, from another thread.
#[derive(Clone, Default)]
pub(crate) struct Stop(Arc<AtomicBool>);
impl Stop {
    fn now(&self) {
        self.0.store(true, Ordering::Relaxed);
    }
    fn check(&self) -> Result<(), String> {
        if self.0.load(Ordering::Relaxed) { Err("Stopped.".into()) } else { Ok(()) }
    }
    /// Runs a command to its end, or until it is called off. Returns what it said.
    fn run(&self, cmd: &mut Command, problem: &str) -> Result<String, String> {
        self.check()?;
        let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
        let mut from = child.stderr.take().ok_or(problem)?;
        let said = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = from.read_to_end(&mut bytes);
            String::from_utf8_lossy(&bytes).into_owned()
        });
        let status = loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                break status;
            }
            if let Err(stopped) = self.check() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(stopped);
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        };
        let said = said.join().map_err(|_| problem)?;
        if status.success() {
            Ok(said)
        } else if said.contains("No space left") || said.contains("not enough space") {
            Err("The disk is full. Make room for the sound of this edit and try again.".into())
        } else {
            Err(problem.into())
        }
    }
}

/// The loudness and the true peak of a file after a filter.
fn heard(path: &Path, filter: &str, stop: &Stop) -> Result<(Option<f64>, f64), String> {
    let mut cmd = video::ffmpeg();
    cmd.args(["-loglevel", "info", "-nostats"]).arg("-i").arg(path).args(["-af", &format!("{filter},{METER}"), "-f", "null", "-"]);
    Ok(read_meter(&stop.run(&mut cmd, "Could not measure the finished sound.")?))
}
const METER: &str = "ebur128=peak=true:framelog=quiet";
fn read_meter(text: &str) -> (Option<f64>, f64) {
    let peak = text.rfind("Peak:").and_then(|at| text[at + 5..].split_whitespace().next()?.parse().ok()).unwrap_or(-100.);
    (crate::edit_assets::integrated_loudness(text), f64::max(peak, -100.))
}

fn wav() -> Result<NamedTempFile, String> {
    tempfile::Builder::new().suffix(".wav").tempfile().map_err(|e| e.to_string())
}
const WAV: [&str; 4] = ["-c:a", "pcm_f32le", "-rf64", "auto"];
const UNFINISHED: &str = "Could not finish the sound of this edit.";

/// Runs the treated mix into what `output` adds to the command, after `more` filters. False when nothing can be heard.
fn treated(sounds: Vec<Sound>, length: f64, master: Master, more: &str, stop: &Stop, output: impl FnOnce(&mut Command)) -> Result<Option<String>, String> {
    master.check()?;
    let mut cmd = video::ffmpeg();
    let (graph, _files) = edit_render::mix_graph(&mut cmd, sounds)?;
    let Some(graph) = graph else { return Ok(None) };
    let mut filter = NamedTempFile::new().map_err(|e| e.to_string())?;
    let graph = format!("{graph},{},apad,atrim=duration={length}{more}[mix]", master.treatment());
    std::io::Write::write_all(&mut filter, graph.as_bytes()).map_err(|e| e.to_string())?;
    cmd.arg("-/filter_complex").arg(filter.path()).args(["-map", "[mix]"]);
    output(&mut cmd);
    stop.run(&mut cmd, UNFINISHED).map(Some)
}

/// A mastered mix in a file of its own, `length` seconds long. Nothing when the edit has no sound.
pub(crate) fn mastered(sounds: Vec<Sound>, length: f64, master: Master, stop: &Stop) -> Result<Option<NamedTempFile>, String> {
    let mixed = wav()?;
    if treated(sounds, length, master, "", stop, |cmd| { cmd.args(WAV).arg(mixed.path()); })?.is_none() {
        return Ok(None);
    }
    // Silence, and less than half a second of sound, have no loudness to go by, so only peaks are caught.
    let mut gain = 0.;
    if let (Some(loud), _) = heard(mixed.path(), "anull", stop)? {
        gain = (master.loudness - loud).min(MOST_GAIN);
        // The limiter takes a little loudness away, which is given back while that still helps.
        for _ in 0..3 {
            let Some(now) = heard(mixed.path(), &finish(gain), stop)?.0 else { break };
            let missing = master.loudness - now;
            if missing.abs() < 0.2 {
                break;
            }
            gain = (gain + missing.clamp(-3., 3.)).min(MOST_GAIN);
        }
    }
    let done = wav()?;
    let mut cmd = video::ffmpeg();
    cmd.arg("-i").arg(mixed.path()).args(["-af", &finish(gain)]).args(WAV).arg(done.path());
    stop.run(&mut cmd, UNFINISHED)?;
    Ok(Some(done))
}

/// The last finished sound, so that an export, a check and the listen buttons do not each make it again.
#[derive(Default)]
pub struct Masters {
    last: Mutex<Option<(String, Arc<NamedTempFile>)>>,
    /// The finished sound that is being made, and the loudness that is being measured for the preview.
    making: Mutex<Stop>,
    /// One is made at a time. Who comes second waits, and often finds what it needs already there.
    turn: Mutex<()>,
    measuring: Mutex<Stop>,
}
impl Masters {
    /// Calls off what runs in this place and takes it over.
    fn take(place: &Mutex<Stop>) -> Stop {
        let fresh = Stop::default();
        if let Ok(mut old) = place.lock() {
            old.now();
            *old = fresh.clone();
        }
        fresh
    }
    pub(crate) fn stop(&self) {
        Self::take(&self.making);
        Self::take(&self.measuring);
    }
    /// Lets go of the file, which can be large.
    pub(crate) fn clear(&self) {
        self.stop();
        if let Ok(mut last) = self.last.lock() {
            last.take();
        }
    }
    pub(crate) fn get(&self, sounds: Vec<Sound>, length: f64, master: Master) -> Result<Option<Arc<NamedTempFile>>, String> {
        let _turn = self.turn.lock().map_err(|_| UNFINISHED)?;
        let key = about(&sounds, length, master);
        let kept = |last: &Option<(String, Arc<NamedTempFile>)>| last.as_ref().filter(|(name, file)| *name == key && file.path().exists()).map(|(_, file)| file.clone());
        if let Some(file) = kept(&*self.last.lock().map_err(|_| UNFINISHED)?) {
            return Ok(Some(file));
        }
        let stop = Self::take(&self.making);
        // The old one goes first, so that two long ones are never on the disk together.
        self.last.lock().map_err(|_| UNFINISHED)?.take();
        let Some(file) = mastered(sounds, length, master, &stop)? else { return Ok(None) };
        let file = Arc::new(file);
        *self.last.lock().map_err(|_| UNFINISHED)? = Some((key, file.clone()));
        Ok(Some(file))
    }
}
/// What a finished sound is made of. A file that was replaced under its own name counts as another one.
fn about(sounds: &[Sound], length: f64, master: Master) -> String {
    let files: Vec<_> = sounds.iter().map(|sound| std::fs::metadata(sound.path()).ok().map(|file| (file.len(), file.modified().ok()))).collect();
    format!("{sounds:?} {length:.3} {master:?} {files:?}")
}

/// How a finished sound comes across on the kinds of devices people have.
fn on_devices(path: &Path, stop: &Stop) -> Result<MasterReport, String> {
    std::thread::scope(|scope| {
        let of = |filter: &'static str| scope.spawn(move || heard(path, filter, stop));
        let (whole, mono, phone) = (of("anull"), of(MONO), of(PHONE));
        let (left, right) = (of("pan=stereo|c0=c0|c1=c0"), of("pan=stereo|c0=c1|c1=c1"));
        let get = |part: std::thread::ScopedJoinHandle<Result<(Option<f64>, f64), String>>| part.join().map_err(|_| "Could not measure the finished sound.".to_string())?;
        let (loudness, peak) = get(whole)?;
        Ok(MasterReport { loudness, peak, mono: get(mono)?.0, phone: get(phone)?.0, left: get(left)?.0, right: get(right)?.0 })
    })
}

fn allowed(app: &AppHandle, sounds: &[Sound], length: f64) -> Result<(), String> {
    if !(0.1..=14_400.).contains(&length) || sounds.len() > 2000 {
        return Err("The sound of an edit can be finished up to four hours.".into());
    }
    if sounds.iter().any(|sound| !app.asset_protocol_scope().is_allowed(sound.path())) {
        return Err("Choose files that are open in this edit.".into());
    }
    Ok(())
}

/// Finishes the sound as an export would, and measures it.
#[tauri::command]
pub async fn edit_master_report(app: AppHandle, sounds: Vec<Sound>, length: f64, master: Master) -> Result<MasterReport, String> {
    allowed(&app, &sounds, length)?;
    video::background(move || {
        let file = app.state::<Masters>().get(sounds, length, master)?.ok_or("This edit has no sound yet.")?;
        on_devices(file.path(), &Stop::default())
    })
    .await
}

/// Makes the finished sound ahead of an export, which then takes it as it is.
#[tauri::command]
pub async fn edit_master_make(app: AppHandle, sounds: Vec<Sound>, length: f64, master: Master) -> Result<(), String> {
    allowed(&app, &sounds, length)?;
    video::background(move || app.state::<Masters>().get(sounds, length, master).map(drop)).await
}
#[tauri::command]
pub fn edit_master_stop(app: AppHandle) {
    app.state::<Masters>().stop();
}

/// How far the finished mix is turned up, in dB, for the preview to do the same. It is measured in one
/// pass, without what the limiter takes away, which is a fraction of a decibel. Nothing for silence.
#[tauri::command]
pub async fn edit_master_gain(app: AppHandle, sounds: Vec<Sound>, length: f64, master: Master) -> Result<Option<f64>, String> {
    allowed(&app, &sounds, length)?;
    video::background(move || {
        // An export needs the processor more than the preview does.
        if app.state::<edit_render::EditRender>().running() {
            return Err("An export is running.".into());
        }
        let stop = Masters::take(&app.state::<Masters>().measuring);
        measured_gain(sounds, length, master, &stop)
    })
    .await
}
fn measured_gain(sounds: Vec<Sound>, length: f64, master: Master, stop: &Stop) -> Result<Option<f64>, String> {
    let said = treated(sounds, length, master, &format!(",{METER}"), stop, |cmd| { cmd.args(["-loglevel", "info", "-nostats", "-f", "null", "-"]); })?;
    Ok(said.and_then(|text| read_meter(&text).0).map(|loud| (master.loudness - loud).min(MOST_GAIN)))
}

/// A few seconds of the finished sound, as it is or as a phone or a single speaker plays it. Returns a small WAV.
#[tauri::command]
pub async fn edit_master_hear(app: AppHandle, sounds: Vec<Sound>, length: f64, master: Master, at: f64, device: String) -> Result<Response, String> {
    allowed(&app, &sounds, length)?;
    if !(0.0..=length).contains(&at) {
        return Err("Choose a moment of this edit.".into());
    }
    video::background(move || {
        let file = app.state::<Masters>().get(sounds, length, master)?.ok_or("This edit has no sound yet.")?;
        let filter = match device.as_str() { "phone" => PHONE, "mono" => MONO, _ => "anull" };
        let part = tempfile::Builder::new().suffix(".wav").tempfile().map_err(|e| e.to_string())?;
        let out = video::ffmpeg()
            .args(["-ss", &at.to_string(), "-t", "10"])
            .arg("-i")
            .arg(file.path())
            .args(["-af", filter, "-c:a", "pcm_s16le"])
            .arg(part.path())
            .stdin(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
        if !out.success() {
            return Err("Could not play the finished sound.".into());
        }
        Ok(Response::new(std::fs::read(part.path()).map_err(|e| e.to_string())?))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make(path: &Path, source: &str) {
        assert!(video::ffmpeg().args(["-f", "lavfi", "-i", source]).arg(path).status().unwrap().success());
    }
    fn sound(path: &Path, gain: f64) -> Sound {
        serde_json::from_value(serde_json::json!({ "path": path, "start": 0, "sourceStart": 0, "length": 8, "gain": gain, "fadeIn": 0, "fadeOut": 0, "rate": 1, "enhance": false, "duck": [] })).unwrap()
    }
    const MASTER: Master = Master { loudness: -14., even: 40., small: 40. };
    fn report(source: &str, gain: f64, master: Master) -> MasterReport {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("in.wav");
        make(&file, source);
        on_devices(mastered(vec![sound(&file, gain)], 8., master, &Stop::default()).unwrap().unwrap().path(), &Stop::default()).unwrap()
    }
    /// Noise in bursts, about as uneven as speech.
    const SPEECH: &str = "aevalsrc='(0.02+0.25*gt(sin(2*PI*1.3*t),0))*(random(0)-0.5)|(0.02+0.25*gt(sin(2*PI*1.3*t),0))*(random(1)-0.5)':d=8:s=48000";

    #[test]
    fn a_quiet_and_a_loud_mix_end_at_the_same_loudness_with_safe_peaks() {
        for gain in [0.1, 3.] {
            let made = report(SPEECH, gain, MASTER);
            assert!((made.loudness.unwrap() + 14.).abs() < 0.5, "{made:?}");
            assert!(made.peak <= -1.4, "{made:?}");
        }
    }

    #[test]
    fn lows_survive_one_speaker_and_are_heard_on_a_phone() {
        // A low note that is opposite in both ears is gone on one speaker, so it is moved to the middle before
        // it can take room. One that is the same in both is given overtones a phone can play.
        let low = "aevalsrc='0.4*sin(2*PI*80*t)|0.4*sin(2*PI*80*t)':d=8:s=48000";
        let plain = report(low, 1., Master { small: 0., ..MASTER });
        let helped = report(low, 1., Master { small: 80., ..MASTER });
        assert!((helped.mono.unwrap() - helped.loudness.unwrap()).abs() < 0.3, "{helped:?}");
        assert!(helped.phone.unwrap() > plain.phone.unwrap() + 6., "{plain:?} {helped:?}");
    }

    #[test]
    fn a_treatment_that_is_off_changes_only_the_loudness() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("in.wav");
        make(&file, "aevalsrc='0.1*sin(2*PI*1000*t)+0.1*sin(2*PI*120*t)|0.1*sin(2*PI*1000*t)+0.1*sin(2*PI*120*t)':d=8:s=48000");
        let made = mastered(vec![sound(&file, 1.)], 8., Master { loudness: -20., even: 0., small: 0. }, &Stop::default()).unwrap().unwrap();
        let level = |path: &Path, band: u32| heard(path, &format!("bandpass=f={band}:t=q:w=8"), &Stop::default()).unwrap().0.unwrap();
        let change = |band| level(made.path(), band) - level(&file, band);
        assert!((change(1000) - change(120)).abs() < 0.5, "{} {}", change(1000), change(120));
    }

    #[test]
    fn silence_stays_silent_and_odd_numbers_are_refused() {
        let made = report("anullsrc=d=8:r=48000", 1., MASTER);
        assert!(made.loudness.is_none() && made.peak <= -90., "{made:?}");
        assert!(mastered(vec![], 8., MASTER, &Stop::default()).unwrap().is_none());
        assert!(mastered(vec![], 8., Master { loudness: f64::NAN, ..MASTER }, &Stop::default()).is_err());
        assert!(mastered(vec![], 8., Master { even: 101., ..MASTER }, &Stop::default()).is_err());
    }
}
