//! Libraries: a folder of videos that the app gives permanent IDs to. This
//! module scans a folder, renames files safely (and can undo it), and keeps
//! each library's index on disk, like saved projects.

use crate::video::{background, probe};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

/// A library index is small; the cap only stops a runaway write.
const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_FILES: usize = 2000;
const MAX_DEPTH: usize = 12;
const EXTENSIONS: [&str; 13] = [
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "mts", "m2ts", "wmv", "mpg", "mpeg", "ts", "3gp",
];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScannedVideo {
    rel_path: String,
    name: String,
    bytes: u64,
    modified: f64,
    duration: f64,
    width: u64,
    height: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    rel_path: String,
    reason: String,
}

#[derive(Serialize, Default)]
pub struct ScanResult {
    videos: Vec<ScannedVideo>,
    skipped: Vec<Skipped>,
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct RenamePair {
    from: String,
    to: String,
}

fn is_video(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| EXTENSIONS.iter().any(|known| ext.eq_ignore_ascii_case(known)))
}

fn rel(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .map(|part| part.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Video files under `root`, depth-first and sorted. Hidden folders (such as
/// `.minividcut`) and links are skipped so a loop can never trap the scan.
fn video_files(root: &Path) -> Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let mut pending = vec![(root.to_path_buf(), 0usize)];
    while let Some((folder, depth)) = pending.pop() {
        let entries = fs::read_dir(&folder).map_err(|_| "Could not read that folder.".to_string())?;
        for entry in entries.flatten() {
            let path = entry.path();
            let hidden = entry.file_name().to_string_lossy().starts_with('.');
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() || hidden {
                continue;
            }
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    pending.push((path, depth + 1));
                }
            } else if kind.is_file() && is_video(&path) {
                found.push(path);
                if found.len() > MAX_FILES {
                    return Err(format!("That folder holds more than {MAX_FILES} videos."));
                }
            }
        }
    }
    found.sort_by_key(|path| rel(root, path).to_lowercase());
    Ok(found)
}

fn scan_folder(root: &Path) -> Result<ScanResult> {
    let root = root
        .canonicalize()
        .map_err(|_| "That folder could not be opened.".to_string())?;
    if !root.is_dir() {
        return Err("Choose a folder, not a file.".into());
    }
    let mut result = ScanResult::default();
    for path in video_files(&root)? {
        let relative = rel(&root, &path);
        let meta = fs::metadata(&path).ok();
        match probe(path.clone()) {
            Ok(info) => result.videos.push(ScannedVideo {
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                bytes: meta.as_ref().map_or(0, |meta| meta.len()),
                modified: meta
                    .and_then(|meta| meta.modified().ok())
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map_or(0.0, |time| time.as_secs_f64()),
                duration: info.duration,
                width: info.width,
                height: info.height,
                rel_path: relative,
            }),
            Err(reason) => result.skipped.push(Skipped { rel_path: relative, reason }),
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn library_scan(root: PathBuf) -> Result<ScanResult> {
    background(move || scan_folder(&root)).await
}

/// A relative path from the app: plain names only, never "..", a drive or a root.
fn clean_rel(value: &str) -> Result<PathBuf> {
    let path = PathBuf::from(value);
    let plain = !value.is_empty()
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(name) if !name.to_string_lossy().contains(['<', '>', ':', '"', '|', '?', '*'])));
    if plain { Ok(path) } else { Err("A file name was not valid.".into()) }
}

/// Checks a whole batch before anything moves: every source exists inside the
/// folder, every target stays in the same folder and is free, no target repeats.
fn check_pairs(root: &Path, pairs: &[RenamePair]) -> Result<Vec<(PathBuf, PathBuf)>> {
    let mut targets = std::collections::HashSet::new();
    let mut checked = Vec::new();
    for pair in pairs {
        let (from, to) = (clean_rel(&pair.from)?, clean_rel(&pair.to)?);
        if from.parent() != to.parent() {
            return Err("Files can only be renamed in place.".into());
        }
        let (from, to) = (root.join(from), root.join(to));
        if !from.is_file() {
            return Err(format!("{} is no longer there.", pair.from));
        }
        let name = pair.to.to_lowercase();
        if (to.symlink_metadata().is_ok() && !same_file_ignoring_case(&from, &to))
            || !targets.insert(name)
        {
            return Err(format!("{} already exists.", pair.to));
        }
        checked.push((from, to));
    }
    Ok(checked)
}

/// Windows file names are case-insensitive, so "A.mp4" to "a.mp4" is one file.
fn same_file_ignoring_case(from: &Path, to: &Path) -> bool {
    from.to_string_lossy().eq_ignore_ascii_case(&to.to_string_lossy())
}

fn rename_all(root: &Path, pairs: &[RenamePair]) -> Result<()> {
    let root = root
        .canonicalize()
        .map_err(|_| "That folder could not be opened.".to_string())?;
    let checked = check_pairs(&root, pairs)?;
    let mut done: Vec<&(PathBuf, PathBuf)> = Vec::new();
    for step in &checked {
        // std::fs::rename replaces an existing file on Windows, so the target was checked above.
        if fs::rename(&step.0, &step.1).is_err() {
            for (from, to) in done.into_iter().rev() {
                let _ = fs::rename(to, from);
            }
            return Err("A file could not be renamed, so nothing was changed. It may be open in another program.".into());
        }
        done.push(step);
    }
    Ok(())
}

/// Renames files in place. All or nothing: if one fails, the ones already done are put back.
#[tauri::command]
pub async fn library_rename(root: PathBuf, pairs: Vec<RenamePair>) -> Result<()> {
    background(move || rename_all(&root, &pairs)).await
}

fn folder(app: &AppHandle) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|root| root.join("libraries"))
        .map_err(|_| "Could not find the libraries folder.".to_string())
}

fn file(app: &AppHandle, id: &str) -> Result<PathBuf> {
    let valid = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if valid {
        Ok(folder(app)?.join(format!("{id}.json")))
    } else {
        Err("That library could not be found.".into())
    }
}

#[tauri::command]
pub fn library_save(app: AppHandle, id: String, json: String) -> Result<()> {
    if json.len() > MAX_BYTES {
        return Err("This library is too large to save.".into());
    }
    let path = file(&app, &id)?;
    let dir = folder(&app)?;
    fs::create_dir_all(&dir).map_err(|_| "Could not save the library.".to_string())?;
    let partial = dir.join(format!("{id}.json.tmp"));
    fs::write(&partial, json).map_err(|_| "Could not save the library.".to_string())?;
    fs::rename(&partial, &path).map_err(|_| {
        let _ = fs::remove_file(&partial);
        "Could not save the library.".to_string()
    })
}

#[tauri::command]
pub fn library_load(app: AppHandle, id: String) -> Result<Option<String>> {
    match fs::read_to_string(file(&app, &id)?) {
        Ok(json) => Ok(Some(json)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Could not open the library.".into()),
    }
}

/// Removes only the saved index. The videos themselves are never touched.
#[tauri::command]
pub fn library_delete(app: AppHandle, id: String) -> Result<()> {
    match fs::remove_file(file(&app, &id)?) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("Could not delete the library.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(from: &str, to: &str) -> RenamePair {
        RenamePair { from: from.into(), to: to.into() }
    }

    fn touch(root: &Path, name: &str) {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }

    #[test]
    fn finds_videos_in_sub_folders_and_skips_hidden_folders_and_other_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["b.MP4", "Day 1/a.mov", "notes.txt", ".minividcut/x.mp4", "Day 1/cover.jpg"] {
            touch(dir.path(), name);
        }
        let found: Vec<String> = video_files(dir.path()).unwrap().iter().map(|path| rel(dir.path(), path)).collect();
        assert_eq!(found, vec!["b.MP4".to_string(), "Day 1/a.mov".to_string()]);
    }

    #[test]
    fn rejects_paths_that_could_leave_the_folder() {
        for bad in ["", "../x.mp4", "a/../../x.mp4", "/abs.mp4", "C:\\x.mp4", "a:b.mp4", "a|b.mp4"] {
            assert!(clean_rel(bad).is_err(), "{bad}");
        }
        assert!(clean_rel("Day 1/a.mp4").is_ok());
    }

    #[test]
    fn renames_files_in_place() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "Day 1/a.mp4");
        touch(dir.path(), "b.mov");
        rename_all(dir.path(), &[pair("Day 1/a.mp4", "Day 1/a-1.mp4"), pair("b.mov", "b-2.mov")]).unwrap();
        assert!(dir.path().join("Day 1/a-1.mp4").is_file() && dir.path().join("b-2.mov").is_file());
        assert!(!dir.path().join("b.mov").exists());
    }

    #[test]
    fn never_replaces_an_existing_file_and_changes_nothing_when_one_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "a.mp4");
        touch(dir.path(), "b.mp4");
        touch(dir.path(), "taken.mp4");
        let error = rename_all(dir.path(), &[pair("a.mp4", "a-1.mp4"), pair("b.mp4", "taken.mp4")]).unwrap_err();
        assert!(error.contains("already exists"));
        assert!(dir.path().join("a.mp4").is_file(), "the first rename must not happen");
        assert_eq!(fs::read(dir.path().join("taken.mp4")).unwrap(), b"x");
    }

    #[test]
    fn refuses_moves_between_folders_missing_sources_and_repeated_targets() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "a.mp4");
        touch(dir.path(), "b.mp4");
        assert!(rename_all(dir.path(), &[pair("a.mp4", "sub/a.mp4")]).is_err());
        assert!(rename_all(dir.path(), &[pair("missing.mp4", "x.mp4")]).is_err());
        assert!(rename_all(dir.path(), &[pair("a.mp4", "same.mp4"), pair("b.mp4", "SAME.mp4")]).is_err());
        assert!(dir.path().join("a.mp4").is_file() && dir.path().join("b.mp4").is_file());
    }

    #[test]
    fn a_rename_can_be_undone_with_the_reversed_pairs() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "a.mp4");
        rename_all(dir.path(), &[pair("a.mp4", "a-1.mp4")]).unwrap();
        rename_all(dir.path(), &[pair("a-1.mp4", "a.mp4")]).unwrap();
        assert!(dir.path().join("a.mp4").is_file());
    }
}
