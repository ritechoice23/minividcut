//! What the window may ask of background removal. File paths stay on this side: the window
//! names models and backgrounds by the ids it was given, and hands over only the file a
//! person picked to add.
use super::{
    backdrop::Item,
    catalog::{self, runtime as engine, Model},
    install, preference, runtime, Hub,
};
use serde::Serialize;
use std::{path::PathBuf, sync::Arc};
use tauri::{ipc::Channel, State};

type Shared<'a> = State<'a, Arc<Hub>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelView {
    id: &'static str,
    name: &'static str,
    tagline: &'static str,
    kind: catalog::Kind,
    bytes: u64,
    installed: bool,
    licence: &'static str,
    copyleft: bool,
    steadiness: u8,
    edges: u8,
    hair: u8,
    busy: u8,
    /// Can use the graphics card.
    gpu: bool,
    /// Milliseconds for one picture on a typical laptop processor, before this one is timed.
    reference_ms: f32,
    width: usize,
    height: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Overview {
    models: Vec<ModelView>,
    /// False on a computer there is no runtime for.
    supported: bool,
    runtime_installed: bool,
    runtime_bytes: u64,
    cores: usize,
    /// What the graphics path is called here, or empty.
    accelerator: &'static str,
    /// Whether the card was found to work, once that is known.
    accelerated: Option<bool>,
    recommended: &'static str,
    /// The model chosen for every camera left on automatic, or empty for the recommended one.
    chosen: String,
}

fn view(root: &std::path::Path, model: &'static Model) -> ModelView {
    ModelView {
        id: model.id,
        name: model.name,
        tagline: model.tagline,
        kind: model.kind,
        bytes: model.bytes,
        installed: install::model_ready(root, model),
        licence: model.licence,
        copyleft: model.copyleft,
        steadiness: model.steadiness,
        edges: model.edges,
        hair: model.hair,
        busy: model.busy,
        gpu: model.gpu,
        reference_ms: model.cost_ms,
        width: model.sizes[0].0,
        height: model.sizes[0].1,
    }
}

#[tauri::command]
pub(crate) fn cutout_models(hub: Shared<'_>) -> Overview {
    let cores = std::thread::available_parallelism().map_or(2, |count| count.get());
    let accelerated = runtime::accelerated();
    Overview {
        models: catalog::MODELS.iter().map(|model| view(&hub.root, model)).collect(),
        supported: engine::SUPPORTED,
        runtime_installed: install::runtime_ready(&hub.root),
        runtime_bytes: engine::BYTES,
        cores,
        accelerator: if runtime::can_accelerate() { runtime::accelerator_name() } else { "" },
        accelerated,
        recommended: catalog::recommended(cores, accelerated == Some(true)),
        chosen: preference::chosen(&hub.root),
    }
}

/// Makes a model the one every camera on automatic uses. Empty goes back to the recommended one.
#[tauri::command]
pub(crate) fn cutout_choose(hub: Shared<'_>, id: String) -> Result<(), String> {
    preference::choose(&hub.root, &id)
}

fn model(id: &str) -> Result<&'static Model, String> {
    catalog::find(id).ok_or_else(|| "That model is not offered.".to_string())
}

#[tauri::command]
pub(crate) async fn cutout_install(hub: Shared<'_>, id: String, progress: Channel<String>) -> Result<(), String> {
    let (root, model) = (hub.root.clone(), model(&id)?);
    tauri::async_runtime::spawn_blocking(move || install::install(&root, model, &|text| {
        let _ = progress.send(text);
    }))
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn cutout_remove(hub: Shared<'_>, id: String) -> Result<(), String> {
    let (root, model) = (hub.root.clone(), model(&id)?);
    tauri::async_runtime::spawn_blocking(move || install::remove(&root, model)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) fn cutout_cancel() {
    install::cancel();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Timing {
    id: String,
    /// Milliseconds for one picture on the processor, and on the graphics card if it can.
    processor_ms: f32,
    card_ms: Option<f32>,
    /// The most outlines a second the best of those could make.
    rate: u32,
}

/// Times an installed model on this computer, so the picker can say what it will really do.
#[tauri::command]
pub(crate) async fn cutout_benchmark(hub: Shared<'_>, id: String) -> Result<Timing, String> {
    let (root, model) = (hub.root.clone(), model(&id)?);
    tauri::async_runtime::spawn_blocking(move || {
        if !install::usable(&root, model) {
            return Err("Download this model first.".to_string());
        }
        let environment = runtime::environment(&install::library(&root))?;
        let path = install::model_path(&root, model);
        let cores = std::thread::available_parallelism().map_or(2, |count| count.get());
        let threads = (cores / 2).clamp(1, 4);
        // The size the model starts at on a computer of this strength.
        let size = model.sizes[usize::from(cores < 4 && model.kind != catalog::Kind::Selfie)];
        let processor_ms = runtime::time_it(environment, model, &path, size, false, threads)?;
        let card_ms = if model.gpu && runtime::can_accelerate() {
            match runtime::time_it(environment, model, &path, size, true, threads) {
                Ok(ms) => Some(ms),
                Err(_) => {
                    runtime::card_failed();
                    None
                }
            }
        } else {
            None
        };
        let best = card_ms.map_or(processor_ms, |card| card.min(processor_ms));
        Ok(Timing { id: model.id.into(), processor_ms, card_ms, rate: (1000.0 / best.max(1.0)).min(60.0) as u32 })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) fn cutout_backdrops(hub: Shared<'_>) -> Vec<Item> {
    hub.library.list()
}

#[tauri::command]
pub(crate) async fn cutout_backdrop_add(hub: Shared<'_>, path: String) -> Result<Item, String> {
    let hub = hub.inner().clone();
    tauri::async_runtime::spawn_blocking(move || hub.library.import(&PathBuf::from(path))).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) fn cutout_backdrop_remove(hub: Shared<'_>, id: String) -> Result<(), String> {
    hub.library.remove(&id)
}
