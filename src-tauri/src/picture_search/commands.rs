//! What the window may ask of search by picture.
use super::{catalog::{self, MODELS}, find::{self, Pair, Shot}, index::{self, Index, Row}, install, model::{self, Eye}, stills, CANCELED};
use crate::recording::cutout::{catalog::runtime, install as shared, Hub};
use serde::Serialize;
use std::{path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering::Relaxed}, Arc}, time::Duration};
use tauri::{ipc::Channel, AppHandle, Manager, State};

type Shared<'a> = State<'a, Arc<Hub>>;
const NO_MODEL: &str = "Download a model for search by picture first.";
const LINES: usize = 200;

/// Set while a file is being looked through, and cleared to stop it.
static LOOKING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelView {
    id: &'static str,
    name: &'static str,
    detail: &'static str,
    licence: &'static str,
    /// What is still to be downloaded for it, or what it takes up when it is here.
    bytes: u64,
    installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Overview {
    supported: bool,
    models: Vec<ModelView>,
    /// The id of the model that searches, or nothing when none is here.
    in_use: Option<&'static str>,
}

async fn away<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|folder| folder.join("picture-index")).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn search_models(hub: Shared<'_>) -> Overview {
    let engine = if shared::runtime_ready(&hub.root) { 0 } else { runtime::BYTES };
    Overview {
        supported: runtime::SUPPORTED,
        models: MODELS.iter().map(|model| {
            let installed = install::ready(&hub.root, model);
            ModelView { id: model.id, name: model.name, detail: model.detail, licence: model.licence, bytes: model.bytes() + if installed { 0 } else { engine }, installed }
        }).collect(),
        in_use: install::in_use(&hub.root).map(|model| model.id),
    }
}

#[tauri::command]
pub(crate) async fn search_model_install(hub: Shared<'_>, id: String, progress: Channel<String>) -> Result<(), String> {
    let (root, model) = (hub.root.clone(), catalog::find(&id)?);
    away(move || install::install(&root, model, &|text| {
        let _ = progress.send(text);
    })).await
}

#[tauri::command]
pub(crate) fn search_model_cancel() {
    shared::cancel();
}

#[tauri::command]
pub(crate) fn search_model_choose(hub: Shared<'_>, id: String) -> Result<(), String> {
    install::choose(&hub.root, catalog::find(&id)?)
}

#[tauri::command]
pub(crate) async fn search_model_remove(hub: Shared<'_>, id: String) -> Result<(), String> {
    let (root, model) = (hub.root.clone(), catalog::find(&id)?);
    away(move || install::remove(&root, model)).await
}

/// Looks through one file. Nothing is saved before all of it is done.
fn look_through(path: &Path, duration: f64, mut see: impl FnMut(&[u8]) -> Result<Vec<f32>, String>, wait: impl Fn() -> Result<(), String>, report: impl Fn(f64)) -> Result<Index, String> {
    let mut rows = Vec::new();
    stills::read(path, duration, |still| {
        wait()?;
        rows.push(Row { at: still.at as f32, opens: still.opens, numbers: see(&still.rgb)? });
        report(if duration > 0. { (still.at / duration).min(1.) } else { 1. });
        Ok(())
    })?;
    Ok(Index { duration: duration as f32, rows })
}

/// Prepares a file for searching, unless that was done before. One file at a time.
#[tauri::command]
pub(crate) async fn picture_prepare(app: AppHandle, hub: Shared<'_>, path: PathBuf, progress: Channel<f64>) -> Result<(), String> {
    let (root, folder) = (hub.root.clone(), folder(&app)?);
    if LOOKING.swap(true, Relaxed) {
        return Err("Another file is still being looked through.".into());
    }
    STOP.store(false, Relaxed);
    let done = away(move || {
        let model = install::in_use(&root).ok_or(NO_MODEL)?;
        let saved = index::file(&folder, &path, model)?;
        if Index::load(&saved).is_some() {
            return Ok(());
        }
        let duration = if stills::is_photo(&path) { 0. } else { crate::video::probe(path.clone())?.duration };
        let mut eye = Eye::open(&root, model)?;
        let wait = || loop {
            if STOP.load(Relaxed) {
                return Err(CANCELED.to_string());
            }
            // A take needs the whole computer, so this goes on once it is over.
            if !crate::recording::commands::busy(&app) {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(500));
        };
        look_through(&path, duration, |rgb| eye.see(rgb), wait, |share| {
            let _ = progress.send(share);
        })?.save(&saved)
    }).await;
    LOOKING.store(false, Relaxed);
    done
}

#[tauri::command]
pub(crate) fn picture_prepare_cancel() {
    STOP.store(true, Relaxed);
}

/// The prepared files among some, each with its place in the list.
fn prepared(root: &Path, folder: &Path, paths: &[PathBuf]) -> Result<(&'static catalog::Model, Vec<(usize, Index)>), String> {
    let model = install::in_use(root).ok_or(NO_MODEL)?;
    let files = paths.iter().enumerate().filter_map(|(at, path)| Some((at, Index::load(&index::file(folder, path, model).ok()?)?))).collect();
    Ok((model, files))
}

/// Which files can be searched already.
#[tauri::command]
pub(crate) async fn picture_ready(app: AppHandle, hub: Shared<'_>, paths: Vec<PathBuf>) -> Result<Vec<bool>, String> {
    let (root, folder) = (hub.root.clone(), folder(&app)?);
    away(move || {
        let model = install::in_use(&root).ok_or(NO_MODEL)?;
        Ok(paths.iter().map(|path| index::file(&folder, path, model).is_ok_and(|file| file.is_file())).collect())
    }).await
}

/// The stretches of some files that look most like the words. `file` counts from 0 in `paths`.
#[tauri::command]
pub(crate) async fn picture_find(app: AppHandle, hub: Shared<'_>, text: String, paths: Vec<PathBuf>, most: usize) -> Result<Vec<Shot>, String> {
    let (root, folder) = (hub.root.clone(), folder(&app)?);
    away(move || {
        let (model, files) = prepared(&root, &folder, &paths)?;
        if files.is_empty() || text.trim().is_empty() {
            return Ok(Vec::new());
        }
        let words = model::words(&root, model, &[text])?;
        Ok(find::shots(&words[0], &files, most.min(60)))
    }).await
}

/// Which file goes best with which line of what is said.
#[tauri::command]
pub(crate) async fn picture_match(app: AppHandle, hub: Shared<'_>, lines: Vec<String>, paths: Vec<PathBuf>) -> Result<Vec<Pair>, String> {
    let (root, folder) = (hub.root.clone(), folder(&app)?);
    away(move || {
        if lines.len() > LINES {
            return Err(format!("At most {LINES} lines can be matched at once."));
        }
        let (model, files) = prepared(&root, &folder, &paths)?;
        if files.is_empty() || lines.is_empty() {
            return Ok(Vec::new());
        }
        Ok(find::pairs(&model::words(&root, model, &lines)?, &files))
    }).await
}

#[tauri::command]
pub(crate) fn picture_index_bytes(app: AppHandle) -> Result<u64, String> {
    Ok(index::bytes(&folder(&app)?))
}

#[tauri::command]
pub(crate) fn picture_index_clear(app: AppHandle) -> Result<(), String> {
    index::clear(&folder(&app)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn video() -> tempfile::NamedTempFile {
        let file = tempfile::Builder::new().suffix(".mp4").tempfile().unwrap();
        let made = crate::video::ffmpeg().args(["-f", "lavfi", "-i", "testsrc=s=320x180:d=6:r=25"]).arg(file.path()).status().unwrap();
        assert!(made.success());
        file
    }

    #[test]
    fn a_file_is_looked_through_to_its_end() {
        let shares = RefCell::new(Vec::new());
        let file = video();
        let index = look_through(file.path(), 6., |_| Ok(vec![0.; super::super::WIDTH]), || Ok(()), |share| shares.borrow_mut().push(share)).unwrap();
        assert_eq!(index.rows.iter().map(|row| row.at).collect::<Vec<_>>(), [0., 2., 4.]);
        assert_eq!(index.duration, 6.);
        assert_eq!(shares.borrow().len(), 3);
    }

    #[test]
    fn canceling_leaves_nothing() {
        let file = video();
        let looks = RefCell::new(0);
        let stopped = look_through(file.path(), 6., |_| { *looks.borrow_mut() += 1; Ok(vec![0.; super::super::WIDTH]) }, || if *looks.borrow() == 1 { Err(CANCELED.into()) } else { Ok(()) }, |_| {});
        assert_eq!(stopped, Err(CANCELED.into()));
        assert_eq!(*looks.borrow(), 1);
    }

    /// Downloads the engine and searches with two tiny stand-ins for a model, which only know red and blue:
    /// `cargo test --lib the_engine_finds_a_colour -- --ignored --nocapture`
    #[test]
    #[ignore = "downloads the engine that runs the models"]
    fn the_engine_finds_a_colour() {
        let root = tempfile::tempdir().unwrap();
        shared::downloading(|| shared::engine(root.path(), &|_| {})).unwrap();
        let model = &MODELS[0];
        let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/picture-search");
        let into = install::folder(root.path(), model);
        std::fs::create_dir_all(&into).unwrap();
        for part in &model.parts {
            std::fs::copy(from.join(part.name), into.join(part.name)).unwrap();
        }
        let file = tempfile::Builder::new().suffix(".mp4").tempfile().unwrap();
        let made = crate::video::ffmpeg().args(["-filter_complex", "color=red:s=320x180:d=5:r=25[a];color=blue:s=320x180:d=4:r=25[b];[a][b]concat[v]", "-map", "[v]"]).arg(file.path()).status().unwrap();
        assert!(made.success());
        let mut eye = Eye::open(root.path(), model).unwrap();
        let index = look_through(file.path(), 9., |rgb| eye.see(rgb), || Ok(()), |_| {}).unwrap();
        let words = model::words(root.path(), model, &["Red".into(), "blue".into()]).unwrap();
        let files = [(0, index)];
        let [red, blue] = [&words[0], &words[1]].map(|words| find::shots(words, &files, 1).remove(0));
        assert!(red.from == 0. && (red.to - 4.75).abs() < 0.6, "{red:?}");
        assert!((blue.from - 5.).abs() < 0.6 && blue.to == 9., "{blue:?}");
        // Taking the model away while its word half is open must work on every system.
        install::remove(root.path(), model).unwrap();
        assert!(!into.exists());
    }

    /// Downloads both real models (about 650 MB) and searches a video of this computer with them:
    /// `MINIVIDCUT_CUTOUT_TEST_ROOT=… MINIVIDCUT_CUTOUT_TEST_VIDEO=… WORDS="a red car" cargo test --lib finds_a_shot_in_real_footage -- --ignored --nocapture`
    #[test]
    #[ignore = "downloads the models for search by picture"]
    fn finds_a_shot_in_real_footage() {
        let root = PathBuf::from(std::env::var("MINIVIDCUT_CUTOUT_TEST_ROOT").unwrap());
        let path = PathBuf::from(std::env::var("MINIVIDCUT_CUTOUT_TEST_VIDEO").unwrap());
        let asked = std::env::var("WORDS").unwrap_or_else(|_| "a person talking".into());
        let duration = if stills::is_photo(&path) { 0. } else { crate::video::probe(path.clone()).unwrap().duration };
        for model in &MODELS {
            install::install(&root, model, &|_| {}).unwrap();
            let mut eye = Eye::open(&root, model).unwrap();
            let began = std::time::Instant::now();
            let index = look_through(&path, duration, |rgb| eye.see(rgb), || Ok(()), |_| {}).unwrap();
            eprintln!("{}: {} stills of {duration:.0}s in {:.1}s", model.name, index.rows.len(), began.elapsed().as_secs_f32());
            let words = model::words(&root, model, std::slice::from_ref(&asked)).unwrap();
            for shot in find::shots(&words[0], &[(0, index)], 5) {
                eprintln!("  {:.1} to {:.1}, best at {:.1}: {:.3}", shot.from, shot.to, shot.at, shot.score);
            }
        }
    }
}
