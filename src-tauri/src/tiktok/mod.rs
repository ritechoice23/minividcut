//! Publishing to TikTok. People connect one or more TikTok accounts, each
//! through TikTok's own sign-in in their browser, and then send exported clips
//! to any of them as drafts in the TikTok app's inbox, where the person adds
//! the caption and posts.
//!
//! MiniVidCut has no server. The sign-in tokens never leave this PC (they sit
//! in Windows Credential Manager) and the video goes from this PC to TikTok.

mod api;
mod oauth;
mod store;

use crate::{video::background, youtube::api::Failure};
use api::{Broker, Credentials, Endpoints, NOT_CONFIGURED};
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
use store::{Account, AccountStore, KeyringVault};
use tauri::{ipc::Channel as Events, AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

type Result<T> = std::result::Result<T, String>;

const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

pub struct TikTokState {
    broker: Arc<Broker>,
    connecting: Arc<AtomicBool>,
    cancel_connect: Arc<AtomicBool>,
    uploads: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl Default for TikTokState {
    fn default() -> Self {
        let client = api::client(true, false).expect("could not build the TikTok client");
        let upload_client = api::client(true, true).expect("could not build the TikTok upload client");
        Self {
            broker: Arc::new(Broker::new(client, upload_client, Endpoints::tiktok(), Credentials::from_build(), Arc::new(KeyringVault))),
            connecting: Arc::default(),
            cancel_connect: Arc::default(),
            uploads: Arc::default(),
        }
    }
}

/// Clears a flag when dropped, so a failed sign-in never leaves the next one blocked.
struct Release(Arc<AtomicBool>);

impl Drop for Release {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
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
    /// False when this build has no TikTok credentials, so there is nothing to connect to.
    configured: bool,
    accounts: Vec<Account>,
}

#[tauri::command]
pub fn tiktok_status(app: AppHandle, state: State<'_, TikTokState>) -> Result<Status> {
    Ok(Status {
        configured: state.broker.credentials.is_some(),
        accounts: account_store(&app)?.list(),
    })
}

/// Opens the browser to sign in, waits for TikTok to send it back, and saves the
/// account. Connecting the same account again just refreshes its sign-in.
#[tauri::command]
pub async fn tiktok_connect(app: AppHandle, state: State<'_, TikTokState>) -> Result<Account> {
    let broker = state.broker.clone();
    let credentials = broker.credentials.clone().ok_or_else(|| NOT_CONFIGURED.to_string())?;
    if state.connecting.swap(true, Ordering::SeqCst) {
        return Err("A TikTok sign-in is already open.".into());
    }
    let _release = Release(state.connecting.clone());
    state.cancel_connect.store(false, Ordering::SeqCst);

    let listener = oauth::listen()?;
    let pkce = oauth::Pkce::new()?;
    let csrf = crate::youtube::oauth::random_token(16)?;
    let address = oauth::authorization_url(&credentials.client_key, &pkce.challenge, &csrf);
    app.opener()
        .open_url(address, None::<&str>)
        .map_err(|_| "Could not open your browser.".to_string())?;

    let cancel = state.cancel_connect.clone();
    let code = background(move || oauth::wait_for_code(&listener, &csrf, &cancel, SIGN_IN_TIMEOUT)).await?;

    let tokens = broker
        .exchange_code(&code, &pkce.verifier, &oauth::redirect_uri())
        .await
        .map_err(Failure::message)?;
    if !api::has_required_scopes(&tokens.scopes) {
        return Err("MiniVidCut needs both TikTok permissions to send videos. Connect again and leave them ticked.".into());
    }
    let (mut account, picture) = broker.fetch_account(&tokens.access).await.map_err(Failure::message)?;
    if let Some(picture) = picture {
        account.avatar = broker.fetch_avatar(&picture).await;
    }

    let store = account_store(&app)?;
    let known = store.list().iter().any(|saved| saved.id == account.id);
    broker.vault.save(&account.id, &tokens.refresh)?;
    if let Err(error) = store.upsert(account.clone()) {
        if !known {
            let _ = broker.vault.remove(&account.id);
        }
        return Err(error);
    }
    broker.remember(&account.id, &tokens.access, tokens.expires_in);
    Ok(account)
}

#[tauri::command]
pub fn tiktok_cancel_connect(state: State<'_, TikTokState>) {
    state.cancel_connect.store(true, Ordering::SeqCst);
}

/// Forgets an account on this PC. The person can also remove MiniVidCut's
/// access in TikTok's own settings.
#[tauri::command]
pub fn tiktok_disconnect(app: AppHandle, state: State<'_, TikTokState>, account_id: String) -> Result<()> {
    if !crate::youtube::store::valid_channel_id(&account_id) {
        return Err("That account isn’t connected.".into());
    }
    state.broker.vault.remove(&account_id)?;
    account_store(&app)?.remove(&account_id)?;
    state.broker.forget(&account_id);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    video_id: String,
    /// TikTok drafts have no public address, so this opens the person's TikTok inbox page.
    url: String,
}

#[derive(Serialize)]
pub struct UploadProgress {
    sent: u64,
    total: u64,
}

struct JobDone {
    jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    id: String,
}

impl Drop for JobDone {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.jobs.lock() {
            jobs.remove(&self.id);
        }
    }
}

/// Sends one exported video to a connected account's TikTok inbox. Progress
/// comes through `progress`; `job_id` is what `tiktok_cancel_upload` stops.
#[tauri::command]
pub async fn tiktok_upload(
    app: AppHandle,
    state: State<'_, TikTokState>,
    account_id: String,
    path: PathBuf,
    progress: Events<UploadProgress>,
    job_id: String,
) -> Result<Published> {
    if !account_store(&app)?.list().iter().any(|saved| saved.id == account_id) {
        return Err("That account isn’t connected. Connect it in Settings first.".into());
    }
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
    let _done = JobDone { jobs: state.uploads.clone(), id: job_id };

    let publish_id = state
        .broker
        .upload(&account_id, &path, &cancel, |sent, total| {
            let _ = progress.send(UploadProgress { sent, total });
        })
        .await
        .map_err(Failure::message)?;
    Ok(Published {
        video_id: publish_id,
        url: "https://www.tiktok.com/tiktokstudio/content".into(),
    })
}

#[derive(Serialize)]
pub struct VideoCheck {
    /// "ready" (in the drafts), "posted", "working" or "failed".
    state: &'static str,
    message: String,
}

/// Asks TikTok what became of a video that was sent, so the person does not have
/// to guess whether it arrived.
#[tauri::command]
pub async fn tiktok_check_video(app: AppHandle, state: State<'_, TikTokState>, account_id: String, publish_id: String) -> Result<VideoCheck> {
    if !account_store(&app)?.list().iter().any(|saved| saved.id == account_id) {
        return Err("That account isn’t connected.".into());
    }
    if publish_id.is_empty() || publish_id.len() > 200 || !publish_id.chars().all(|c| c.is_ascii_alphanumeric() || "~._-".contains(c)) {
        return Err("That isn’t a TikTok video id.".into());
    }
    let (status, reason) = state.broker.publish_status(&account_id, &publish_id).await.map_err(Failure::message)?;
    Ok(match status.as_str() {
        "SEND_TO_USER_INBOX" => VideoCheck { state: "ready", message: "It’s in your TikTok drafts. Open the TikTok app and check Inbox.".into() },
        "PUBLISH_COMPLETE" => VideoCheck { state: "posted", message: "It has been posted on TikTok.".into() },
        "FAILED" => VideoCheck { state: "failed", message: if reason.is_empty() { "TikTok couldn’t process the video.".into() } else { format!("TikTok couldn’t process the video ({reason}).") } },
        "" => VideoCheck { state: "working", message: "TikTok has no record of it yet.".into() },
        _ => VideoCheck { state: "working", message: "TikTok is still processing it. Check again in a minute.".into() },
    })
}

#[tauri::command]
pub fn tiktok_cancel_upload(state: State<'_, TikTokState>, job_id: String) -> Result<()> {
    let jobs = state.uploads.lock().map_err(|error| error.to_string())?;
    if let Some(cancel) = jobs.get(&job_id) {
        cancel.store(true, Ordering::SeqCst);
    }
    Ok(())
}
