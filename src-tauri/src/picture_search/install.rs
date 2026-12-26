//! Getting a model onto this computer, taking it off again, and which one is in use.
use super::catalog::{self, Model, MODELS};
use crate::recording::cutout::{catalog::runtime, install as shared};
use std::{fs, path::{Path, PathBuf}};

/// Holds the id of the model someone chose.
const CHOSEN: &str = "chosen";

pub(crate) fn folder(root: &Path, model: &Model) -> PathBuf {
    root.join("search").join(model.id)
}

pub(crate) fn ready(root: &Path, model: &Model) -> bool {
    let folder = folder(root, model);
    model.parts.iter().all(|part| folder.join(part.name).metadata().is_ok_and(|about| about.is_file() && about.len() == part.bytes))
}

pub(crate) fn any(root: &Path) -> bool {
    MODELS.iter().any(|model| ready(root, model))
}

/// The chosen model while it is here, or else the first that is.
pub(crate) fn in_use(root: &Path) -> Option<&'static Model> {
    if !shared::runtime_ready(root) {
        return None;
    }
    let chosen = fs::read_to_string(root.join("search").join(CHOSEN)).unwrap_or_default();
    let chosen = catalog::find(chosen.trim()).ok().filter(|model| ready(root, model));
    chosen.or_else(|| MODELS.iter().find(|model| ready(root, model)))
}

pub(crate) fn choose(root: &Path, model: &Model) -> Result<(), String> {
    let folder = root.join("search");
    fs::create_dir_all(&folder).and_then(|()| fs::write(folder.join(CHOSEN), model.id)).map_err(|_| "Couldn’t save the model choice.".to_string())
}

/// Downloads the engine if it is missing, then the model, and puts that model in use. `report` gets one
/// line of text, ending in a percentage while bytes are arriving.
pub(crate) fn install(root: &Path, model: &Model, report: &dyn Fn(String)) -> Result<(), String> {
    if !runtime::SUPPORTED {
        return Err("Search by picture isn’t available on this computer yet.".into());
    }
    shared::downloading(|| {
        shared::engine(root, report)?;
        let folder = folder(root, model);
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        report(format!("Downloading {}…", model.name));
        let mut before = 0;
        for part in &model.parts {
            let path = folder.join(part.name);
            if !path.metadata().is_ok_and(|about| about.len() == part.bytes) {
                let got = tauri::async_runtime::block_on(shared::download(&model.url(part), part.bytes, part.sha256, &path, |percent| {
                    report(format!("Downloading {}… {}%", model.name, (before + part.bytes * percent / 100) * 100 / model.bytes()));
                }));
                if let Err(problem) = got {
                    // After a lost connection the finished files are kept, so trying again is quicker.
                    if problem == shared::CANCELED {
                        let _ = fs::remove_dir_all(&folder);
                        shared::drop_unused_engine(root);
                    }
                    return Err(problem);
                }
            }
            before += part.bytes;
        }
        choose(root, model)
    })
}

pub(crate) fn remove(root: &Path, model: &Model) -> Result<(), String> {
    super::model::forget_words();
    match fs::remove_dir_all(folder(root, model)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err("MiniVidCut couldn’t remove the model. Try again.".into()),
        _ => shared::drop_unused_engine(root),
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Files of the right size, with nothing in them.
    pub(crate) fn pretend(root: &Path, model: &Model) {
        fs::create_dir_all(folder(root, model)).unwrap();
        for part in &model.parts {
            fs::File::create(folder(root, model).join(part.name)).unwrap().set_len(part.bytes).unwrap();
        }
        fs::create_dir_all(shared::library(root).parent().unwrap()).unwrap();
        fs::write(shared::library(root), "engine").unwrap();
    }

    #[test]
    fn the_chosen_model_is_used_while_it_is_here() {
        if !runtime::SUPPORTED {
            return;
        }
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        assert!(in_use(root).is_none());
        pretend(root, &MODELS[0]);
        pretend(root, &MODELS[1]);
        assert_eq!(in_use(root).unwrap().id, MODELS[0].id);
        choose(root, &MODELS[1]).unwrap();
        assert_eq!(in_use(root).unwrap().id, MODELS[1].id);
        remove(root, &MODELS[1]).unwrap();
        assert_eq!(in_use(root).unwrap().id, MODELS[0].id);
        assert!(shared::runtime_ready(root), "the other model still needs the engine");
        remove(root, &MODELS[0]).unwrap();
        assert!(!shared::runtime_ready(root), "nothing needs the engine any more");
    }

    #[test]
    fn removing_the_last_background_model_leaves_the_engine_for_search() {
        if !runtime::SUPPORTED {
            return;
        }
        let root = tempfile::tempdir().unwrap();
        pretend(root.path(), &MODELS[0]);
        shared::remove(root.path(), &crate::recording::cutout::catalog::MODELS[0]).unwrap();
        assert!(shared::runtime_ready(root.path()));
    }

    #[test]
    fn a_model_with_a_file_cut_short_does_not_count() {
        let root = tempfile::tempdir().unwrap();
        pretend(root.path(), &MODELS[0]);
        fs::write(folder(root.path(), &MODELS[0]).join(catalog::WORDS), "half").unwrap();
        assert!(!ready(root.path(), &MODELS[0]));
    }

    #[test]
    fn every_file_is_pinned_and_downloaded_safely() {
        for part in MODELS.iter().flat_map(|model| model.parts.iter().map(move |part| (model, part))) {
            assert!(part.0.url(part.1).starts_with("https://huggingface.co/"));
            assert_eq!(part.1.sha256.len(), 64);
        }
    }
}
