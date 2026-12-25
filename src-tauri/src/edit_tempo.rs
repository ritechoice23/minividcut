//! Plays a sound at a speed that changes while it plays, with its pitch kept.
//!
//! FFmpeg's `atempo` drops a little sound each time its speed is changed, so a gradual change made
//! with it drifts away from the picture. Here every short piece of the result is taken from the exact
//! place in the file that the picture shows at that moment, moved by a few milliseconds at most to
//! where the waves join up. The error can never add up.
use crate::video;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::process::Stdio;
use tempfile::NamedTempFile;

const RATE: usize = 48_000;
/// Pieces overlap by this many frames, 20 ms, and are twice as long.
const HOP: usize = 960;
/// How far a piece may move to join up with the one before it: 10 ms, half the longest wave of a low voice.
const REACH: usize = 480;
/// Waves are compared on every fourth frame first, then exactly around the best place.
const COARSE: usize = 4;
/// Seconds read past the end.
const SPARE: f64 = 0.1;

/// Seconds of the file played after `elapsed` seconds. The speed changes evenly between points and
/// holds outside them. The page works this out the same way in edit-time.ts.
pub(crate) fn played(speeds: &[[f64; 2]], elapsed: f64) -> f64 {
    let (Some(first), Some(last)) = (speeds.first(), speeds.last()) else { return elapsed };
    let mut sum = elapsed.min(first[0]) * first[1];
    for pair in speeds.windows(2) {
        let ([a, from], [b, to]) = (pair[0], pair[1]);
        let end = elapsed.min(b);
        if end > a {
            let speed = from + (to - from) * (end - a) / (b - a);
            sum += (end - a) * (from + speed) / 2.;
        }
    }
    sum + (elapsed - last[0]).max(0.) * last[1]
}

/// Sound read from start to end, of which only the part still needed is kept. Past either end is silence.
struct Tape<R: Read> {
    from: R,
    /// The first frame in `kept`.
    first: i64,
    kept: Vec<[f32; 2]>,
    ended: bool,
}

impl<R: Read> Tape<R> {
    fn need(&mut self, first: i64, end: i64) -> std::io::Result<()> {
        let drop = (first - self.first).clamp(0, self.kept.len() as i64) as usize;
        // Moving what is left costs time, so it waits until there is something to gain.
        if drop > RATE {
            self.kept.drain(..drop);
            self.first += drop as i64;
        }
        let mut bytes = vec![0u8; RATE / 4 * 8];
        while !self.ended && self.first + (self.kept.len() as i64) < end {
            let mut size = 0;
            while size < bytes.len() {
                match self.from.read(&mut bytes[size..])? {
                    0 => { self.ended = true; break }
                    more => size += more,
                }
            }
            let one = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
            self.kept.extend(bytes[..size].chunks_exact(8).map(|frame| [one(&frame[..4]), one(&frame[4..])]));
        }
        Ok(())
    }
    fn at(&self, frame: i64) -> [f32; 2] {
        usize::try_from(frame - self.first).ok().and_then(|at| self.kept.get(at)).copied().unwrap_or([0.; 2])
    }
    fn mono(&self, frame: i64) -> f32 {
        let [l, r] = self.at(frame);
        l + r
    }
}

/// Where near `wanted` the sound looks most like what follows the piece before it.
fn join<R: Read>(tape: &Tape<R>, wanted: i64, goes_on: i64) -> i64 {
    let likeness = |start: i64, step: usize| {
        let (mut both, mut power) = (0f64, 1e-9f64);
        for at in (0..HOP).step_by(step) {
            let (a, b) = (tape.mono(goes_on + at as i64) as f64, tape.mono(start + at as i64) as f64);
            both += a * b;
            power += b * b;
        }
        both / power.sqrt()
    };
    let best = |places: &mut dyn Iterator<Item = i64>, step: usize| {
        places.map(|place| (likeness(place, step), place)).fold((f64::MIN, wanted), |best, next| {
            // Between equals the one closest to where it belongs wins, so silence stays in its place.
            if next.0 > best.0 + 1e-9 || (next.0 > best.0 - 1e-9 && (next.1 - wanted).abs() < (best.1 - wanted).abs()) { next } else { best }
        }).1
    };
    let reach = REACH as i64;
    let near = best(&mut (-reach..=reach).step_by(COARSE).map(|by| wanted + by), COARSE);
    let around = COARSE as i64;
    best(&mut (near - around..=near + around).filter(|place| (place - wanted).abs() <= reach), 1)
}

/// Writes `length` seconds of the sound, played at `speeds`.
fn bend(from: impl Read, mut to: impl Write, speeds: &[[f64; 2]], length: f64) -> std::io::Result<()> {
    let mut tape = Tape { from, first: 0, kept: Vec::new(), ended: false };
    let frames = (length * RATE as f64).round() as usize;
    let rise: Vec<f32> = (0..HOP).map(|at| (0.5 - 0.5 * (std::f64::consts::PI * (at as f64 + 0.5) / HOP as f64).cos()) as f32).collect();
    // The first piece has nothing to join up with.
    let mut place = 0i64;
    let mut done = 0;
    let mut bytes = Vec::with_capacity(HOP * 8);
    while done < frames {
        let goes_on = place + HOP as i64;
        let wanted = (played(speeds, (done + HOP) as f64 / RATE as f64) * RATE as f64).round() as i64;
        let reach = REACH as i64;
        tape.need(place.min(wanted - reach), goes_on.max(wanted + reach) + HOP as i64)?;
        // `place` is where the piece now fading out began; the next one starts one hop later. The piece
        // that fills this hop is the one before it going on, blended into the new one from its middle.
        let next = join(&tape, wanted - HOP as i64, place);
        bytes.clear();
        for at in 0..HOP.min(frames - done) {
            let (old, new, up) = (tape.at(place + at as i64), tape.at(next + at as i64), rise[at]);
            for side in 0..2 {
                bytes.extend_from_slice(&(old[side] * (1. - up) + new[side] * up).to_le_bytes());
            }
        }
        to.write_all(&bytes)?;
        place = next + HOP as i64;
        done += HOP;
    }
    to.flush()
}

/// Makes a file of `length` seconds that plays a part of `path` at changing speed.
pub(crate) fn bent(path: &Path, start: f64, repeats: u32, reverse: bool, speeds: &[[f64; 2]], length: f64) -> Result<NamedTempFile, String> {
    let file = tempfile::Builder::new().suffix(".wav").tempfile().map_err(|e| e.to_string())?;
    let mut read = video::ffmpeg();
    if repeats > 0 {
        read.args(["-stream_loop", &repeats.to_string()]);
    }
    video::input(&mut read, path);
    let turned = if reverse { ",areverse" } else { "" };
    // A little more than is played, so the last piece can join up with what follows it.
    let more = if reverse { start.min(SPARE) } else { SPARE };
    let from = if reverse { start - more } else { start };
    let filter = format!("[0:a:0]atrim=start={from}:duration={},asetpts=PTS-STARTPTS,aresample={RATE}{turned}[out]", played(speeds, length) + more);
    let mut read = read
        .args(["-filter_complex", &filter, "-map", "[out]", "-ac", "2", "-f", "f32le", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let mut write = match video::ffmpeg()
        .args(["-f", "f32le", "-ar", &RATE.to_string(), "-ac", "2", "-i", "-", "-c:a", "pcm_f32le", "-rf64", "auto", "-y"]).arg(file.path())
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() {
        Ok(child) => child,
        Err(error) => { let _ = read.kill(); let _ = read.wait(); return Err(error.to_string()) }
    };
    let made = bend(BufReader::new(read.stdout.take().unwrap()), BufWriter::new(write.stdin.take().unwrap()), speeds, length);
    // What was not needed is left unread, so the reader may still be waiting to hand it over.
    let _ = read.kill();
    let _ = read.wait();
    let written = write.wait().map_err(|e| e.to_string())?;
    made.map_err(|error| format!("A sound with changing speed could not be made: {error}"))?;
    if !written.success() {
        return Err("A sound with changing speed could not be made. Check that there is free disk space.".into());
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEEDS: [[f64; 2]; 9] = [[0., 1.], [1., 1.], [2., 2.], [3., 2.], [4., 0.5], [5., 0.5], [6., 1.], [8., 3.], [10., 1.]];
    const LONG: f64 = 12.;

    fn run(sound: impl Fn(usize) -> f32, speeds: &[[f64; 2]], length: f64) -> Vec<f32> {
        let frames = ((played(speeds, length) + SPARE) * RATE as f64) as usize;
        let bytes: Vec<u8> = (0..frames).flat_map(|at| { let s = sound(at).to_le_bytes(); [s, s].concat() }).collect();
        let mut out = Vec::new();
        bend(bytes.as_slice(), &mut out, speeds, length).unwrap();
        out.chunks_exact(8).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
    }

    /// A click every quarter of a second of the file is heard when the picture shows that moment
    /// from the first to the last.
    #[test]
    fn sound_stays_with_the_picture_through_changes_of_speed() {
        let out = run(|at| {
            let into = (at % (RATE / 4)) as f32 - 6_000.;
            if into.abs() < 240. { (into * 0.13).cos() * (1. - into.abs() / 240.) } else { 0. }
        }, &SPEEDS, LONG);
        assert_eq!(out.len(), 12 * RATE);
        let mut heard = 0;
        for click in 0..(played(&SPEEDS, LONG) * 4.) as usize {
            let source = click as f64 / 4. + 0.125;
            let (mut low, mut high) = (0., LONG);
            for _ in 0..50 { let middle = (low + high) / 2.; if played(&SPEEDS, middle) < source { low = middle } else { high = middle } }
            let expected = (low * RATE as f64) as usize;
            let range = expected.saturating_sub(1_900)..(expected + 1_900).min(out.len());
            let loudest = range.max_by(|&a, &b| out[a].abs().total_cmp(&out[b].abs())).unwrap();
            if out[loudest].abs() < 0.2 { continue }
            heard += 1;
            assert!((loudest as i64 - expected as i64).abs() < 1_600, "the click at {source}s is {} ms off", (loudest as i64 - expected as i64) / 48);
        }
        // At high speed something this short falls between two pieces now and then.
        assert!(heard > 45, "{heard} clicks");
    }

    #[test]
    fn a_tone_keeps_its_pitch_and_never_clicks() {
        let tone = |at: usize| 0.5 * (at as f32 * 440. * std::f32::consts::TAU / RATE as f32).sin();
        let out = run(tone, &SPEEDS, LONG);
        let steepest = out.windows(2).map(|pair| (pair[1] - pair[0]).abs()).fold(0., f32::max);
        assert!(steepest < 0.5 * 440. * std::f32::consts::TAU / RATE as f32 * 1.1, "{steepest}");
        for second in 1..11 {
            let part = &out[second * RATE..(second + 1) * RATE];
            let waves = part.windows(2).filter(|pair| pair[0] < 0. && pair[1] >= 0.).count();
            assert!((435..=445).contains(&waves), "{waves} waves in second {second}");
            assert!(part.iter().fold(0f32, |most, s| most.max(s.abs())) > 0.45);
        }
    }

    #[test]
    fn at_normal_speed_nothing_changes() {
        let noise = |at: usize| ((at as u32).wrapping_mul(2_654_435_761) >> 16) as f32 / 65_536. - 0.5;
        let out = run(noise, &[[0., 1.]], 3.);
        assert!(out.iter().enumerate().all(|(at, sample)| (sample - noise(at)).abs() < 1e-5));
    }

    /// Through the same steps as an export: the right length, forwards, backwards and repeated.
    #[test]
    fn a_real_file_becomes_the_length_the_timeline_shows() {
        let source = tempfile::Builder::new().suffix(".wav").tempfile().unwrap();
        assert!(video::ffmpeg().args(["-f", "lavfi", "-i", "sine=frequency=300:duration=4", "-y"]).arg(source.path()).stderr(Stdio::null()).status().unwrap().success());
        let speeds = [[0., 1.], [1., 2.]];
        for (reverse, repeats, start) in [(false, 0, 0.5), (true, 0, 0.5), (false, 2, 3.)] {
            let file = bent(source.path(), start, repeats, reverse, &speeds, 2.).unwrap();
            let sound = video::ffmpeg().arg("-i").arg(file.path()).args(["-ac", "1", "-f", "f32le", "-"]).stderr(Stdio::null()).output().unwrap().stdout;
            assert_eq!(sound.len(), 2 * RATE * 4);
            let last = sound[sound.len() - 4_800 * 4..].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]).abs()).fold(0., f32::max);
            assert!(last > 0.05, "it is silent at the end ({last})");
        }
    }
}
