//! Getting the runtime and a model onto this computer, and taking them off again.
//!
//! Both are downloaded over HTTPS, held to the exact size and checksum the catalogue pins,
//! and only then moved into place, so a partial or tampered file is never loaded.
use super::catalog::{self, runtime, Model};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
    time::Duration,
};

pub(crate) const CANCELED: &str = "Download canceled.";
static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);

pub(crate) fn cancel() {
    if BUSY.load(Relaxed) {
        CANCEL.store(true, Relaxed);
    }
}

pub(crate) fn runtime_folder(root: &Path) -> PathBuf {
    root.join(runtime::NAME)
}

pub(crate) fn library(root: &Path) -> PathBuf {
    runtime_folder(root).join(runtime::LIBRARY)
}

pub(crate) fn runtime_ready(root: &Path) -> bool {
    runtime::SUPPORTED && library(root).is_file()
}

pub(crate) fn model_path(root: &Path, model: &Model) -> PathBuf {
    root.join("models").join(model.file)
}

pub(crate) fn model_ready(root: &Path, model: &Model) -> bool {
    model_path(root, model).metadata().is_ok_and(|info| info.is_file() && info.len() == model.bytes)
}

/// True once a model and the runtime that runs it are both here.
pub(crate) fn usable(root: &Path, model: &Model) -> bool {
    runtime_ready(root) && model_ready(root, model)
}

pub(crate) async fn download(url: &str, size: u64, sha256: &str, path: &Path, report: impl Fn(u64)) -> Result<(), String> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing download folder.")?).map_err(|error| error.to_string())?;
    let mut response = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| error.without_url().to_string())?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("The download failed: {}", error.without_url()))?;
    let mut digest = Sha256::new();
    let (mut bytes, mut shown) = (0u64, u64::MAX);
    while let Some(chunk) = response.chunk().await.map_err(|error| format!("The download was interrupted: {}", error.without_url()))? {
        if CANCEL.load(Relaxed) {
            return Err(CANCELED.into());
        }
        bytes += chunk.len() as u64;
        if bytes > size {
            return Err("The download was larger than expected.".into());
        }
        digest.update(&chunk);
        file.write_all(&chunk).map_err(|error| error.to_string())?;
        let percent = bytes * 100 / size.max(1);
        if percent != shown {
            report(percent);
            shown = percent;
        }
    }
    if bytes != size || format!("{:x}", digest.finalize()) != sha256 {
        return Err("The download failed verification and was discarded.".into());
    }
    file.as_file().sync_all().map_err(|error| error.to_string())?;
    file.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

/// Takes only the runtime library out of its archive, and puts it where it is loaded from.
fn unpack(archive: &Path, into: &Path) -> Result<(), String> {
    let staging = tempfile::tempdir_in(into.parent().ok_or("Missing folder.")?).map_err(|error| error.to_string())?;
    let mut command = crate::recording::platform::cutout::unpack_command(archive, staging.path(), runtime::STRIP);
    for (member, _) in runtime::FILES {
        command.arg(if runtime::STRIP { format!("*/{member}") } else { (*member).to_string() });
    }
    if !command.status().is_ok_and(|status| status.success()) {
        return Err("MiniVidCut couldn’t unpack the background engine.".into());
    }
    fs::create_dir_all(into).map_err(|error| error.to_string())?;
    for (member, name) in runtime::FILES {
        // Some archives begin with "./", and then it is that which was dropped instead of the top folder.
        let folders = fs::read_dir(staging.path()).into_iter().flatten().flatten().map(|entry| entry.path());
        let found = std::iter::once(staging.path().to_path_buf()).chain(folders).map(|folder| folder.join(member)).find(|file| file.is_file()).unwrap_or_default();
        fs::copy(&found, into.join(name)).map_err(|_| "The background engine was missing a file.".to_string())?;
    }
    Ok(())
}

/// Runs a download that can be canceled. There is only ever one, whatever it is for.
pub(crate) fn downloading(job: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    if BUSY.swap(true, Relaxed) {
        return Err("Another model is still downloading.".into());
    }
    CANCEL.store(false, Relaxed);
    let result = job();
    BUSY.store(false, Relaxed);
    CANCEL.store(false, Relaxed);
    result
}

/// Downloads the engine that runs the models, unless it is here already. Call it inside `downloading`.
pub(crate) fn engine(root: &Path, report: &dyn Fn(String)) -> Result<(), String> {
    if runtime_ready(root) {
        return Ok(());
    }
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let staging = tempfile::tempdir_in(root).map_err(|error| error.to_string())?;
    let archive = staging.path().join("engine-archive");
    report("Downloading the engine that runs the models…".into());
    tauri::async_runtime::block_on(download(runtime::URL, runtime::BYTES, runtime::SHA256, &archive, |percent| {
        report(format!("Downloading the engine that runs the models… {percent}%"));
    }))?;
    report("Setting up the engine…".into());
    let folder = runtime_folder(root);
    let _ = fs::remove_dir_all(&folder);
    unpack(&archive, &folder).inspect_err(|_| {
        let _ = fs::remove_dir_all(&folder);
    })
}

/// Downloads what is missing: the runtime, then the model. `report` gets one line of text,
/// ending in a percentage while bytes are arriving.
pub(crate) fn install(root: &Path, model: &Model, report: &dyn Fn(String)) -> Result<(), String> {
    if !runtime::SUPPORTED {
        return Err("Background removal isn’t available on this computer yet.".into());
    }
    downloading(|| {
        engine(root, report)?;
        fs::create_dir_all(root.join("models")).map_err(|error| error.to_string())?;
        if !model_ready(root, model) {
            report(format!("Downloading {}…", model.name));
            tauri::async_runtime::block_on(download(model.url, model.bytes, model.sha256, &model_path(root, model), |percent| {
                report(format!("Downloading {}… {percent}%", model.name));
            }))?;
        }
        Ok(())
    })
}

/// Removes a model. The runtime goes with the last one, unless it is loaded right now, in
/// which case Windows keeps it until MiniVidCut is closed.
pub(crate) fn remove(root: &Path, model: &Model) -> Result<(), String> {
    match fs::remove_file(model_path(root, model)) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("MiniVidCut couldn’t remove the model. Try again.".into()),
    }
    drop_unused_engine(root);
    Ok(())
}

/// Takes the engine off this computer once nothing is left that it could run. Search by picture shares it.
pub(crate) fn drop_unused_engine(root: &Path) {
    let cutout = catalog::MODELS.iter().any(|model| model_ready(root, model));
    if !cutout && !crate::picture_search::any_model(root) {
        let _ = fs::remove_dir_all(runtime_folder(root));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_is_found_however_its_archive_names_the_top_folder() {
        // Some systems get an archive without one.
        if !runtime::STRIP {
            return;
        }
        for top in ["engine-1.0", "./engine-1.0"] {
            let root = tempfile::tempdir().unwrap();
            let (member, name) = runtime::FILES[0];
            let file = root.path().join("engine-1.0").join(member);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, top).unwrap();
            let archive = root.path().join("engine.tgz");
            assert!(std::process::Command::new("tar").arg("-czf").arg(&archive).arg("-C").arg(root.path()).arg(top).status().unwrap().success());
            let into = root.path().join("engine");
            unpack(&archive, &into).unwrap();
            assert_eq!(fs::read_to_string(into.join(name)).unwrap(), top);
        }
    }

    #[test]
    fn a_model_counts_only_with_the_exact_size() {
        let directory = tempfile::tempdir().unwrap();
        let model = &catalog::MODELS[0];
        assert!(!model_ready(directory.path(), model));
        fs::create_dir_all(directory.path().join("models")).unwrap();
        fs::write(model_path(directory.path(), model), b"short").unwrap();
        assert!(!model_ready(directory.path(), model));
        fs::write(model_path(directory.path(), model), vec![0u8; model.bytes as usize]).unwrap();
        assert!(model_ready(directory.path(), model));
        assert!(!usable(directory.path(), model), "the runtime is missing");
    }

    #[test]
    fn removing_is_repeatable_and_keeps_other_models() {
        let directory = tempfile::tempdir().unwrap();
        fs::create_dir_all(directory.path().join("models")).unwrap();
        for model in &catalog::MODELS[..2] {
            fs::write(model_path(directory.path(), model), vec![0u8; model.bytes as usize]).unwrap();
        }
        remove(directory.path(), &catalog::MODELS[0]).unwrap();
        remove(directory.path(), &catalog::MODELS[0]).unwrap();
        assert!(!model_ready(directory.path(), &catalog::MODELS[0]));
        assert!(model_ready(directory.path(), &catalog::MODELS[1]));
    }

    #[test]
    fn a_download_that_is_not_the_pinned_file_is_refused() {
        // Nothing is listening here, so this also proves a failure never leaves a file behind.
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("file");
        let result = tauri::async_runtime::block_on(download("https://127.0.0.1:9/none", 10, "00", &target, |_| {}));
        assert!(result.is_err());
        assert!(!target.exists());
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 0);
    }
}
