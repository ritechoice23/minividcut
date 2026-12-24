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
/// The same for Facebook, Instagram and TikTok, which name an upload instead of giving it an address.
pub(crate) const OTHERS: &str = "other-uploads.json";
/// YouTube keeps an upload address for a week; stop trusting one a little sooner.
pub const MAX_AGE: u64 = 6 * 24 * 60 * 60;
/// How long an upload stays known. An address that is too old to use still says that this
/// file was sent before, so its channel is looked at before it is sent again.
const REMEMBERED: u64 = 60 * 24 * 60 * 60;
/// Old entries are dropped so the file can never grow without limit.
const MAX_ENTRIES: usize = 500;

/// Reads and rewrites the file one at a time.
static FILE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    key: String,
    session: String,
    saved_at: u64,
    /// The title, description and so on it went up with.
    #[serde(default)]
    details: String,
    /// When this file was first sent.
    #[serde(default)]
    begun: u64,
    /// The video it became, once it had arrived.
    #[serde(default)]
    video: Option<String>,
}

/// An earlier try at the same upload.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attempt {
    pub session: String,
    pub details: String,
    pub begun: u64,
    /// The address may still work.
    pub fresh: bool,
    pub video: Option<String>,
}

pub struct Sessions {
    file: PathBuf,
}

/// Identifies one upload: the same channel and the same file (path, size and last change).
/// The video's details are kept beside it, since a file whose title or publish time changed
/// may have arrived already. Only versions before 2.0 made `details` part of the key.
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
        Self::named(dir, FILE)
    }

    pub fn named(dir: impl AsRef<Path>, file: &str) -> Self {
        Self {
            file: dir.as_ref().join(file),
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
    #[cfg(test)]
    fn get(&self, key: &str, now: u64) -> Option<String> {
        self.find(key, now).filter(|attempt| attempt.fresh).map(|attempt| attempt.session)
    }

    /// The earlier try at this upload, if there was one.
    pub fn find(&self, key: &str, now: u64) -> Option<Attempt> {
        let _lock = FILE_LOCK.lock().ok()?;
        let entry = self.read().into_iter().find(|entry| entry.key == key && now.saturating_sub(entry.saved_at) < REMEMBERED)?;
        Some(Attempt {
            fresh: now.saturating_sub(entry.saved_at) < MAX_AGE,
            // Versions before 2.0 only kept the last time.
            begun: if entry.begun == 0 { entry.saved_at } else { entry.begun },
            session: entry.session,
            details: entry.details,
            video: entry.video,
        })
    }

    pub fn put(&self, key: &str, session: &str, details: &str, now: u64) -> Result<()> {
        self.save(key, session, details, None, now)
    }

    /// Notes that the upload arrived, in case the app closes before anything else knows.
    pub fn arrived(&self, key: &str, video: &str, now: u64) -> Result<()> {
        self.save(key, "", "", Some(video.into()), now)
    }

    fn save(&self, key: &str, session: &str, details: &str, video: Option<String>, now: u64) -> Result<()> {
        let _lock = FILE_LOCK.lock().map_err(|error| error.to_string())?;
        let mut entries = self.read();
        let begun = entries.iter().find(|entry| entry.key == key).map(|entry| entry.begun).filter(|begun| *begun > 0).unwrap_or(now);
        entries.retain(|entry| entry.key != key && now.saturating_sub(entry.saved_at) < REMEMBERED);
        entries.push(Entry { key: key.into(), session: session.into(), saved_at: now, details: details.into(), begun, video });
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

/// The record of one upload to a service that names its uploads (Facebook, Instagram, TikTok).
/// The name is kept from just before the last step until the video is known to have arrived, so
/// a second try asks about it instead of posting it twice.
pub(crate) struct Receipt {
    sessions: Sessions,
    key: String,
}

impl Receipt {
    pub fn open(dir: &Path, account: &str, path: &Path) -> Self {
        let info = path.metadata().ok();
        let modified = info.as_ref().and_then(|info| info.modified().ok()).and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok());
        let key = upload_key(account, path, info.map_or(0, |info| info.len()), modified.map_or(0, |time| time.as_secs()), "");
        Self { sessions: Sessions::named(dir, OTHERS), key }
    }

    pub fn earlier(&self) -> Option<Attempt> {
        self.sessions.find(&self.key, super::unix_now())
    }

    /// Keeps the name of the upload, or forgets it when it can no longer become a post.
    pub fn note(&self, name: Option<&str>) {
        match name {
            Some(name) => drop(self.sessions.put(&self.key, name, "", super::unix_now())),
            None => self.sessions.remove(&self.key),
        }
    }

    pub fn arrived(&self, id: &str) {
        let _ = self.sessions.arrived(&self.key, id, super::unix_now());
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
        sessions.put("k", "https://www.googleapis.com/upload?id=1", "", NOW).unwrap();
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
        sessions.put("k", "one", "", NOW).unwrap();
        sessions.put("k", "two", "", NOW + 1).unwrap();
        sessions.put("other", "three", "", NOW + 2).unwrap();
        assert_eq!(sessions.get("k", NOW + 3).as_deref(), Some("two"));
        assert_eq!(sessions.get("other", NOW + 3).as_deref(), Some("three"));
        assert_eq!(sessions.read().len(), 2);
    }

    #[test]
    fn an_address_older_than_the_trusted_age_is_not_used_and_is_cleared_on_the_next_save() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        sessions.put("old", "stale", "", NOW).unwrap();
        assert!(sessions.get("old", NOW + MAX_AGE - 1).is_some());
        assert_eq!(sessions.get("old", NOW + MAX_AGE), None);
        assert_eq!(sessions.find("old", NOW + MAX_AGE).map(|found| (found.fresh, found.begun)), Some((false, NOW)), "but it is known to have been sent");
        sessions.put("new", "fresh", "", NOW + REMEMBERED + 10).unwrap();
        assert_eq!(sessions.read().iter().map(|entry| entry.key.as_str()).collect::<Vec<_>>(), ["new"]);
    }

    #[test]
    fn an_upload_keeps_when_it_began_and_what_it_became() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        sessions.put("k", "one", "details", NOW).unwrap();
        sessions.put("k", "two", "others", NOW + 50).unwrap();
        let found = sessions.find("k", NOW + 60).unwrap();
        assert_eq!((found.begun, found.details.as_str(), found.video), (NOW, "others", None));
        sessions.arrived("k", "vid", NOW + 70).unwrap();
        assert_eq!(sessions.find("k", NOW + 80).unwrap().video.as_deref(), Some("vid"));
        // What 1.50 wrote is still understood.
        fs::write(dir.path().join(FILE), format!(r#"[{{"key":"old","session":"s","saved_at":{NOW}}}]"#)).unwrap();
        assert_eq!(sessions.find("old", NOW + 1).map(|found| (found.begun, found.fresh)), Some((NOW, true)));
    }

    #[test]
    fn the_file_never_grows_without_limit_and_a_damaged_file_reads_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = Sessions::new(dir.path());
        for number in 0..(MAX_ENTRIES + 20) {
            sessions.put(&format!("k{number}"), "s", "", NOW + number as u64).unwrap();
        }
        assert_eq!(sessions.read().len(), MAX_ENTRIES);
        assert!(sessions.get("k0", NOW + 500).is_none(), "the oldest were dropped");
        assert!(sessions.get(&format!("k{}", MAX_ENTRIES + 19), NOW + 500).is_some());
        fs::write(dir.path().join(FILE), b"{ not json").unwrap();
        assert_eq!(sessions.get("k5", NOW + 500), None);
        sessions.put("k", "after damage", "", NOW + 600).unwrap();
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
