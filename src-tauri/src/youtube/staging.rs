//! A temporary home for clips that are made only to be uploaded. They are
//! exported here, sent to YouTube, and deleted once YouTube has them, so a
//! person who only wants to publish ends up with no copies on their PC.
//!
//! Deleting is the risky part, so it only ever touches files inside the staging
//! folder and refuses everything else, however the path is written.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

type Result<T> = std::result::Result<T, String>;

const FOLDER: &str = "publish-staging";
/// Leftovers from a session that ended before its uploads finished.
const KEEP: Duration = Duration::from_secs(24 * 60 * 60);

pub fn root_in(data_dir: &Path) -> PathBuf {
    data_dir.join(FOLDER)
}

/// Makes a new empty folder to export into, after clearing out stale ones.
pub fn new_folder(root: &Path, name: &str) -> Result<PathBuf> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Could not prepare the upload.".into());
    }
    fs::create_dir_all(root).map_err(|_| "Could not prepare a folder for the upload.".to_string())?;
    clear_stale(root, KEEP);
    let folder = root.join(name);
    fs::create_dir(&folder).map_err(|_| "Could not prepare a folder for the upload.".to_string())?;
    Ok(folder)
}

/// Removes batch folders that have not been touched for `older_than`. Best effort.
pub fn clear_stale(root: &Path, older_than: Duration) {
    let Ok(entries) = fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .ok()
            .filter(|info| info.is_dir())
            .and_then(|info| info.modified().ok())
            .and_then(|time| SystemTime::now().duration_since(time).ok())
            .is_some_and(|age| age >= older_than);
        if old {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Deletes one staged file (and its batch folder once that is empty). Anything
/// outside the staging folder is refused, and so is the staging folder itself.
pub fn discard(root: &Path, path: &Path) -> Result<()> {
    let root = match fs::canonicalize(root) {
        Ok(root) => root,
        // Nothing was ever staged, so there is nothing to delete.
        Err(_) => return Ok(()),
    };
    let target = match fs::canonicalize(path) {
        Ok(target) => target,
        Err(_) => return Ok(()), // already gone
    };
    if target == root || !target.starts_with(&root) {
        return Err("That file isn’t part of an upload.".into());
    }
    if target.is_file() {
        fs::remove_file(&target).map_err(|_| "Could not delete the temporary copy.".to_string())?;
    } else if target.is_dir() {
        let _ = fs::remove_dir(&target); // only succeeds when empty
    }
    // A batch folder with nothing left in it is not needed any more.
    if let Some(parent) = target.parent() {
        if parent != root && parent.starts_with(&root) {
            let _ = fs::remove_dir(parent);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn staged(root: &Path, batch: &str, file: &str) -> PathBuf {
        let folder = new_folder(root, batch).unwrap();
        let path = folder.join(file);
        fs::write(&path, b"video").unwrap();
        path
    }

    #[test]
    fn a_staged_file_is_deleted_and_its_empty_batch_folder_goes_with_it() {
        let data = tempfile::tempdir().unwrap();
        let root = root_in(data.path());
        let one = staged(&root, "batch1", "a.mp4");
        fs::write(one.parent().unwrap().join("b.mp4"), b"x").unwrap();
        discard(&root, &one).unwrap();
        assert!(!one.exists());
        assert!(one.parent().unwrap().exists(), "another clip is still waiting there");
        discard(&root, &one.parent().unwrap().join("b.mp4")).unwrap();
        assert!(!one.parent().unwrap().exists(), "the empty batch folder is cleaned up");
        assert!(root.exists());
    }

    #[test]
    fn nothing_outside_the_staging_folder_can_be_deleted() {
        let data = tempfile::tempdir().unwrap();
        let root = root_in(data.path());
        let _inside = staged(&root, "batch1", "a.mp4");
        let outside = data.path().join("precious.mp4");
        fs::write(&outside, b"keep me").unwrap();
        assert!(discard(&root, &outside).is_err());
        assert!(outside.exists());
        // Dot-dot tricks are resolved before the check.
        let sneaky = root.join("batch1").join("..").join("..").join("precious.mp4");
        assert!(discard(&root, &sneaky).is_err());
        assert!(outside.exists());
        // Neither the staging folder nor the data folder can be removed.
        assert!(discard(&root, &root).is_err());
        assert!(discard(&root, data.path()).is_err());
        assert!(root.exists() && data.path().exists());
    }

    #[test]
    fn deleting_something_already_gone_is_fine() {
        let data = tempfile::tempdir().unwrap();
        let root = root_in(data.path());
        assert!(discard(&root, &data.path().join("never-existed.mp4")).is_ok());
        let path = staged(&root, "batch1", "a.mp4");
        discard(&root, &path).unwrap();
        assert!(discard(&root, &path).is_ok());
    }

    #[test]
    fn batch_folder_names_must_be_plain() {
        let data = tempfile::tempdir().unwrap();
        let root = root_in(data.path());
        assert!(new_folder(&root, "ok-name_1").is_ok());
        for bad in ["", "..", "a/b", "a\\b", "has space", "C:"] {
            assert!(new_folder(&root, bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_stale_batch_folders_are_cleared() {
        let data = tempfile::tempdir().unwrap();
        let root = root_in(data.path());
        let fresh = staged(&root, "fresh", "a.mp4");
        clear_stale(&root, Duration::from_secs(3600));
        assert!(fresh.exists(), "a recent batch is left alone");
        clear_stale(&root, Duration::ZERO);
        assert!(!fresh.exists(), "everything counts as stale at zero age");
        assert!(root.exists());
    }
}
