//! Lets an upload start while the video is still being made.
//!
//! The exporter writes a clip to disk and the uploader reads it a piece at a
//! time. They meet here: the exporter says how far it has got and when it is
//! done (or gave up), and the uploader sends whatever is complete and waits for
//! the rest. Only files that are written front to back and never changed
//! afterwards can be shared this way; the exporter writes those as fragmented
//! MP4 for exactly this reason.

use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, AtomicU8, Ordering},
        Arc, Mutex,
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    /// Still being written.
    Writing,
    Done,
    /// The export failed, so the file will never be complete.
    Failed,
    /// The person canceled this clip.
    Canceled,
    /// The exporter started the file over (another encoder took its place), so
    /// what was read so far no longer matches what is on disk.
    Restarted,
}

pub struct Growth {
    path: PathBuf,
    phase: AtomicU8,
    final_len: AtomicU64,
    /// How much of the encode is done, in millionths.
    fraction: AtomicU64,
    /// Kept open once the upload starts reading. The exporter renames the file
    /// to its final name when it finishes; an open handle follows the rename, so
    /// the upload carries on without noticing.
    reader: Mutex<Option<File>>,
    /// The name the finished file was saved under.
    saved: Mutex<Option<PathBuf>>,
}

impl Growth {
    pub fn new(path: impl Into<PathBuf>) -> Arc<Self> {
        Arc::new(Self {
            path: path.into(),
            phase: AtomicU8::new(0),
            final_len: AtomicU64::new(0),
            fraction: AtomicU64::new(0),
            reader: Mutex::new(None),
            saved: Mutex::new(None),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn phase(&self) -> Phase {
        match self.phase.load(Ordering::SeqCst) {
            0 => Phase::Writing,
            1 => Phase::Done,
            2 => Phase::Failed,
            3 => Phase::Canceled,
            _ => Phase::Restarted,
        }
    }

    fn set(&self, phase: u8) {
        // The first ending wins: a canceled clip stays canceled even if it also errors.
        let _ = self.phase.compare_exchange(0, phase, Ordering::SeqCst, Ordering::SeqCst);
    }

    /// The file is complete and is exactly `len` bytes.
    pub fn finish(&self, len: u64) {
        self.final_len.store(len, Ordering::SeqCst);
        self.set(1);
    }
    /// The file is complete and has been saved under its real name.
    pub fn finish_as(&self, len: u64, saved: &Path) {
        if let Ok(mut name) = self.saved.lock() {
            *name = Some(saved.to_path_buf());
        }
        self.finish(len);
    }
    /// Where the finished file is, once it is there.
    pub fn saved(&self) -> Option<PathBuf> {
        self.final_len()?;
        self.saved.lock().ok()?.clone()
    }
    pub fn fail(&self) {
        self.set(2);
    }
    pub fn cancel(&self) {
        self.set(3);
    }
    pub fn restart(&self) {
        self.set(4);
    }

    pub fn set_fraction(&self, fraction: f64) {
        self.fraction.store((fraction.clamp(0.0, 1.0) * 1_000_000.0) as u64, Ordering::Relaxed);
    }
    pub fn fraction(&self) -> f64 {
        self.fraction.load(Ordering::Relaxed) as f64 / 1_000_000.0
    }

    /// The full size, once the file is complete.
    pub fn final_len(&self) -> Option<u64> {
        (self.phase() == Phase::Done).then(|| self.final_len.load(Ordering::SeqCst))
    }

    /// Reads `len` bytes from `offset`.
    pub fn read(&self, offset: u64, len: u64) -> Result<Vec<u8>, String> {
        let mut reader = self.reader.lock().map_err(|error| error.to_string())?;
        if reader.is_none() {
            // An upload that starts reading late finds the file under its final name.
            let file = File::open(&self.path).or_else(|error| self.saved().map_or(Err(error), File::open));
            *reader = Some(file.map_err(|_| "The clip being made can’t be read.".to_string())?);
        }
        let file = reader.as_mut().expect("the reader was just opened");
        file.seek(SeekFrom::Start(offset)).map_err(|error| error.to_string())?;
        let mut data = vec![0u8; len as usize];
        file.read_exact(&mut data)
            .map_err(|_| "The clip being made ended sooner than expected.".to_string())?;
        Ok(data)
    }

    /// How many bytes are on disk right now.
    pub fn on_disk(&self) -> u64 {
        std::fs::metadata(&self.path).map_or(0, |info| info.len())
    }
}

/// The files being shared, by the id the exporter announced them with.
#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, Arc<Growth>>>);

impl Streams {
    pub fn insert(&self, id: String, growth: Arc<Growth>) {
        if let Ok(mut all) = self.0.lock() {
            all.insert(id, growth);
        }
    }

    pub fn get(&self, id: &str) -> Option<Arc<Growth>> {
        self.0.lock().ok()?.get(id).cloned()
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut all) = self.0.lock() {
            all.remove(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_only_complete_after_it_is_finished_and_the_first_ending_wins() {
        let growth = Growth::new("C:\\x.mp4");
        assert_eq!(growth.phase(), Phase::Writing);
        assert_eq!(growth.final_len(), None);
        growth.cancel();
        growth.fail();
        growth.finish(10);
        assert_eq!(growth.phase(), Phase::Canceled, "a canceled clip stays canceled");
        assert_eq!(growth.final_len(), None);
        let done = Growth::new("C:\\y.mp4");
        done.finish(42);
        done.fail();
        assert_eq!((done.phase(), done.final_len()), (Phase::Done, Some(42)));
    }

    #[test]
    fn progress_is_kept_between_zero_and_one() {
        let growth = Growth::new("C:\\x.mp4");
        growth.set_fraction(0.25);
        assert!((growth.fraction() - 0.25).abs() < 1e-6);
        growth.set_fraction(7.0);
        assert!((growth.fraction() - 1.0).abs() < 1e-6);
        growth.set_fraction(-3.0);
        assert_eq!(growth.fraction(), 0.0);
    }

    #[test]
    fn the_size_on_disk_follows_the_file_as_it_grows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp4");
        let growth = Growth::new(&path);
        assert_eq!(growth.on_disk(), 0, "not created yet");
        std::fs::write(&path, [0u8; 5]).unwrap();
        assert_eq!(growth.on_disk(), 5);
        let mut file = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        std::io::Write::write_all(&mut file, &[0u8; 7]).unwrap();
        assert_eq!(growth.on_disk(), 12);
    }

    #[test]
    fn reading_carries_on_after_the_file_is_renamed_to_its_final_name() {
        let dir = tempfile::tempdir().unwrap();
        let temporary = dir.path().join(".minividcut-abc.mp4");
        std::fs::write(&temporary, (0u8..20).collect::<Vec<_>>()).unwrap();
        let growth = Growth::new(&temporary);
        assert_eq!(growth.read(2, 4).unwrap(), [2, 3, 4, 5]);
        // The exporter saves the clip under its real name while the upload is still reading.
        std::fs::rename(&temporary, dir.path().join("Final.mp4")).unwrap();
        assert_eq!(growth.read(10, 5).unwrap(), [10, 11, 12, 13, 14], "the open handle follows the rename");
        assert_eq!(growth.read(0, 2).unwrap(), [0, 1], "and can go back");
        assert!(growth.read(18, 10).is_err(), "reading past the end is an error, not made-up data");
        assert!(Growth::new(dir.path().join("missing.mp4")).read(0, 1).is_err());
        // One that had not read anything yet finds it under that name.
        let late = Growth::new(&temporary);
        assert_eq!(late.saved(), None);
        late.finish_as(20, &dir.path().join("Final.mp4"));
        assert_eq!(late.read(3, 2).unwrap(), [3, 4]);
    }

    #[test]
    fn the_registry_hands_out_and_forgets_shared_files() {
        let streams = Streams::default();
        let growth = Growth::new("C:\\x.mp4");
        streams.insert("job:0".into(), growth.clone());
        assert!(Arc::ptr_eq(&streams.get("job:0").unwrap(), &growth));
        assert!(streams.get("job:1").is_none());
        streams.remove("job:0");
        assert!(streams.get("job:0").is_none());
    }
}
