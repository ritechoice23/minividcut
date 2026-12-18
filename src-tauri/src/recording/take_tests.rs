use super::super::{
    fixtures::{render, tone},
    writer::{Track, Writer},
};
use super::*;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

const SMALL: Profile = Profile { width: 320, height: 180, fps: 30, megabits: 1 };
const SOFTWARE: usize = 4;

/// Encodes a flash and a tone on every whole second, as fast as the encoder allows.
fn record(folder: &Path, frames: u32, container: Container) -> (Take, Writer) {
    with_tracks(folder, frames, container, &[])
}

/// The same, with sounds kept on their own tracks beside the mix.
fn with_tracks(folder: &Path, frames: u32, container: Container, titles: &[&str]) -> (Take, Writer) {
    let tracks: Vec<Track> = titles.iter().map(|title| Track { title: (*title).into() }).collect();
    let mut take = Take::create(folder, "Fixture", container, SMALL, "libx264").unwrap();
    take.tracks = tracks.len();
    let writer = Writer::start(&take.folder, &SMALL, SOFTWARE, &tracks).unwrap();
    assert_eq!(writer.tracks(), tracks.len());
    for tick in 0..frames {
        let mut frame = vec![0; 320 * 180 * 3 / 2];
        render(&mut frame, 320, 180, tick);
        while writer.waiting() > 4 {
            std::thread::sleep(Duration::from_millis(1));
        }
        let spares = tracks.iter().map(|_| tone(tick).to_vec()).collect();
        writer.push(Arc::new(frame), tone(tick).to_vec(), spares).unwrap();
    }
    (take, writer)
}

/// What each audio stream of a finished file is called, the mix first.
fn track_titles(path: &Path) -> Vec<String> {
    let data = probe(path, "stream=codec_type:stream_tags=title").expect("the file could not be read");
    data["streams"]
        .as_array()
        .expect("no streams")
        .iter()
        .filter(|stream| stream["codec_type"] == "audio")
        .map(|stream| stream["tags"]["title"].as_str().unwrap_or_default().to_string())
        .collect()
}

#[test]
fn sounds_kept_on_their_own_tracks_survive_the_join() {
    let folder = tempfile::tempdir().unwrap();
    let (take, writer) = with_tracks(folder.path(), 24, Container::Mkv, &["Mic 1", "Reference"]);
    writer.finish(Duration::from_secs(60)).unwrap();
    let saved = take.publish(Some(24)).unwrap();
    assert_eq!(saved.tracks, 2);
    // The mix stays first, so anything that reads one track still reads the mix.
    assert_eq!(track_titles(&saved.path), ["Mix", "Mic 1", "Reference"]);
}

#[test]
fn a_take_without_them_still_has_exactly_one_sound() {
    let folder = tempfile::tempdir().unwrap();
    let (take, writer) = record(folder.path(), 24, Container::Mp4);
    writer.finish(Duration::from_secs(60)).unwrap();
    let saved = take.publish(Some(24)).unwrap();
    assert_eq!(saved.tracks, 0);
    assert_eq!(track_titles(&saved.path).len(), 1);
}

#[test]
#[ignore = "requires an NVIDIA GPU supporting 8K HEVC"]
fn eight_k_hevc_saves_and_continues() {
    let folder = tempfile::tempdir().unwrap();
    let profile = Profile::new(4320, false, 30, "high").unwrap();
    let frame = Arc::new(vec![128; profile.width * profile.height * 3 / 2]);
    let capture = |previous| {
        let mut take = Take::create(folder.path(), "UHD", Container::Mp4, profile, "hevc_nvenc").unwrap();
        take.previous = previous;
        let writer = Writer::start(&take.folder, &profile, 5, &[]).unwrap();
        for tick in 0..12 {
            writer.push(frame.clone(), tone(tick).to_vec(), Vec::new()).unwrap();
        }
        writer.finish(Duration::from_secs(30)).unwrap();
        let saved = take.publish(Some(12)).unwrap();
        assert!(saved.note.is_none(), "{saved:?}");
        saved
    };
    let combined = capture(Some(capture(None)));
    assert_eq!((combined.width, combined.height), (7680, 4320));
    assert!((combined.duration - 0.8).abs() < 0.001);
}

fn decode(path: &Path, args: &[&str]) -> Vec<u8> {
    let output = command("ffmpeg").args(["-nostdin", "-v", "error", "-xerror", "-i"]).arg(path).args(args).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    output.stdout
}

/// How many pictures are identical to the one before them, out of how many there are.
///
/// The recorder composes only the last tick of a catch-up batch and repeats the previous
/// picture for the rest, which keeps sound and picture level but costs a one-frame flash
/// whenever a flash lands on a repeat. A healthy take repeats almost nothing: the fixture
/// moves a stripe and counts frames in the top rows, so consecutive pictures differ.
pub(in super::super) fn repeats(path: &Path) -> (usize, usize) {
    // Large enough that the moving stripe and the frame counter survive the scale.
    let raw = decode(path, &["-map", "0:v", "-vf", "fps=30,scale=256:144,format=gray", "-f", "rawvideo", "-"]);
    let frames: Vec<&[u8]> = raw.chunks_exact(256 * 144).collect();
    (frames.windows(2).filter(|pair| pair[0] == pair[1]).count(), frames.len())
}

/// What the flash detector actually saw: the brightest frame, and how many frames clear
/// each threshold. A flash that is present but too dim to count reads nothing like one
/// that never reached the file, and only this tells the two apart.
pub(in super::super) fn luma(path: &Path) -> (u32, usize, usize, usize) {
    let raw = decode(path, &["-map", "0:v", "-vf", "fps=30,scale=64:36,format=gray", "-f", "rawvideo", "-"]);
    let levels: Vec<u32> = raw.chunks_exact(64 * 36).map(|f| f.iter().map(|&y| u32::from(y)).sum::<u32>() / (64 * 36)).collect();
    let over = |limit: u32| levels.iter().filter(|&&level| level > limit).count();
    (levels.iter().copied().max().unwrap_or(0), over(150), over(100), over(80))
}

/// Seconds at which flashes are seen and tones are heard.
pub(in super::super) fn markers(path: &Path, fps: f64) -> (Vec<f64>, Vec<f64>) {
    // Frames and samples keep their own timestamps, so gaps cannot hide.
    let frames = decode(path, &["-map", "0:v", "-vf", "fps=30,scale=64:36,format=gray", "-f", "rawvideo", "-"]);
    let levels: Vec<_> = frames.chunks_exact(64 * 36).map(|f| f.iter().map(|&y| u32::from(y)).sum::<u32>() / (64 * 36)).collect();
    let flash = |index: usize| levels[index] > 150 && (index == 0 || levels[index - 1] <= 150);
    let seen = (0..levels.len()).filter(|&index| flash(index)).map(|index| index as f64 / fps).collect();
    let sound = decode(path, &["-map", "0:a", "-af", "aresample=async=1:first_pts=0", "-f", "s16le", "-ac", "1", "-ar", "48000", "-"]);
    let mut heard: Vec<f64> = Vec::new();
    for (index, sample) in sound.chunks_exact(2).enumerate() {
        let time = index as f64 / 48_000.0;
        let loud = i16::from_le_bytes([sample[0], sample[1]]).unsigned_abs() > 3000;
        if loud && heard.last().is_none_or(|last| time - last > 0.3) {
            heard.push(time);
        }
    }
    (seen, heard)
}

fn assert_aligned(path: &Path, seconds: usize) {
    let (seen, heard) = markers(path, 30.0);
    assert_eq!((seen.len(), heard.len()), (seconds, seconds), "{seen:?} {heard:?}");
    for (index, (flash, click)) in seen.iter().zip(&heard).enumerate() {
        assert!((flash - index as f64).abs() < 0.001, "flash {index} at {flash}");
        assert!((flash - click).abs() < 0.002, "second {index}: {flash} and {click}");
    }
}

#[test]
fn joined_takes_keep_every_frame_and_stay_in_sync() {
    let folder = tempfile::tempdir().unwrap();
    for container in [Container::Mp4, Container::Mkv] {
        let (take, writer) = record(folder.path(), 30 * 30 + 7, container);
        writer.finish(Duration::from_secs(30)).unwrap();
        let working = take.folder.clone();
        assert_eq!(parts(&working).len(), 8);
        let saved = take.publish(Some(907)).unwrap();
        assert!(saved.note.is_none() && !working.exists());
        assert!((saved.duration - 907.0 / 30.0).abs() < 0.001);
        assert_aligned(&saved.path, 31);
    }
}

#[test]
fn an_existing_recording_is_never_replaced() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("Fixture.mp4"), "mine").unwrap();
    for expected in ["Fixture (2)", "Fixture (3)"] {
        let (take, writer) = record(folder.path(), 30, Container::Mp4);
        writer.finish(Duration::from_secs(30)).unwrap();
        assert_eq!(take.publish(None).unwrap().name, expected);
    }
    assert_eq!(fs::read_to_string(folder.path().join("Fixture.mp4")).unwrap(), "mine");
}

#[test]
fn a_killed_encoder_loses_only_its_last_moments() {
    let folder = tempfile::tempdir().unwrap();
    for (frames, container) in [(310, Container::Mp4), (475, Container::Mkv)] {
        let (take, writer) = record(folder.path(), frames, container);
        std::thread::sleep(Duration::from_millis(300));
        writer.abort();
        drop(take);
        let found = unfinished(&[folder.path().into()]);
        assert_eq!(found.len(), 1);
        assert!(found[0].seconds >= u64::from(frames) / 30 - 8, "{found:?}");
        let saved = Take::open(&found[0].folder).unwrap().publish(None).unwrap();
        eprintln!("{frames} frames sent, {:.2} s recovered", saved.duration);
        assert!(saved.duration > f64::from(frames) / 30.0 - 4.5);
        assert_aligned(&saved.path, saved.duration.ceil() as usize);
        assert!(unfinished(&[folder.path().into()]).is_empty());
    }
}

#[test]
fn a_torn_last_part_is_left_out_and_the_rest_survives_retries() {
    let folder = tempfile::tempdir().unwrap();
    let (take, writer) = record(folder.path(), 270, Container::Mp4);
    writer.finish(Duration::from_secs(30)).unwrap();
    let working = take.folder.clone();
    std::fs::OpenOptions::new().write(true).open(working.join("part-00002.mkv")).unwrap().set_len(64).unwrap();
    drop(take);
    // A damaged journal hides the take instead of guessing, and deletes nothing.
    let journal = fs::read(working.join(JOURNAL)).unwrap();
    for bad in ["{}".to_string(), String::from_utf8_lossy(&journal).replace("Fixture", "..\\\\..\\\\escape")] {
        fs::write(working.join(JOURNAL), bad).unwrap();
        assert!(unfinished(&[folder.path().into()]).is_empty());
        assert_eq!(parts(&working).len(), 3);
    }
    fs::write(working.join(JOURNAL), journal).unwrap();
    let saved = Take::open(&working).unwrap().publish(None).unwrap();
    assert!((saved.duration - 8.0).abs() < 0.001 && saved.note.is_some());
    assert_aligned(&saved.path, 8);
}

#[test]
fn a_take_in_use_cannot_be_recovered_or_listed() {
    let folder = tempfile::tempdir().unwrap();
    let (take, writer) = record(folder.path(), 60, Container::Mp4);
    assert!(unfinished(&[folder.path().into()]).is_empty());
    assert!(Take::open(&take.folder).is_err());
    writer.abort();
    let working = take.folder.clone();
    fs::write(working.join("notes.txt"), "not ours").unwrap();
    take.discard();
    assert_eq!(fs::read_dir(&working).unwrap().count(), 1);
}

#[test]
fn a_stuck_encoder_is_reported_within_the_limit() {
    let folder = tempfile::tempdir().unwrap();
    let take = Take::create(folder.path(), "Stuck", Container::Mp4, SMALL, "libx264").unwrap();
    // Opening the parts folder as a file path makes FFmpeg fail while frames queue.
    fs::create_dir(take.folder.join("part-00000.mkv")).unwrap();
    let writer = Writer::start(&take.folder, &SMALL, SOFTWARE, &[]).unwrap();
    let start = Instant::now();
    let error = loop {
        if let Err(error) = writer.push(Arc::new(vec![16; 320 * 180 * 3 / 2]), vec![0; 6400], Vec::new()) {
            break error;
        }
        assert!(start.elapsed() < Duration::from_secs(10));
    };
    eprintln!("{error} after {:?}", start.elapsed());
    assert!(start.elapsed() < Duration::from_secs(6));
}

#[test]
fn names_folders_and_space_are_checked() {
    assert_eq!(file_name("Episode: 8/9?"), "Episode_ 8_9_");
    assert_eq!(file_name(" .. "), "Recording");
    assert_eq!(file_name("con.notes"), "_con.notes");
    assert!(prepare_folder(Path::new("relative")).is_err());
    let free = free_space(&std::env::temp_dir().join("missing").join("deeper")).unwrap();
    assert!(free > 0);
    assert_eq!(seconds_left(RESERVE, 0, &SMALL), 0);
    let hour = SMALL.bytes_per_second() * 3600;
    assert_eq!(seconds_left(RESERVE + hour * 2, 0, &SMALL), 3600);
}

#[test]
fn continuation_preserves_original_and_offsets_marks() {
    let folder = tempfile::tempdir().unwrap();
    for container in [Container::Mp4, Container::Mkv] {
        let (first, writer) = record(folder.path(), 60, container);
        keep_marks(&first.folder, &[0.5]).unwrap();
        writer.finish(Duration::from_secs(30)).unwrap();
        let original = first.publish(Some(60)).unwrap();
        let bytes = fs::read(&original.path).unwrap();
        let (mut next, writer) = record(folder.path(), 90, container);
        keep_marks(&next.folder, &[1.25]).unwrap();
        writer.finish(Duration::from_secs(30)).unwrap();
        next.previous = Some(original.clone());
        let combined = next.publish(Some(90)).unwrap();
        assert_eq!(combined.duration, 5.0, "{:?}", combined.note);
        assert_eq!(combined.marks, [0.5, 3.25]);
        assert_ne!(combined.path, original.path);
        assert_eq!(fs::read(original.path).unwrap(), bytes);
        let (video, audio) = markers(&combined.path, 30.0);
        assert_eq!((video.len(), audio.len()), (5,5));
        for (a,b) in video.iter().zip(audio) { assert!((a-b).abs() < 0.05, "{a} {b}"); }
    }
}
