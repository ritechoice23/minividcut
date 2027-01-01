//! How loud the voices and the music of an edit are, measured on the sound an export would make.
use crate::edit_render::{self, Sound};
use crate::video;
use serde::Serialize;
use std::process::Stdio;
use tauri::{AppHandle, Manager};

/// One loudness value is given for this many seconds.
const STEP: f64 = 0.1;
const RATE: usize = 16_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MixReport {
    step: f64,
    /// Loudness of each step in dB, weighted for how the ear hears it. Silence is -100.
    voice: Vec<f32>,
    music: Vec<f32>,
    /// The highest point of the whole mix before the export's limiter, in dB. Above 0 is too much.
    peak: f32,
}

/// Mixes sounds as an export does, up to its limiter, and hands over the samples.
fn samples(sounds: Vec<Sound>, length: f64, after: &str, format: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = video::ffmpeg();
    let (graph, _files) = edit_render::mix_graph(&mut cmd, sounds)?;
    let Some(graph) = graph else { return Ok(Vec::new()) };
    let graph = format!("{graph}{after},apad,atrim=duration={length}[mix]");
    let mut filter = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut filter, graph.as_bytes()).map_err(|e| e.to_string())?;
    let out = cmd
        .arg("-/filter_complex")
        .arg(filter.path())
        .args(["-map", "[mix]"])
        .args(format)
        .args(["-f", "f32le", "pipe:1"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err("Could not measure the sound of this edit.".into());
    }
    Ok(out.stdout)
}

fn floats(bytes: &[u8]) -> impl Iterator<Item = f32> + '_ {
    bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn loudness(sounds: Vec<Sound>, length: f64) -> Result<Vec<f32>, String> {
    // Low rumble counts for less and the range of speech for more, close to how loudness meters weigh sound.
    let rate = RATE.to_string();
    // Both channels count, as they do when they are heard together.
    let bytes = samples(sounds, length, ",highpass=f=60,treble=g=4:f=1500", &["-ac", "2", "-ar", &rate])?;
    let steps = (length / STEP).ceil() as usize;
    let size = (RATE as f64 * STEP) as usize;
    let mut out = Vec::with_capacity(steps);
    let (mut sum, mut count) = (0f64, 0usize);
    for sample in floats(&bytes) {
        sum += f64::from(sample) * f64::from(sample);
        count += 1;
        if count == size * 2 {
            out.push(decibels((sum / size as f64).sqrt()));
            (sum, count) = (0., 0);
        }
    }
    out.resize(steps, -100.);
    Ok(out)
}

fn decibels(level: f64) -> f32 {
    if level > 1e-5 { (20. * level.log10()) as f32 } else { -100. }
}

fn measure(voice: Vec<Sound>, music: Vec<Sound>, length: f64) -> Result<MixReport, String> {
    let all: Vec<Sound> = voice.iter().chain(&music).cloned().collect();
    std::thread::scope(|scope| {
        let voice = scope.spawn(|| loudness(voice, length));
        let music = scope.spawn(|| loudness(music, length));
        let highest = floats(&samples(all, length, "", &["-ar", "48000"])?).fold(0f32, |top, s| top.max(s.abs()));
        let done = |result: std::thread::ScopedJoinHandle<Result<Vec<f32>, String>>| result.join().map_err(|_| "Could not measure the sound.".to_string())?;
        Ok(MixReport { step: STEP, voice: done(voice)?, music: done(music)?, peak: decibels(f64::from(highest)) })
    })
}

#[tauri::command]
pub async fn edit_mix_report(app: AppHandle, voice: Vec<Sound>, music: Vec<Sound>, length: f64) -> Result<MixReport, String> {
    if !(0.1..=14_400.).contains(&length) || voice.len() + music.len() > 2000 {
        return Err("The sound of an edit can be measured up to four hours.".into());
    }
    if voice.iter().chain(&music).any(|sound| !app.asset_protocol_scope().is_allowed(sound.path())) {
        return Err("Choose files that are open in this edit.".into());
    }
    video::background(move || measure(voice, music, length)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(path: &std::path::Path, frequency: u32, seconds: u32) {
        assert!(video::ffmpeg()
            .args(["-f", "lavfi", "-i", &format!("sine=frequency={frequency}:duration={seconds}")])
            .arg(path)
            .status()
            .unwrap()
            .success());
    }
    fn sound(path: &std::path::Path, value: serde_json::Value) -> Sound {
        let mut all = serde_json::json!({ "path": path, "start": 0, "sourceStart": 0, "length": 4, "gain": 1, "fadeIn": 0, "fadeOut": 0, "rate": 1, "enhance": false, "duck": [] });
        for (key, entry) in value.as_object().unwrap() {
            all[key] = entry.clone();
        }
        serde_json::from_value(all).unwrap()
    }
    fn mean(values: &[f32]) -> f32 {
        values.iter().sum::<f32>() / values.len() as f32
    }

    #[test]
    fn a_studio_voice_loses_rumble_and_keeps_its_place() {
        let dir = tempfile::tempdir().unwrap();
        let level = |frequency: u32, studio: bool| {
            let file = dir.path().join(format!("{frequency}.wav"));
            if !file.exists() {
                tone(&file, frequency, 4);
            }
            let report = measure(vec![sound(&file, serde_json::json!({ "studio": studio }))], vec![], 4.).unwrap();
            assert_eq!(report.voice.len(), 40);
            mean(&report.voice[5..35])
        };
        assert!(level(30, true) < level(30, false) - 8., "rumble goes");
        assert!((level(1000, true) - level(1000, false)).abs() < 4., "speech stays");
    }

    #[test]
    fn a_loud_and_a_quiet_recording_get_the_same_studio_voice() {
        let dir = tempfile::tempdir().unwrap();
        let voice = |name: &str, volume: f64| {
            let file = dir.path().join(name);
            let source = format!("aevalsrc='{volume}*(0.1+0.9*gt(sin(2*PI*1.3*t),0))*(0.6*sin(2*PI*300*t)+0.35*sin(2*PI*7000*t))':d=4:s=48000");
            assert!(video::ffmpeg().args(["-f", "lavfi", "-i", &source, "-c:a", "pcm_f32le"]).arg(&file).status().unwrap().success());
            let treated = measure(vec![sound(&file, serde_json::json!({ "studio": true }))], vec![], 4.).unwrap();
            let plain = measure(vec![sound(&file, serde_json::json!({}))], vec![], 4.).unwrap();
            mean(&treated.voice[5..35]) - mean(&plain.voice[5..35])
        };
        let (loud, quiet) = (voice("loud.wav", 0.9), voice("quiet.wav", 0.03));
        assert!((loud - quiet).abs() < 0.3, "{loud} {quiet}");
    }

    #[test]
    fn a_change_of_volume_is_measured_in_the_mix() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tone.wav");
        tone(&file, 440, 4);
        let plain = measure(vec![sound(&file, serde_json::json!({}))], vec![], 4.).unwrap();
        let louder = measure(vec![sound(&file, serde_json::json!({ "gain": 1.9952623 }))], vec![], 4.).unwrap();
        let steady = |report: &MixReport| mean(&report.voice[5..35]);
        assert!((steady(&louder) - steady(&plain) - 6.).abs() < 0.2, "{} {}", steady(&louder), steady(&plain));
        assert!(plain.music.iter().all(|level| *level == -100.) && plain.music.len() == 40);
        // Falls by 12 dB between the first and the second second, then stays there.
        let shaped = measure(vec![sound(&file, serde_json::json!({ "levels": [[1, 0], [2, -12], [3, -12], [3.5, 6]] }))], vec![], 4.).unwrap();
        let change = |from: usize, to: usize| mean(&shaped.voice[from..to]) - steady(&plain);
        assert!(change(3, 9).abs() < 0.5, "{}", change(3, 9));
        assert!((change(14, 16) + 6.).abs() < 1., "{}", change(14, 16));
        assert!((change(22, 29) + 12.).abs() < 0.5, "{}", change(22, 29));
        assert!((change(36, 39) - 6.).abs() < 0.5, "{}", change(36, 39));
    }

    #[test]
    fn a_repeated_sound_goes_on_and_loud_mixes_show_their_peak() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tone.wav");
        tone(&file, 440, 1);
        let looped = serde_json::json!({ "repeats": 3, "sourceStart": 0.5, "length": 3.4, "gain": 3.9 });
        let report = measure(vec![], vec![sound(&file, looped.clone()), sound(&file, looped)], 4.).unwrap();
        assert!(report.music[2..32].iter().all(|level| (level - report.music[2]).abs() < 1.5), "{:?}", report.music);
        assert_eq!(report.music[37], -100.);
        assert!((-2.0..1.0).contains(&report.peak), "{}", report.peak);
    }
}
