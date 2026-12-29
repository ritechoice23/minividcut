//! A take on disk: numbered parts while recording, then one verified file. Anything
//! that goes wrong in between leaves the parts behind so they can be recovered.
use super::writer::{replace, Container, Profile, PART};
use crate::video::command;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
};

const JOURNAL: &str = "take.json";
const LOCK: &str = "take.lock";
const MARKS: &str = "marks.json";
const PREFIX: &str = ".minividcut-take-";
const VERSION: u32 = 1;

/// Everything recovery needs. It names no device and no captured window.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Journal {
    version: u32,
    pub id: String,
    pub name: String,
    pub container: Container,
    pub profile: Profile,
    pub encoder: String,
    /// Seconds since 1970.
    pub started: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Saved {
    pub path: PathBuf,
    pub name: String,
    pub duration: f64,
    pub fps: u32,
    pub bytes: u64,
    pub width: usize,
    pub height: usize,
    /// Set when the take ended early or lost its last moments.
    pub note: Option<String>,
    /// Seconds into the file that were marked while recording.
    pub marks: Vec<f64>,
    /// Extra audio tracks beside the mix. Continuing needs the same ones in both files.
    pub tracks: usize,
    /// Device ID and label at the start of the take, in file order after the mix.
    /// Recovery has no live source IDs.
    pub track_sources: Vec<(String, String)>,
}

/// A take that never became a finished file.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Unfinished {
    pub id: String,
    pub name: String,
    pub folder: PathBuf,
    pub started: u64,
    /// Seconds in complete parts. The last part may hold a little more.
    pub seconds: u64,
    pub bytes: u64,
}

pub(super) struct Take {
    pub folder: PathBuf,
    pub journal: Journal,
    pub previous: Option<Saved>,
    /// Extra audio tracks the writer opened for this take.
    pub tracks: usize,
    /// Held while this app is using the take, so a second one leaves it alone.
    _lock: File,
}

fn hold(folder: &Path) -> std::io::Result<File> {
    super::platform::disk::lock(&folder.join(LOCK))
}

/// A file name Windows accepts, from whatever the person typed.
pub(super) fn file_name(name: &str) -> String {
    let clean: String = name
        .trim()
        .chars()
        .take(80)
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let device = clean.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let numbered = device.len() == 4 && (device.starts_with("COM") || device.starts_with("LPT"));
    if clean.is_empty() {
        "Recording".into()
    } else if numbered || ["CON", "PRN", "AUX", "NUL"].contains(&device.as_str()) {
        format!("_{clean}")
    } else {
        clean.into()
    }
}

/// Checks that files can really be made in `folder`, creating it first.
pub(super) fn prepare_folder(folder: &Path) -> Result<(), String> {
    if !folder.is_absolute() {
        return Err("Choose a folder on this computer.".into());
    }
    fs::create_dir_all(folder)
        .and_then(|()| tempfile::tempfile_in(folder).map(drop))
        .map_err(|_| "MiniVidCut can’t save to that folder. Choose another one.".into())
}

pub(super) use super::platform::disk::free_space;

const RESERVE: u64 = 500_000_000;

/// Seconds that still fit when the parts and the finished file exist side by side.
pub(super) fn seconds_left(free: u64, written: u64, profile: &Profile) -> u64 {
    free.saturating_sub(RESERVE).saturating_sub(written) / 2 / profile.bytes_per_second()
}

impl Take {
    pub fn create(folder: &Path, name: &str, container: Container, profile: Profile, encoder: &str) -> Result<Self, String> {
        prepare_folder(folder)?;
        let id = format!("{:016x}", getrandom::u64().map_err(|error| error.to_string())?);
        let path = folder.join(format!("{PREFIX}{id}"));
        let started = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_secs());
        let journal = Journal { version: VERSION, id, name: file_name(name), container, profile, encoder: encoder.into(), started };
        let make = || {
            fs::create_dir(&path)?;
            let lock = hold(&path)?;
            replace(&path.join(JOURNAL), &serde_json::to_vec_pretty(&journal)?)?;
            Ok::<_, std::io::Error>(lock)
        };
        let lock = make().map_err(|_| "MiniVidCut can’t save to that folder. Choose another one.".to_string())?;
        Ok(Self { folder: path, journal, previous: None, tracks: 0, _lock: lock })
    }

    /// Opens a take left behind earlier. Fails while another window is still using it.
    pub fn open(folder: &Path) -> Result<Self, String> {
        let journal = read(folder).ok_or("This recording can’t be read.")?;
        let lock = hold(folder).map_err(|_| "This recording is still in use.".to_string())?;
        Ok(Self { folder: folder.into(), journal, previous: None, tracks: 0, _lock: lock })
    }

    /// Size of everything written so far.
    pub fn bytes(&self) -> u64 {
        parts(&self.folder).iter().filter_map(|path| fs::metadata(path).ok()).map(|data| data.len()).sum()
    }

    /// Removes only files this app made, then the folder if nothing else is in it.
    pub fn discard(self) {
        let Self { folder, _lock, .. } = self;
        drop(_lock);
        let ours = |name: &str| {
            [JOURNAL, LOCK, MARKS, "closed.csv", "join.txt"].contains(&name)
                || (name.starts_with("part-") && name.ends_with(".mkv"))
                || name.starts_with("salvaged-")
                || name.starts_with("finished.")
        };
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            if entry.file_name().to_str().is_some_and(ours) {
                let _ = fs::remove_file(entry.path());
            }
        }
        let _ = fs::remove_dir(folder);
    }

    /// True when none of its parts holds a picture that plays.
    fn empty(&self) -> bool {
        parts(&self.folder).iter().all(|path| inspect(path).or_else(|| salvage(path)).is_none_or(|part| part.frames == 0))
    }

    /// Joins every usable part into one file inside the take's folder and checks it plays.
    /// Returns the file, its frame count, whether any part was damaged, and a note about
    /// frames that could not be recovered.
    fn join_parts(&self, expected: Option<u64>) -> Result<(PathBuf, u64, bool, Option<String>), String> {
        let Journal { container, profile, .. } = self.journal.clone();
        let mut segments = Vec::new();
        let mut damaged = false;
        for path in parts(&self.folder) {
            match inspect(&path).or_else(|| salvage(&path).inspect(|_| damaged = true)) {
                Some(segment) => segments.push(segment),
                None => damaged = true,
            }
        }
        let frames: u64 = segments.iter().map(|segment| segment.frames).sum();
        if frames == 0 {
            return Err("Nothing in this recording can be played.".into());
        }
        let duration = frames as f64 / f64::from(profile.fps);
        let finished = self.folder.join(format!("finished.{}", container.extension()));
        join(&self.folder, &segments, &finished, container, &profile)?;
        verify(&finished, &profile, frames, &segments)?;
        let note = match expected {
            Some(count) if count > frames => Some(format!("Saved through {:.2} s. {:.2} s of video could not be recovered.", duration, (count - frames) as f64 / f64::from(profile.fps))),
            None if damaged => Some("Recovered the playable portions of this recording.".into()),
            _ => None,
        };
        Ok((finished, frames, damaged, note))
    }

    /// Joins and checks what this take holds, but keeps the take, so that it can be joined to
    /// the parts that follow when the recording ends. Used when a recording moves to a new
    /// encoder and the old part is closed in the background.
    pub fn seal(self, expected: u64) -> Result<Sealed, String> {
        let (file, frames, ..) = self.join_parts(Some(expected))?;
        Ok(Sealed { take: self, file, frames, expected })
    }

    /// Joins every usable part, checks the result plays and only then publishes it.
    /// The parts stay on disk if any step fails.
    pub fn publish(self, expected: Option<u64>) -> Result<Saved, String> {
        self.publish_after(expected, Vec::new())
    }

    /// The same, joining the parts of `earlier` (in order) in front of this one, so a recording
    /// that moved to a new encoder comes out as one file. Their takes are removed with this one.
    pub fn publish_after(self, expected: Option<u64>, mut earlier: Vec<Sealed>) -> Result<Saved, String> {
        let Journal { name, container, profile, .. } = self.journal.clone();
        let tracks = self.tracks;
        // An encoder that died before its first frame leaves nothing here. The recording is then
        // what came before it, and the last of that takes this part's place.
        let mut instead = None;
        let (finished, frames, damaged, own_note) = match self.join_parts(expected) {
            Err(_) if !earlier.is_empty() && self.empty() => {
                let last = earlier.pop().ok_or("Nothing in this recording can be played.")?;
                let parts = (last.file.clone(), last.frames, true, None);
                instead = Some(last);
                parts
            }
            own => own?,
        };
        let fps = f64::from(profile.fps);
        let mut duration = frames as f64 / fps;
        let folder = self.folder.parent().ok_or("This recording has no folder.")?.to_path_buf();
        let mut note = own_note;
        if !earlier.is_empty() || instead.is_some() {
            let own = if instead.is_some() { 0 } else { frames };
            let lost: u64 = earlier.iter().chain(&instead).map(|part| part.expected.saturating_sub(part.frames)).sum::<u64>()
                + expected.map_or(0, |count| count.saturating_sub(own));
            note = (lost > 0).then(|| format!("About {:.1} s of video could not be recovered where the encoder stopped.", lost as f64 / fps))
                .or_else(|| damaged.then(|| "Recovered the playable portions of this recording.".into()));
        }
        let mut marks: Vec<_> = marks(&self.folder).into_iter().filter(|&at| at <= duration).collect();
        let mut output = finished.clone();
        let mut name = name;
        let mut joined = false;
        // What comes before this part, in order: a recording being continued, then the parts
        // closed behind this one.
        let mut before: Vec<(PathBuf, f64)> = Vec::new();
        let mut leading_marks = Vec::new();
        if let Some(previous) = &self.previous {
            before.push((previous.path.clone(), previous.duration));
            leading_marks = previous.marks.clone();
        }
        before.extend(earlier.iter().map(|part| (part.file.clone(), part.frames as f64 / fps)));
        if !before.is_empty() {
            let checked = self.previous.as_ref().map_or(Ok(()), |previous| {
                let prior = fs::symlink_metadata(&previous.path).map_err(|_| "The previous file is no longer available.".to_string())?;
                if !prior.is_file() || prior.len() != previous.bytes || previous.path.extension() != finished.extension()
                    || (previous.width, previous.height, previous.fps) != (profile.width, profile.height, profile.fps) {
                    return Err("The previous recording or its format changed.".to_string());
                }
                Ok(())
            });
            match checked.and_then(|()| append_all(&before, &finished, &profile, frames)) {
                Ok(combined) => {
                    let lead: f64 = before.iter().map(|(_, length)| length).sum();
                    marks = leading_marks.into_iter().chain(marks.iter().map(|at| at + lead)).collect();
                    duration += lead;
                    if self.previous.is_some() {
                        name = format!("{} - continued", name.trim_end_matches(" - continued"));
                    }
                    output = combined;
                    joined = true;
                }
                Err(error) => note = Some(format!("Saved the new part separately. {error} {}", note.unwrap_or_default())),
            }
        }
        let extension = container.extension();
        if !joined && !earlier.is_empty() {
            // Joining failed, so every part is kept as a file of its own rather than lost.
            let count = earlier.len() + 1;
            for (index, part) in earlier.iter().enumerate() {
                claim(&part.file, &folder, &format!("{name} - part {}", index + 1), extension)?;
            }
            name = format!("{name} - part {count}");
        }
        let bytes = fs::metadata(&output).map_err(|error| error.to_string())?.len();
        let path = claim(&output, &folder, &name, extension)?;
        let name = path.file_stem().map_or(name, |stem| stem.to_string_lossy().into_owned());
        self.discard();
        for part in earlier.into_iter().chain(instead) {
            part.take.discard();
        }
        Ok(Saved { path, name, duration, fps: profile.fps, bytes, width: profile.width, height: profile.height, note, marks, tracks, track_sources: Vec::new() })
    }
}

/// One part of a recording that was closed while the recording carried on. Its take stays
/// until the recording is saved, because its file is still wanted.
pub(super) struct Sealed {
    take: Take,
    file: PathBuf,
    /// Frames the file holds.
    pub frames: u64,
    /// Frames the part was sent. Fewer in the file means the encoder lost some when it stopped.
    pub expected: u64,
}

impl Sealed {
    /// Removes a part whose recording was canceled.
    pub fn discard(self) {
        self.take.discard();
    }
}

/// Kept beside the parts, so marks survive a crash too.
pub(super) fn keep_marks(folder: &Path, marks: &[f64]) -> std::io::Result<()> {
    replace(&folder.join(MARKS), &serde_json::to_vec(marks)?)
}

fn marks(folder: &Path) -> Vec<f64> {
    let read = || serde_json::from_reader(std::io::Read::take(File::open(folder.join(MARKS)).ok()?, 65_536)).ok();
    let marks: Vec<f64> = read().unwrap_or_default();
    marks.into_iter().filter(|at| at.is_finite() && *at >= 0.0).collect()
}

fn read(folder: &Path) -> Option<Journal> {
    let name = folder.file_name()?.to_str()?;
    let file = File::open(folder.join(JOURNAL)).ok()?;
    let journal: Journal = serde_json::from_reader(std::io::Read::take(file, 65_536)).ok()?;
    // The journal is only trusted to describe the folder it sits in.
    let valid = journal.version == VERSION
        && name.strip_prefix(PREFIX) == Some(&journal.id)
        && journal.name == file_name(&journal.name)
        && [30, 60].contains(&journal.profile.fps)
        && [journal.profile.width, journal.profile.height].iter().all(|size| size % 2 == 0 && (2..=7680).contains(size));
    valid.then_some(journal)
}

/// Looks for takes nobody is writing in the given save folders.
pub(super) fn unfinished(folders: &[PathBuf]) -> Vec<Unfinished> {
    let mut found: Vec<Unfinished> = Vec::new();
    for entry in folders.iter().filter_map(|folder| fs::read_dir(folder).ok()).flatten().flatten() {
        let folder = entry.path();
        // `file_type` does not follow links, so a planted link is never opened.
        let real = entry.file_type().is_ok_and(|kind| kind.is_dir() && !kind.is_symlink());
        if !real || !entry.file_name().to_string_lossy().starts_with(PREFIX) {
            continue;
        }
        let Ok(take) = Take::open(&folder) else { continue };
        let files = parts(&folder);
        if files.is_empty() {
            take.discard();
            continue;
        }
        let closed = files.len() as u64 - 1;
        let (id, name) = (take.journal.id.clone(), take.journal.name.clone());
        found.push(Unfinished { id, name, started: take.journal.started, seconds: closed * u64::from(PART), bytes: take.bytes(), folder });
    }
    found.sort_by_key(|take| std::cmp::Reverse(take.started));
    found.dedup_by(|a, b| a.id == b.id);
    found
}

fn parts(folder: &Path) -> Vec<PathBuf> {
    (0..)
        .map(|index| folder.join(format!("part-{index:05}.mkv")))
        .take_while(|path| fs::symlink_metadata(path).is_ok_and(|data| data.is_file()))
        .collect()
}

struct Segment {
    file: String,
    start: f64,
    frames: u64,
}

fn probe(path: &Path, entries: &str) -> Option<serde_json::Value> {
    let output = command("ffprobe")
        .args(["-v", "error", "-protocol_whitelist", "file", "-count_packets", "-show_entries", entries, "-of", "json", "-i"])
        .arg(path)
        .output()
        .ok()?;
    output.status.success().then(|| serde_json::from_slice(&output.stdout).ok()).flatten()
}

fn number(value: &serde_json::Value) -> Option<f64> {
    value.as_f64().or_else(|| value.as_str()?.parse().ok())
}

/// Reads a part that closed cleanly. Torn parts have no duration.
fn inspect(path: &Path) -> Option<Segment> {
    let data = probe(path, "format=start_time,duration:stream=codec_type,nb_read_packets")?;
    number(&data["format"]["duration"])?;
    let streams = data["streams"].as_array()?;
    let count = |kind: &str| {
        let stream = streams.iter().find(|stream| stream["codec_type"] == kind)?;
        number(&stream["nb_read_packets"]).map(|count| count as u64)
    };
    let frames = count("video").filter(|&frames| frames > 0)?;
    count("audio")?;
    let start = number(&data["format"]["start_time"])?;
    Some(Segment { file: path.file_name()?.to_str()?.into(), start, frames })
}

/// Copies whatever is readable out of a part that was being written when things stopped.
fn salvage(path: &Path) -> Option<Segment> {
    let name = format!("salvaged-{}", path.file_name()?.to_str()?);
    let target = path.with_file_name(&name);
    let _ = fs::remove_file(&target);
    command("ffmpeg")
        .args(["-nostdin", "-v", "error", "-n", "-copyts", "-protocol_whitelist", "file", "-i"])
        .arg(path)
        .args(["-map", "0", "-c", "copy"])
        .arg(&target)
        .output()
        .ok()?;
    inspect(&target)
}

fn join(folder: &Path, segments: &[Segment], target: &Path, container: Container, profile: &Profile) -> Result<(), String> {
    let mut list = String::from("ffconcat version 1.0\n");
    for (index, segment) in segments.iter().enumerate() {
        list.push_str(&format!("file '{}'\n", segment.file));
        if let Some(next) = segments.get(index + 1) {
            // Start to start, because sound and pictures never end at the same instant.
            list.push_str(&format!("duration {:.6}\n", next.start - segment.start));
        }
    }
    fs::write(folder.join("join.txt"), list).map_err(|error| format!("Could not finish the recording: {error}"))?;
    let _ = fs::remove_file(target);
    let mut cmd = command("ffmpeg");
    cmd.current_dir(folder)
        .args(["-nostdin", "-v", "error", "-n", "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "join.txt"])
        // Every audio stream, so tracks kept beside the mix survive the join.
        .args(["-map", "0:v:0", "-map", "0:a", "-c", "copy"]);
    if segments[0].file == "part-00000.mkv" {
        // Parts store whole milliseconds. Put frames and AAC blocks back on their exact
        // grids, with the encoder's one silent lead-in block before the first frame.
        let frame = 15_360 / profile.fps;
        let video = format!("setts=time_base=1/15360:prescale=1:ts=round((TS-STARTPTS)/{frame})*{frame}:duration={frame}");
        let audio = "setts=time_base=1/48000:prescale=1:ts=(round(TS/1024)-1)*1024";
        cmd.args(["-bsf:v", &video, "-bsf:a", audio, "-avoid_negative_ts", "disabled"]);
    }
    if container == Container::Mp4 {
        cmd.args(["-video_track_timescale", "15360", "-tag:v", if profile.hevc() { "hvc1" } else { "avc1" }]);
    }
    let output = cmd.arg(target).output().map_err(|error| crate::video::launch_error("ffmpeg", error))?;
    if output.status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&output.stderr);
    if text.contains("No space left") {
        return Err("The disk is full. Free some space, then recover the recording.".into());
    }
    Err(format!("Could not finish the recording: {}", text.lines().last().unwrap_or("unknown error")))
}

/// Confirms the streams and length, then decodes the start, the end and some joins.
fn verify(path: &Path, profile: &Profile, frames: u64, segments: &[Segment]) -> Result<(), String> {
    let broken = |why: &str| Err(format!("The finished recording did not pass its check ({why}). Nothing was lost."));
    let Some(data) = probe(path, "format=duration:stream=codec_type,codec_name,width,height,nb_read_packets") else {
        return broken("unreadable");
    };
    let empty = Vec::new();
    let streams = data["streams"].as_array().unwrap_or(&empty);
    let Some(video) = streams.iter().find(|stream| stream["codec_type"] == "video") else { return broken("no picture") };
    if video["codec_name"] != (if profile.hevc() { "hevc" } else { "h264" }) || video["width"] != profile.width || video["height"] != profile.height {
        return broken("picture format");
    }
    if number(&video["nb_read_packets"]) != Some(frames as f64) {
        return broken("missing frames");
    }
    if !streams.iter().any(|stream| stream["codec_name"] == "aac") {
        return broken("no sound");
    }
    let duration = frames as f64 / f64::from(profile.fps);
    if number(&data["format"]["duration"]).is_none_or(|length| (length - duration).abs() > 0.5) {
        return broken("length");
    }
    let mut points = vec![0.0, (duration - 2.0).max(0.0)];
    let origin = segments.first().map_or(0.0, |segment| segment.start);
    points.extend(segments.iter().skip(1).step_by((segments.len() / 4).max(1)).map(|segment| segment.start - origin - 0.5));
    for point in points {
        let decoded = command("ffmpeg")
            .args(["-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file", "-ss", &format!("{:.3}", point.max(0.0)), "-i"])
            .arg(path)
            .args(["-t", "1.5", "-map", "0:v", "-map", "0:a", "-f", "null", "-"])
            .output();
        if !decoded.is_ok_and(|output| output.status.success()) {
            return broken("playback");
        }
    }
    Ok(())
}

// Stage only native-owned paths under fixed names. The originals stay intact even
// if the writer, validation, or final rename fails. `before` is every file that comes in
// front of `next`, in order, with how long each lasts.
fn append_all(before: &[(PathBuf, f64)], next: &Path, profile: &Profile, frames: u64) -> Result<PathBuf, String> {
    let folder = next.parent().ok_or("Missing take directory.")?;
    let stage = tempfile::tempdir_in(folder).map_err(|e| e.to_string())?;
    let ext = next.extension().and_then(|s| s.to_str()).ok_or("Missing extension.")?;
    let mut list = String::new();
    let mut joins = Vec::new();
    let mut start = 0.0;
    let mut prior_frames = 0;
    for (index, (source, length)) in before.iter().enumerate() {
        let meta = fs::symlink_metadata(source).map_err(|_| "A previous part is no longer available.")?;
        if !meta.is_file() || source.extension() != next.extension() {
            return Err("A previous part or its format changed.".into());
        }
        let link = stage.path().join(format!("part{index}.{ext}"));
        if fs::hard_link(source, &link).is_err() {
            fs::copy(source, &link).map_err(|e| e.to_string())?;
        }
        list.push_str(&format!("file 'part{index}.{ext}'\nduration {length:.9}\n"));
        let part_frames = (length * f64::from(profile.fps)).round() as u64;
        joins.push(Segment { file: String::new(), start, frames: part_frames });
        start += length;
        prior_frames += part_frames;
    }
    let last = stage.path().join(format!("last.{ext}"));
    if fs::hard_link(next, &last).is_err() {
        fs::copy(next, &last).map_err(|e| e.to_string())?;
    }
    list.push_str(&format!("file 'last.{ext}'\n"));
    joins.push(Segment { file: String::new(), start, frames });
    fs::write(stage.path().join("parts.txt"), list).map_err(|e| e.to_string())?;
    let target = folder.join(format!("finished.combined.{ext}"));
    let _ = fs::remove_file(&target);
    let result = command("ffmpeg").current_dir(stage.path())
        .args(["-nostdin", "-v", "error", "-n", "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "parts.txt",
               "-map", "0:v:0", "-map", "0:a", "-c", "copy", "-avoid_negative_ts", "disabled"])
        .arg(&target).output().map_err(|e| e.to_string())?;
    if !result.status.success() { return Err("The recordings could not be joined.".into()); }
    verify(&target, profile, prior_frames + frames, &joins)?;
    Ok(target)
}

/// Moves the file next to the others under the first free name. Never overwrites.
fn claim(file: &Path, folder: &Path, name: &str, extension: &str) -> Result<PathBuf, String> {
    for copy in 1..10_000 {
        let name = if copy == 1 { format!("{name}.{extension}") } else { format!("{name} ({copy}).{extension}") };
        let path = folder.join(name);
        if super::platform::disk::claim(file,&path)? { return Ok(path); }
    }
    Err("Too many recordings have this name.".into())
}

#[cfg(test)]
#[path = "take_tests.rs"]
pub(super) mod tests;
