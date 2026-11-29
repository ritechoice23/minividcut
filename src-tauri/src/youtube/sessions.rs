//! Remembers where each upload has got to, so one that was interrupted (the
//! connection dropped, the app was closed, the PC restarted) carries on from the
//! last byte YouTube received instead of starting again.
//!
//! YouTube's resumable upload gives every upload an address that stays usable for
//! about a week. That address is all that needs saving: the first request after
//! a restart asks YouTube how much it already has.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

type Result<T> = std::result::Result<T, String>;

const FILE: &str = "youtube-uploads.json";
/// YouTube keeps an upload address for a week; stop trusting one a little sooner.
pub const MAX_AGE: u64 = 6 * 24 * 60 * 60;
/// Old entries are dropped so the file can never grow without limit.
const MAX_ENTRIES: usize = 100;

/// Reads and rewrites the file one at a time.
static FILE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    key: String,
    session: String,
    saved_at: u64,
}

pub struct Sessions {
    file: PathBuf,
}

/// Identifies one upload: the same channel, the same file (path, size and last
/// change) and the same video details. If any of them differ, a saved address
/// must not be reused, because YouTube would receive the wrong bytes or details.
pub fn upload_key(channel: &str, path: &Path, size: u64, modified: u64, details: &str) -> String {
    let mut hash = Sha256::new();
    for part in [channel, &path.to_string_lossy(), &size.to_string(), &modified.to_string(), details] {
        hash.update(part.as_bytes());
        hash.update([0]);
    }
    hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}

impl Sessions {
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            file: dir.as_ref().join(FILE),
        }
    }

    fn read(&self) -> Vec<Entry> {
        fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn write(&self, entries: &[Entry]) -> Result<()> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir).map_err(|_| "Could not remember the upload.".to_string())?;
        }
        let data = serde_json::to_vec(entries).map_err(|error| error.to_string())?;
        let temporary = self.file.with_extension("json.tmp");
        fs::write(&temporary, data)
            .and_then(|_| fs::rename(&temporary, &self.file))
            .map_err(|_| "Could not remember the upload.".to_string())
    }

    /// The saved address for this upload, if there is one that is still fresh.
    pub fn get(&self, key: &str, now: u64) -> Option<String> {
        let _lock = FILE_LOCK.lock().ok()?;
        self.read()
            .into_iter()
            .find(|entry| entry.key == key && now.saturating_sub(entry.saved_at) < MAX_AGE)
            .map(|entry| entry.session)
    }

    pub fn put(&self, key: &str, session: &str, now: u64) -> Result<()> {
        let _lock = FILE_LOCK.lock().map_err(|error| error.to_string())?;
        let mut entries: Vec<Entry> = self
            .read()
            .into_iter()
            .filter(|entry| entry.key != key && now.saturating_sub(entry.saved_at) < MAX_AGE)
            .collect();
        entries.push(Entry {
            key: key.into(),
            session: session.into(),
            saved_at: now,
        });
        let excess = entries.len().saturating_sub(MAX_ENTRIES);
        entries.drain(..excess);
        self.write(&entries)
    }

    /// Forgets an upload that finished or was canceled. Forgetting one that is
    /// not there is fine.
    pub fn remove(&self, key: &str) {
        let Ok(_lock) = FILE_LOCK.lock() else { return };
        let before = self.read();
        let after: Vec<Entry> = before.iter().filter(|entry| entry.key != key).cloned().collect();
        if after.len() != before.len() {
            let _ = self.write(&after);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 2_000_000_000;

    #[test]
    fn a_saved_address_is_found_again_and_gone_once_removed() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        assert_eq!(sessions.get("k", NOW), None);
        sessions.put("k", "https://www.googleapis.com/upload?id=1", NOW).unwrap();
        // A new Sessions on the same folder is what a restarted app sees.
        let after_restart = Sessions::new(dir.path());
        assert_eq!(after_restart.get("k", NOW + 60).as_deref(), Some("https://www.googleapis.com/upload?id=1"));
        after_restart.remove("k");
        after_restart.remove("never-there");
        assert_eq!(Sessions::new(dir.path()).get("k", NOW + 60), None);
    }

    #[test]
    fn saving_again_replaces_the_address_instead_of_adding_a_second_one() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        sessions.put("k", "one", NOW).unwrap();
        sessions.put("k", "two", NOW + 1).unwrap();
        sessions.put("other", "three", NOW + 2).unwrap();
        assert_eq!(sessions.get("k", NOW + 3).as_deref(), Some("two"));
        assert_eq!(sessions.get("other", NOW + 3).as_deref(), Some("three"));
        assert_eq!(sessions.read().len(), 2);
    }

    #[test]
    fn an_address_older_than_the_trusted_age_is_not_used_and_is_cleared_on_the_next_save() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        sessions.put("old", "stale", NOW).unwrap();
        assert!(sessions.get("old", NOW + MAX_AGE - 1).is_some());
        assert_eq!(sessions.get("old", NOW + MAX_AGE), None);
        sessions.put("new", "fresh", NOW + MAX_AGE + 10).unwrap();
        assert_eq!(sessions.read().iter().map(|entry| entry.key.as_str()).collect::<Vec<_>>(), ["new"]);
    }

    #[test]
    fn the_file_never_grows_without_limit_and_a_damaged_file_reads_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        for number in 0..(MAX_ENTRIES + 20) {
            sessions.put(&format!("k{number}"), "s", NOW + number as u64).unwrap();
        }
        assert_eq!(sessions.read().len(), MAX_ENTRIES);
        assert!(sessions.get("k0", NOW + 500).is_none(), "the oldest were dropped");
        assert!(sessions.get(&format!("k{}", MAX_ENTRIES + 19), NOW + 500).is_some());
        fs::write(dir.path().join(FILE), b"{ not json").unwrap();
        assert_eq!(sessions.get("k5", NOW + 500), None);
        sessions.put("k", "after damage", NOW + 600).unwrap();
        assert_eq!(sessions.get("k", NOW + 601).as_deref(), Some("after damage"));
    }

    #[test]
    fn a_saved_address_is_only_reused_for_the_same_channel_file_and_details() {
        let path = Path::new("C:\\clips\\a.mp4");
        let base = upload_key("UCone", path, 100, 5, "details");
        assert_eq!(base, upload_key("UCone", path, 100, 5, "details"));
        for other in [
            upload_key("UCtwo", path, 100, 5, "details"),
            upload_key("UCone", Path::new("C:\\clips\\b.mp4"), 100, 5, "details"),
            upload_key("UCone", path, 101, 5, "details"),
            upload_key("UCone", path, 100, 6, "details"),
            upload_key("UCone", path, 100, 5, "other details"),
        ] {
            assert_ne!(base, other);
        }
        // Moving a boundary between two fields cannot make two uploads collide.
        assert_ne!(upload_key("ab", path, 1, 1, "c"), upload_key("a", path, 1, 1, "bc"));
    }
}
