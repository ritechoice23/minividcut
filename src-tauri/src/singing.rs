//! Where a recording holds notes, so that singing and music are not taken for dead air.
//!
//! Two things are measured for every second. A voice that sings stays on a pitch, while one that
//! speaks slides through it; and instruments or a crowd singing leave tones that stand still for
//! a while. What it means is decided in the editor, which also knows how many words are spoken.

use crate::video;
use held_notes::{Notes, RATE};
use std::{
    io::{BufReader, Read},
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::ipc::Response;

const LONGEST: f64 = 6.0 * 3600.0;

/// Three bytes for every second from `start`: how much of it has a clear pitch, how much of it
/// is inside a held note, and how much of it has tones that stand still. 255 is all of it.
#[tauri::command]
pub async fn sound_notes(path: PathBuf, start: f64, seconds: f64) -> Result<Response, String> {
    if !(0.0..=172_800.).contains(&start) || !(0.0..=LONGEST).contains(&seconds) {
        return Err("This file is too long to listen to closely.".into());
    }
    video::background(move || measure(&path, start, seconds).map(Response::new)).await
}

fn measure(path: &Path, start: f64, seconds: f64) -> Result<Vec<u8>, String> {
    let path = video::peak_source(path)?;
    let mut cmd = video::ffmpeg();
    cmd.args(["-threads", "2", "-ss", &start.to_string(), "-t", &seconds.to_string()]);
    video::input(&mut cmd, &path)
        .args(["-vn", "-ac", "1", "-ar"])
        .arg(RATE.to_string())
        .args(["-f", "s16le", "pipe:1"]);
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdout = BufReader::new(child.stdout.take().expect("FFmpeg stdout was piped"));
    let mut notes = Notes::new();
    let mut bytes = vec![0u8; 1 << 16];
    let mut held = 0;
    let read = loop {
        match stdout.read(&mut bytes[held..]) {
            Ok(0) => break Ok(()),
            Ok(count) => {
                held += count;
                let whole = held & !1;
                notes.hear(bytes[..whole].chunks_exact(2).map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32768.0));
                bytes.copy_within(whole..held, 0);
                held -= whole;
            }
            Err(error) => break Err(error.to_string()),
        }
    };
    let _ = child.wait();
    read.map(|()| notes.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A voice with overtones whose pitch at each moment is `hertz`.
    fn voice(seconds: usize, hertz: impl Fn(f32) -> f32) -> Vec<f32> {
        let mut turn = 0.0f32;
        (0..seconds * RATE)
            .map(|at| {
                turn = (turn + hertz(at as f32 / RATE as f32) / RATE as f32).fract();
                (1..=12).map(|part| (std::f32::consts::TAU * turn * part as f32).sin() / part as f32).sum::<f32>() * 0.1
            })
            .collect()
    }
    fn heard(sound: Vec<f32>) -> Vec<[u8; 3]> {
        let mut notes = Notes::new();
        // In uneven pieces, as it arrives from FFmpeg.
        for piece in sound.chunks(5000) {
            notes.hear(piece.iter().copied());
        }
        notes.finish().chunks_exact(3).map(|three| [three[0], three[1], three[2]]).collect()
    }

    #[test]
    fn a_melody_is_held_and_speech_slides() {
        // Half-second notes with the wobble of a singer, then a voice that is never still.
        let sung = heard(voice(6, |at| [220.0, 247.0, 262.0, 196.0][(at * 2.0) as usize % 4] * (1.0 + 0.012 * (at * 35.0).sin())));
        let spoken = heard(voice(6, |at| 140.0 + 45.0 * (at * 9.0).sin()));
        for second in &sung[1..5] {
            assert!(second[0] > 200 && second[1] > 150, "{sung:?}");
        }
        for second in &spoken[1..5] {
            assert!(second[0] > 200 && second[1] < 40 && second[2] < 60, "{spoken:?}");
        }
    }

    #[test]
    fn chords_stand_still_and_silence_and_noise_hold_nothing() {
        let chord = |at: usize| [440.0f32, 554.4, 659.3, 880.0].iter().map(|hertz| (std::f32::consts::TAU * hertz * at as f32 / RATE as f32).sin() * 0.05).sum();
        assert!(heard((0..RATE * 4).map(chord).collect())[1..3].iter().all(|second| second[2] > 200));
        assert!(heard(vec![0.0; RATE * 3]).iter().all(|second| *second == [0, 0, 0]));
        let mut seed = 1u32;
        let noise = (0..RATE * 4).map(|_| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 16) as f32 / 65536.0 - 0.5
        });
        assert!(heard(noise.collect()).iter().all(|second| second[1] == 0 && second[2] < 60));
        assert!(heard(Vec::new()).is_empty());
    }

    /// `SING=file cargo test --lib -- singing::tests::a_file --ignored --nocapture`
    #[test]
    #[ignore = "listens to a file of your own"]
    fn a_file() {
        let path = PathBuf::from(std::env::var("SING").unwrap());
        let number = |name: &str, or: f64| std::env::var(name).map_or(or, |text| text.parse().unwrap());
        let began = std::time::Instant::now();
        let found = measure(&path, number("FROM", 0.0), number("SECONDS", 600.0)).unwrap();
        eprintln!("{} seconds in {:.1?}", found.len() / 3, began.elapsed());
        if let Ok(out) = std::env::var("OUT") {
            std::fs::write(out, &found).unwrap();
        }
    }
}
