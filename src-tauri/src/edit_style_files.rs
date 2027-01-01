//! Edit styles and the files they bring: pictures, fonts, sounds and clips. Each style is a folder
//! with a `style.json` and a `files` folder. A style is data only, and nothing in it is ever run.

use crate::{problem_log, video};
use serde::Serialize;
use std::{
    fs,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

const MAX_JSON: u64 = 1024 * 1024;
const MAX_FILE: u64 = 500 * 1024 * 1024;
const MAX_ALL: u64 = 1024 * 1024 * 1024;
const MAX_FILES: usize = 40;
const FONTS: [&str; 3] = ["ttf", "otf", "woff2"];
/// No SVG: it can carry scripts.
const KINDS: [&str; 16] = ["png", "jpg", "jpeg", "webp", "mp4", "mov", "webm", "mp3", "wav", "m4a", "aac", "flac", "ogg", "ttf", "otf", "woff2"];

#[derive(Serialize)]
pub struct Kept {
    id: String,
    folder: PathBuf,
    json: String,
}
#[derive(Serialize)]
pub struct Added {
    name: String,
    path: PathBuf,
}

fn root(app: &AppHandle, name: &str) -> Result<PathBuf> {
    let root = app.path().app_local_data_dir().map_err(|_| "Could not find the styles folder.".to_string())?.join(name);
    fs::create_dir_all(&root).map_err(|_| "Could not make the styles folder.".to_string())?;
    // The preview and the export read these files the way they read any other media.
    app.asset_protocol_scope().allow_directory(&root, true).map_err(|error| error.to_string())?;
    Ok(root)
}

/// Ids are made by the app. Accepting only those keeps every style inside the folder.
fn folder(root: &Path, id: &str) -> Result<PathBuf> {
    let valid = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if valid { Ok(root.join(id)) } else { Err("That style could not be found.".into()) }
}

fn kind(name: &str) -> String {
    Path::new(name).extension().and_then(|end| end.to_str()).unwrap_or_default().to_ascii_lowercase()
}

/// A plain file name: no folders, no drive, nothing a system treats specially.
fn plain(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")));
    name.len() <= 100
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || " ._()-".contains(c))
        && !name.ends_with(['.', ' '])
        && !reserved
}

/// The name a file is kept under: its own, with what a path could misread taken out.
fn tidy(name: &str) -> String {
    let (stem, end) = (Path::new(name).file_stem().and_then(|stem| stem.to_str()).unwrap_or_default(), kind(name));
    let clean: String = stem.chars().map(|c| if c.is_ascii_alphanumeric() || " _()-".contains(c) { c } else { '-' }).take(70).collect();
    let clean = clean.trim_matches([' ', '-', '_', '(', ')']);
    let made = format!("{}.{end}", if clean.is_empty() { "file" } else { clean });
    if plain(&made) { made } else { format!("file-{made}") }
}

fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().ok_or(std::io::ErrorKind::NotFound)?;
    fs::create_dir_all(dir)?;
    let mut file = tempfile::Builder::new().prefix(".saving-").tempfile_in(dir)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map(drop).map_err(|error| error.error)
}

fn read_in(dir: &Path, id: &str) -> Option<Kept> {
    let path = dir.join("style.json");
    if fs::metadata(&path).ok()?.len() > MAX_JSON {
        return None;
    }
    Some(Kept { id: id.into(), json: fs::read_to_string(path).ok()?, folder: dir.into() })
}

fn list_in(root: &Path) -> Vec<Kept> {
    let mut found: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().to_str()?.to_string();
            folder(root, &id).ok()?;
            let kept = read_in(&entry.path(), &id)?;
            Some((fs::metadata(entry.path().join("style.json")).and_then(|file| file.modified()).ok(), kept))
        })
        .collect();
    found.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    found.into_iter().map(|(_, kept)| kept).collect()
}

fn save_in(root: &Path, id: &str, json: &str) -> Result<Kept> {
    let dir = folder(root, id)?;
    if json.len() as u64 > MAX_JSON || !serde_json::from_str::<serde_json::Value>(json).is_ok_and(|value| value.is_object()) {
        return Err("That style could not be saved.".into());
    }
    write_whole(&dir.join("style.json"), json.as_bytes()).map_err(|error| {
        problem_log::note("styles", &format!("Could not save a style: {error}"));
        if error.kind() == std::io::ErrorKind::StorageFull { "The disk is full. Free some space, then save again." } else { "The style could not be saved on this computer." }.to_string()
    })?;
    Ok(Kept { id: id.into(), folder: dir, json: json.into() })
}

/// Copies a file into a folder under a free name. The same file is not kept twice.
fn copy_in(files: &Path, from: &Path, allowed: &[&str]) -> Result<Added> {
    let name = from.file_name().and_then(|name| name.to_str()).unwrap_or_default();
    if !allowed.contains(&kind(name).as_str()) {
        return Err("A style cannot hold a file of that kind.".into());
    }
    let size = fs::metadata(from).map_err(|_| "That file could not be read.".to_string())?.len();
    if size == 0 || size > MAX_FILE {
        return Err("That file is empty or larger than 500 MB.".into());
    }
    fs::create_dir_all(files).map_err(|_| "Could not make the styles folder.".to_string())?;
    let wanted = tidy(name);
    let (stem, end) = (wanted.rsplit_once('.').map_or(wanted.as_str(), |(stem, _)| stem).to_string(), kind(&wanted));
    for copy in 1..=99 {
        let name = if copy == 1 { wanted.clone() } else { format!("{stem} {copy}.{end}") };
        let to = files.join(&name);
        if to.exists() {
            if same(from, &to) {
                return Ok(Added { name, path: to });
            }
            continue;
        }
        let mut made = tempfile::Builder::new().prefix(".saving-").tempfile_in(files).map_err(|error| error.to_string())?;
        let mut source = fs::File::open(from).map_err(|_| "That file could not be read.".to_string())?;
        std::io::copy(&mut source, &mut made).map_err(|error| format!("That file could not be copied: {error}"))?;
        made.persist_noclobber(&to).map_err(|error| error.error.to_string())?;
        return Ok(Added { name, path: to });
    }
    Err("There are too many files with that name.".into())
}

fn same(a: &Path, b: &Path) -> bool {
    let (Ok(left), Ok(right)) = (fs::File::open(a), fs::File::open(b)) else { return false };
    let size = |file: &fs::File| file.metadata().map(|meta| meta.len()).ok();
    if size(&left) != size(&right) {
        return false;
    }
    let (mut left, mut right) = (std::io::BufReader::new(left).bytes(), std::io::BufReader::new(right).bytes());
    loop {
        match (left.next(), right.next()) {
            (None, None) => return true,
            (Some(Ok(a)), Some(Ok(b))) if a == b => {}
            _ => return false,
        }
    }
}

fn pack(dir: &Path, out: impl Write + Seek) -> Result<()> {
    let wrong = |error: &dyn std::fmt::Display| format!("The style could not be written: {error}");
    let mut zip = zip::ZipWriter::new(out);
    // Pictures, sounds and clips are compressed already.
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(false);
    let json = fs::read(dir.join("style.json")).map_err(|_| "That style could not be found.".to_string())?;
    zip.start_file("style.json", stored).map_err(|error| wrong(&error))?;
    zip.write_all(&json).map_err(|error| wrong(&error))?;
    let mut names: Vec<_> = fs::read_dir(dir.join("files"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| plain(name) && KINDS.contains(&kind(name).as_str()))
        .collect();
    names.sort();
    for name in names {
        zip.start_file(format!("files/{name}"), stored).map_err(|error| wrong(&error))?;
        let mut file = fs::File::open(dir.join("files").join(&name)).map_err(|error| wrong(&error))?;
        std::io::copy(&mut file, &mut zip).map_err(|error| wrong(&error))?;
    }
    zip.finish().map_err(|error| wrong(&error))?;
    Ok(())
}

/// Reads a style file into `dir`. Everything is checked before the folder is used: only `style.json`
/// and plain names in `files`, only known kinds, and the sizes counted as they are unpacked, since a
/// zip can lie about them.
fn unpack(from: impl Read + Seek, dir: &Path) -> Result<()> {
    let bad = || "This is not a MiniVidCut style, or it is damaged.".to_string();
    let mut zip = zip::ZipArchive::new(from).map_err(|_| bad())?;
    if zip.len() > MAX_FILES + 2 {
        return Err("This style holds too many files.".into());
    }
    fs::create_dir_all(dir.join("files")).map_err(|error| error.to_string())?;
    let (mut all, mut json, mut seen) = (0, false, std::collections::HashSet::new());
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|_| bad())?;
        let name = entry.name().to_string();
        if name == "files/" {
            continue;
        }
        if entry.is_dir() || entry.is_symlink() {
            return Err("This style holds something it should not, so nothing was imported.".into());
        }
        let (to, most) = if name == "style.json" {
            json = true;
            (dir.join("style.json"), MAX_JSON)
        } else {
            let file = name.strip_prefix("files/").filter(|file| plain(file)).ok_or("This style holds a file outside its folder, so nothing was imported.")?;
            if !KINDS.contains(&kind(file).as_str()) {
                return Err(format!("This style holds a kind of file that is not allowed ({file}), so nothing was imported."));
            }
            (dir.join("files").join(file), MAX_FILE)
        };
        // Two names that differ only in capitals are one file on most computers.
        if !seen.insert(name.to_ascii_lowercase()) {
            return Err(bad());
        }
        let mut out = fs::File::create(to).map_err(|error| error.to_string())?;
        let size = std::io::copy(&mut entry.by_ref().take(most + 1), &mut out).map_err(|_| bad())?;
        all += size;
        if size > most || all > MAX_ALL {
            return Err("A file in this style is too large, so nothing was imported.".into());
        }
    }
    let text = if json { fs::read_to_string(dir.join("style.json")).map_err(|_| bad())? } else { return Err(bad()) };
    match serde_json::from_str::<serde_json::Value>(&text) {
        Ok(value) if value.is_object() => Ok(()),
        _ => Err(bad()),
    }
}

fn import_in(root: &Path, from: impl Read + Seek, id: &str) -> Result<Kept> {
    let dir = folder(root, id)?;
    if dir.exists() {
        return Err("That style is already here.".into());
    }
    // Unpacked beside its place and moved there whole. A refused one is deleted with its folder.
    let part = tempfile::Builder::new().prefix(".importing-").tempdir_in(root).map_err(|error| error.to_string())?;
    unpack(from, part.path())?;
    fs::rename(part.path(), &dir).map_err(|error| format!("The style could not be kept: {error}"))?;
    read_in(&dir, id).ok_or_else(|| "The style could not be read.".into())
}

#[tauri::command]
pub async fn styles_list(app: AppHandle) -> Result<Vec<Kept>> {
    video::background(move || {
        // The app asks for the list when it starts, so the fonts of earlier edits can be read from then on too.
        root(&app, "fonts")?;
        Ok(list_in(&root(&app, "styles")?))
    }).await
}

#[tauri::command]
pub async fn style_save(app: AppHandle, id: String, json: String) -> Result<Kept> {
    video::background(move || save_in(&root(&app, "styles")?, &id, &json)).await
}

/// Takes a style off the list. Its files stay, because edits it was used on still show them.
#[tauri::command]
pub async fn style_delete(app: AppHandle, id: String) -> Result<()> {
    video::background(move || {
        let dir = folder(&root(&app, "styles")?, &id)?;
        fs::remove_file(dir.join("style.json")).map_err(|_| "The style could not be deleted.".to_string())?;
        // Only goes when it is empty, which is when no edit can need it.
        let _ = fs::remove_dir(dir.join("files"));
        let _ = fs::remove_dir(&dir);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn style_add_file(app: AppHandle, id: String, path: PathBuf) -> Result<Added> {
    video::background(move || copy_in(&folder(&root(&app, "styles")?, &id)?.join("files"), &path, &KINDS)).await
}

/// Keeps a copy of a font the person chose, so that edits still have it when the original goes.
#[tauri::command]
pub async fn edit_add_font(app: AppHandle, path: PathBuf) -> Result<Added> {
    video::background(move || copy_in(&root(&app, "fonts")?, &path, &FONTS)).await
}

#[tauri::command]
pub async fn style_export(app: AppHandle, id: String, path: PathBuf) -> Result<()> {
    video::background(move || {
        let dir = folder(&root(&app, "styles")?, &id)?;
        let parent = path.parent().ok_or("Choose where to save it.")?;
        let mut file = tempfile::Builder::new().prefix(".saving-").tempfile_in(parent).map_err(|error| error.to_string())?;
        pack(&dir, file.as_file_mut())?;
        file.persist(&path).map(drop).map_err(|error| error.error.to_string())
    })
    .await
}

#[tauri::command]
pub async fn style_import(app: AppHandle, path: PathBuf, id: String) -> Result<Kept> {
    video::background(move || {
        let file = fs::File::open(&path).map_err(|_| "That file could not be opened.".to_string())?;
        import_in(&root(&app, "styles")?, file, &id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn zipped(entries: &[(&str, &[u8])]) -> Cursor<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        let mut done = zip.finish().unwrap();
        done.set_position(0);
        done
    }
    const STYLE: (&str, &[u8]) = ("style.json", br#"{"version":2,"name":"Mine"}"#);

    #[test]
    fn a_style_comes_back_from_its_file_as_it_was() {
        let root = tempfile::tempdir().unwrap();
        let logo = root.path().join("My logo!.png");
        fs::write(&logo, b"picture").unwrap();
        save_in(root.path(), "one", r#"{"version":2,"name":"Mine"}"#).unwrap();
        let files = root.path().join("one").join("files");
        let added = copy_in(&files, &logo, &KINDS).unwrap();
        assert_eq!(added.name, "My logo.png");
        assert_eq!(copy_in(&files, &logo, &KINDS).unwrap().name, added.name, "the same file is kept once");
        fs::write(&logo, b"another").unwrap();
        assert_eq!(copy_in(&files, &logo, &KINDS).unwrap().name, "My logo 2.png");

        let mut out = Cursor::new(Vec::new());
        pack(&root.path().join("one"), &mut out).unwrap();
        out.set_position(0);
        let back = import_in(root.path(), out, "two").unwrap();
        assert!(back.json.contains("Mine"));
        assert_eq!(fs::read(root.path().join("two/files/My logo.png")).unwrap(), b"picture");
        assert_eq!(list_in(root.path()).len(), 2);
    }

    #[test]
    fn a_bad_style_file_is_refused_and_leaves_nothing() {
        let root = tempfile::tempdir().unwrap();
        let big = vec![0u8; MAX_JSON as usize + 1];
        let cases: [(&str, Vec<(&str, &[u8])>); 9] = [
            ("outside", vec![STYLE, ("../evil.png", b"x")]),
            ("outside its files", vec![STYLE, ("files/../../evil.png", b"x")]),
            ("backslashes", vec![STYLE, ("files\\..\\evil.png", b"x")]),
            ("drive", vec![STYLE, ("C:/evil.png", b"x")]),
            ("a program", vec![STYLE, ("files/run.exe", b"x")]),
            ("a page", vec![STYLE, ("files/logo.svg", b"<svg/>")]),
            ("no style", vec![("files/logo.png", b"x")]),
            ("not a style", vec![("style.json", b"[1]")]),
            ("too large", vec![("style.json", &big)]),
        ];
        for (why, entries) in cases {
            assert!(import_in(root.path(), zipped(&entries), "bad").is_err(), "{why}");
            assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0, "{why} left something behind");
        }
        assert!(import_in(root.path(), Cursor::new(b"not a zip".to_vec()), "bad").is_err());
        let many: Vec<String> = (0..MAX_FILES + 3).map(|n| format!("files/{n}.png")).collect();
        let many: Vec<(&str, &[u8])> = many.iter().map(|name| (name.as_str(), b"x" as &[u8])).collect();
        assert!(import_in(root.path(), zipped(&many), "bad").is_err());
    }

    #[test]
    fn names_stay_inside_the_folder() {
        for bad in ["../a.png", "a/b.png", "a\\b.png", ".hidden.png", "nul.png", "COM1.png", "", "a.png ", "a:b.png"] {
            assert!(!plain(bad), "{bad}");
        }
        for name in ["../../x.png", "Ünïcode ☃.ttf", "con.png", "....png"] {
            assert!(plain(&tidy(name)), "{name} became {}", tidy(name));
        }
        for bad in ["", "..", "a/b", "a\\b"] {
            assert!(folder(Path::new("x"), bad).is_err());
        }
    }
}
