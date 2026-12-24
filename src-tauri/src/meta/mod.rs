//! Publishing to Facebook and Instagram. One Facebook sign-in, through Facebook's
//! own page in the person's browser, connects every Page they choose and the
//! Instagram professional account linked to each. Clips are then published as
//! Reels to any of them, straight away, with the title and description.
//!
//! MiniVidCut has no server. The Page tokens never leave this PC (they sit in
//! Windows Credential Manager) and the video goes from this PC to Meta.

mod api;
mod oauth;
mod store;

use crate::{
    tiktok::{JobDone, Release},
    video::background,
    youtube::{api::Failure, sessions::Receipt},
};
use api::{Broker, Credentials, Endpoints, Post, NOT_CONFIGURED};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use store::{Account, AccountStore, Kind, KeyringVault};
use tauri::{ipc::Channel as Events, AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

type Result<T> = std::result::Result<T, String>;

const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
/// Instagram captions stop at 2,200 characters; Facebook's limit is far higher.
const CAPTION_LIMIT: usize = 2200;
const TITLE_LIMIT: usize = 100;

pub struct MetaState {
    broker: Arc<Broker>,
    connecting: Arc<AtomicBool>,
    cancel_connect: Arc<AtomicBool>,
    uploads: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl Default for MetaState {
    fn default() -> Self {
        let client = api::client(true, false).expect("could not build the Meta client");
        let upload_client = api::client(true, true).expect("could not build the Meta upload client");
        Self {
            broker: Arc::new(Broker::new(client, upload_client, Endpoints::meta(), Credentials::from_build(), Arc::new(KeyringVault))),
            connecting: Arc::default(),
            cancel_connect: Arc::default(),
            uploads: Arc::default(),
        }
    }
}

fn account_store(app: &AppHandle) -> Result<AccountStore> {
    app.path()
        .app_local_data_dir()
        .map(AccountStore::new)
        .map_err(|_| "Could not find the app’s data folder.".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// False when this build has no Meta app credentials, so there is nothing to connect to.
    configured: bool,
    accounts: Vec<Account>,
}

#[tauri::command]
pub fn meta_status(app: AppHandle, state: State<'_, MetaState>) -> Result<Status> {
    Ok(Status {
        configured: state.broker.credentials.is_some(),
        accounts: account_store(&app)?.list(),
    })
}

/// Opens the browser to sign in, waits for Facebook to send it back, and saves
/// every Page the person shared plus the Instagram account linked to each.
/// Connecting again refreshes what is already connected.
#[tauri::command]
pub async fn meta_connect(app: AppHandle, state: State<'_, MetaState>) -> Result<Vec<Account>> {
    let broker = state.broker.clone();
    let credentials = broker.credentials.clone().ok_or_else(|| NOT_CONFIGURED.to_string())?;
    // A sign-in the page that started it has since forgotten (it can be reopened
    // while the browser is still waiting) is ended so this one can take over.
    let mut waited = 0;
    while state.connecting.swap(true, Ordering::SeqCst) {
        waited += 1;
        if waited > 60 {
            return Err("A Facebook sign-in is already open.".into());
        }
        state.cancel_connect.store(true, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let _release = Release(state.connecting.clone());
    state.cancel_connect.store(false, Ordering::SeqCst);

    let listener = oauth::listen()?;
    let csrf = crate::youtube::oauth::random_token(16)?;
    let redirect = oauth::redirect_uri();
    app.opener()
        .open_url(oauth::authorization_url(&credentials.app_id, &redirect, &csrf), None::<&str>)
        .map_err(|_| "Could not open your browser.".to_string())?;

    let cancel = state.cancel_connect.clone();
    let code = background(move || oauth::wait_for_code(&listener, &csrf, &cancel, SIGN_IN_TIMEOUT)).await?;

    let user_token = broker.exchange_code(&code, &redirect).await.map_err(Failure::message)?;
    let granted = broker.granted_permissions(&user_token).await.map_err(Failure::message)?;
    if !api::has_scopes(&granted, &api::REQUIRED_SCOPES) {
        return Err("MiniVidCut needs the Facebook permissions to see your Pages and post to them. Connect again and leave them ticked.".into());
    }
    let with_instagram = api::has_scopes(&granted, &api::INSTAGRAM_SCOPES);
    let pages = broker.list_pages(&user_token).await.map_err(Failure::message)?;
    if pages.is_empty() {
        return Err("No Facebook Pages were shared. Connect again and choose the Pages to use.".into());
    }

    let mut accounts = Vec::new();
    for page in &pages {
        accounts.push(Account {
            id: page.id.clone(),
            name: page.name.clone(),
            kind: Kind::Facebook,
            page_id: page.id.clone(),
            handle: None,
            avatar: match &page.picture {
                Some(picture) => broker.fetch_avatar(picture).await,
                None => None,
            },
        });
        if let Some(instagram) = page.instagram.as_ref().filter(|_| with_instagram) {
            accounts.push(Account {
                id: instagram.id.clone(),
                name: if instagram.name.trim().is_empty() { instagram.username.clone() } else { instagram.name.clone() },
                kind: Kind::Instagram,
                page_id: page.id.clone(),
                handle: Some(instagram.username.clone()).filter(|name| !name.is_empty()).map(|name| format!("@{name}")),
                avatar: match &instagram.picture {
                    Some(picture) => broker.fetch_avatar(picture).await,
                    None => None,
                },
            });
        }
    }
    // Ids come from Meta; anything unsafe to use as a key is dropped rather than trusted.
    accounts.retain(|account| crate::youtube::store::valid_channel_id(&account.id) && crate::youtube::store::valid_channel_id(&account.page_id));
    if accounts.is_empty() {
        return Err("Facebook sent Pages MiniVidCut couldn’t use.".into());
    }

    let store = account_store(&app)?;
    let known: Vec<String> = store.list().into_iter().map(|account| account.page_id).collect();
    let (mut saved, mut unsaved, mut first_error) = (Vec::new(), Vec::new(), None);
    for page in pages.iter().filter(|page| accounts.iter().any(|account| account.page_id == page.id)) {
        match broker.vault.save(&page.id, &page.token) {
            Ok(()) => saved.push(page.id.clone()),
            Err(error) => {
                unsaved.push(page.id.clone());
                first_error.get_or_insert(error);
            }
        }
    }
    // A Page whose token could not be kept cannot publish, so it is not listed.
    accounts.retain(|account| !unsaved.contains(&account.page_id));
    if accounts.is_empty() {
        return Err(first_error.unwrap_or_else(|| "Could not save the Facebook sign-in securely.".into()));
    }
    if let Err(error) = store.upsert_all(&accounts) {
        for page in saved.iter().filter(|page| !known.contains(page)) {
            let _ = broker.vault.remove(page);
        }
        return Err(error);
    }
    Ok(accounts)
}

#[tauri::command]
pub fn meta_cancel_connect(state: State<'_, MetaState>) {
    state.cancel_connect.store(true, Ordering::SeqCst);
}

/// Forgets an account on this PC. The person can also remove MiniVidCut's
/// access in Facebook's own settings.
#[tauri::command]
pub fn meta_disconnect(app: AppHandle, state: State<'_, MetaState>, account_id: String) -> Result<()> {
    if !crate::youtube::store::valid_channel_id(&account_id) {
        return Err("That account isn’t connected.".into());
    }
    let store = account_store(&app)?;
    let page = store.list().into_iter().find(|account| account.id == account_id).map(|account| account.page_id);
    let left = store.remove(&account_id)?;
    // The Page's token goes once neither its Facebook nor its Instagram account is left.
    if let Some(page) = page.filter(|page| !left.iter().any(|account| &account.page_id == page)) {
        state.broker.vault.remove(&page)?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    video_id: String,
    url: String,
}

#[derive(Serialize)]
pub struct UploadProgress {
    sent: u64,
    total: u64,
}

fn clip_text(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect::<String>().trim().to_string()
}

/// Publishes one exported video to a connected Page or Instagram account.
/// Progress comes through `progress`; `job_id` is what `meta_cancel_upload` stops.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn meta_upload(
    app: AppHandle,
    state: State<'_, MetaState>,
    account_id: String,
    path: PathBuf,
    title: String,
    caption: String,
    publish_at: Option<i64>,
    progress: Events<UploadProgress>,
    job_id: String,
) -> Result<Published> {
    let account = account_store(&app)?
        .list()
        .into_iter()
        .find(|saved| saved.id == account_id)
        .ok_or_else(|| "That account isn’t connected. Connect it in Settings first.".to_string())?;
    if !path.is_absolute() || !path.is_file() {
        return Err("The clip can’t be found.".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut running = state.uploads.lock().map_err(|error| error.to_string())?;
        if running.contains_key(&job_id) {
            return Err("That upload is already running.".into());
        }
        running.insert(job_id.clone(), cancel.clone());
    }
    let _done = JobDone::new(state.uploads.clone(), job_id);

    let post = Post { caption: clip_text(&caption, CAPTION_LIMIT), title: clip_text(&title, TITLE_LIMIT), publish_at };
    let data = app.path().app_local_data_dir().map_err(|_| "Could not find the app’s data folder.".to_string())?;
    let receipt = Receipt::open(&data, &account.id, &path);
    let earlier = receipt.earlier();
    if let Some(id) = earlier.as_ref().and_then(|earlier| earlier.video.clone()) {
        let url = if account.kind == Kind::Facebook { format!("https://www.facebook.com/reel/{id}") } else { "https://www.instagram.com/".into() };
        return Ok(Published { video_id: id, url });
    }
    let sent: api::Progress = Arc::new(move |sent, total| {
        let _ = progress.send(UploadProgress { sent, total });
    });
    let published = state
        .broker
        .publish_once(&account, &post, &path, &cancel, sent, earlier.as_ref().map(|earlier| earlier.session.as_str()), &|name| receipt.note(name))
        .await
        .map_err(Failure::upload_message)?;
    receipt.arrived(&published.id);
    Ok(Published { video_id: published.id, url: published.url })
}

#[tauri::command]
pub fn meta_cancel_upload(state: State<'_, MetaState>, job_id: String) -> Result<()> {
    let jobs = state.uploads.lock().map_err(|error| error.to_string())?;
    if let Some(cancel) = jobs.get(&job_id) {
        cancel.store(true, Ordering::SeqCst);
    }
    Ok(())
}
