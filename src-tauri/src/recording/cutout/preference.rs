//! The background model a person chose for every camera that is left on "automatic". Kept
//! in one small file beside the models, so the choice made in Settings or in the recording
//! window is the one the engine follows, and it survives a restart.
use super::catalog;
use std::{
    path::Path,
    sync::Mutex,
};

const FILE: &str = "chosen-model";

/// Read once, then kept here: the engine asks for it many times a second.
static CHOSEN: Mutex<Option<String>> = Mutex::new(None);

/// Only an id the catalogue still offers counts; anything else means automatic.
fn clean(text: &str) -> String {
    let id = text.trim();
    catalog::find(id).map(|model| model.id.to_string()).unwrap_or_default()
}

/// The chosen model's id, or empty for the one recommended for this computer.
pub(crate) fn chosen(root: &Path) -> String {
    let mut chosen = CHOSEN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    chosen.get_or_insert_with(|| std::fs::read_to_string(root.join(FILE)).map(|text| clean(&text)).unwrap_or_default()).clone()
}

/// Remembers a choice. Empty goes back to automatic.
pub(crate) fn choose(root: &Path, id: &str) -> Result<(), String> {
    let id = if id.is_empty() { String::new() } else { catalog::find(id).ok_or("That model is not offered.")?.id.to_string() };
    std::fs::create_dir_all(root).and_then(|()| std::fs::write(root.join(FILE), &id)).map_err(|_| "Couldn’t save the model choice.".to_string())?;
    *CHOSEN.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_model_that_is_offered_is_remembered() {
        assert_eq!(clean("steady\n"), "steady");
        assert_eq!(clean(" balanced "), "balanced");
        assert_eq!(clean("../../elsewhere"), "");
        assert_eq!(clean(""), "");
    }

    #[test]
    fn a_choice_is_saved_and_read_back() {
        let directory = tempfile::tempdir().unwrap();
        choose(directory.path(), "steady").unwrap();
        assert_eq!(std::fs::read_to_string(directory.path().join(FILE)).unwrap(), "steady");
        assert_eq!(chosen(directory.path()), "steady");
        assert!(choose(directory.path(), "nope").is_err());
        choose(directory.path(), "").unwrap();
        assert_eq!(chosen(directory.path()), "");
    }
}
