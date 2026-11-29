//! Publishing straight to YouTube. People connect one or more channels, each
//! through Google's own sign-in in their browser, and then send exported clips
//! to any of them.
//!
//! MiniVidCut has no server. The sign-in tokens never leave this PC (they sit
//! in Windows Credential Manager) and the video goes from this PC to YouTube.

mod api;
mod oauth;
mod staging;
mod store;
mod upload;

#[cfg(test)]
mod testing;

use crate::video::background;
use api::{Broker, Credentials, Endpoints, Failure, NOT_CONFIGURED};
use serde::Serialize;
use std::{
    collections::HashMap,
    net::TcpListener,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use store::{valid_channel_id, Channel, ChannelStore, KeyringVault};
use tauri::{ipc::Channel as Events, AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use upload::{AccessTokens as _, Metadata, Uploader, VideoFile};

type Result<T> = std::result::Result<T, String>;

const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

pub struct YouTubeState {
    broker: Arc<Broker>,
    connecting: Arc<AtomicBool>,
    cancel_connect: Arc<AtomicBool>,
    uploads: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl Default for YouTubeState {
    fn default() -> Self {
        // The clients only fail to build if the system has no TLS support, which
        // would break the whole app, so a failure here is a startup bug.
        let client = api::api_client(true).expect("could not build the YouTube client");
        let upload_client = api::upload_client(true).expect("could not build the upload client");
        Self {
            broker: Arc::new(Broker::new(
                client,
                upload_client,
                Endpoints::google(),
                Credentials::from_build(),
                Arc::new(KeyringVault),
            )),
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

fn channel_store(app: &AppHandle) -> Result<ChannelStore> {
    app.path()
        .app_local_data_dir()
        .map(ChannelStore::new)
        .map_err(|_| "Could not find the app’s data folder.".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// False when this build has no Google credentials, so there is nothing to connect to.
    configured: bool,
    channels: Vec<Channel>,
}

#[tauri::command]
pub fn youtube_status(app: AppHandle, state: State<'_, YouTubeState>) -> Result<Status> {
    Ok(Status {
        configured: state.broker.credentials.is_some(),
        channels: channel_store(&app)?.list(),
    })
}

/// Opens the browser to sign in, waits for Google to send it back, and saves the
/// channel. Connecting the same channel again just refreshes its sign-in.
#[tauri::command]
pub async fn youtube_connect(app: AppHandle, state: State<'_, YouTubeState>) -> Result<Channel> {
    let broker = state.broker.clone();
    let credentials = broker
        .credentials
        .clone()
        .ok_or_else(|| NOT_CONFIGURED.to_string())?;
    if state.connecting.swap(true, Ordering::SeqCst) {
        return Err("A YouTube sign-in is already open.".into());
    }
    let _release = Release(state.connecting.clone());
    state.cancel_connect.store(false, Ordering::SeqCst);

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|_| "Could not start the sign-in. Try again.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let redirect = format!("http://127.0.0.1:{port}/");
    let pkce = oauth::Pkce::new()?;
    let csrf = oauth::random_token(16)?;
    let address = oauth::authorization_url(&credentials.client_id, &redirect, &pkce.challenge, &csrf);
    app.opener()
        .open_url(address, None::<&str>)
        .map_err(|_| "Could not open your browser.".to_string())?;

    let cancel = state.cancel_connect.clone();
    let code = background(move || oauth::wait_for_code(&listener, &csrf, &cancel, SIGN_IN_TIMEOUT))
        .await?;

    let tokens = broker
        .exchange_code(&code, &pkce.verifier, &redirect)
        .await
        .map_err(Failure::message)?;
    if !api::has_required_scopes(&tokens.scopes) {
        return Err(
            "MiniVidCut needs both YouTube permissions to upload. Connect again and leave them ticked."
                .into(),
        );
    }
    let refresh = tokens
        .refresh
        .clone()
        .ok_or("Google didn’t keep the sign-in. Connect again and approve every permission.")?;
    let (mut channel, picture) = broker
        .fetch_channel(&tokens.access)
        .await
        .map_err(Failure::message)?;
    if let Some(picture) = picture {
        channel.avatar = broker.fetch_avatar(&picture).await;
    }

    let store = channel_store(&app)?;
    let known = store.list().iter().any(|saved| saved.id == channel.id);
    broker.vault.save(&channel.id, &refresh)?;
    if let Err(error) = store.upsert(channel.clone()) {
        if !known {
            let _ = broker.vault.remove(&channel.id);
        }
        return Err(error);
    }
    broker.remember(&channel.id, &tokens.access, tokens.expires_in);
    Ok(channel)
}

#[tauri::command]
pub fn youtube_cancel_connect(state: State<'_, YouTubeState>) {
    state.cancel_connect.store(true, Ordering::SeqCst);
}

/// Forgets a channel on this PC and asks Google to stop honouring its sign-in.
#[tauri::command]
pub async fn youtube_disconnect(
    app: AppHandle,
    state: State<'_, YouTubeState>,
    channel_id: String,
) -> Result<()> {
    if !valid_channel_id(&channel_id) {
        return Err("That channel isn’t connected.".into());
    }
    let broker = state.broker.clone();
    let saved = broker.vault.load(&channel_id).ok().flatten();
    broker.vault.remove(&channel_id)?;
    channel_store(&app)?.remove(&channel_id)?;
    broker.forget(&channel_id);
    if let Some(token) = saved {
        broker.revoke(&token).await;
    }
    Ok(())
}

struct ChannelTokens {
    broker: Arc<Broker>,
    channel: String,
}

impl upload::AccessTokens for ChannelTokens {
    async fn token(&self) -> std::result::Result<String, Failure> {
        self.broker.access_token(&self.channel).await
    }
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

/// Uploads one exported video to a connected channel. Progress comes through
/// `progress`; `job_id` is what `youtube_cancel_upload` stops.
#[tauri::command]
pub async fn youtube_upload(
    app: AppHandle,
    state: State<'_, YouTubeState>,
    channel_id: String,
    path: PathBuf,
    metadata: Metadata,
    progress: Events<UploadProgress>,
    job_id: String,
) -> Result<Published> {
    if !channel_store(&app)?.list().iter().any(|saved| saved.id == channel_id) {
        return Err("That channel isn’t connected. Connect it in Settings first.".into());
    }
    metadata.validate()?;
    let file = VideoFile::open(&path)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut running = state.uploads.lock().map_err(|error| error.to_string())?;
        if running.contains_key(&job_id) {
            return Err("That upload is already running.".into());
        }
        running.insert(job_id.clone(), cancel.clone());
    }
    let _done = JobDone {
        jobs: state.uploads.clone(),
        id: job_id,
    };

    let broker = state.broker.clone();
    let uploader = Uploader::new(
        broker.upload_client.clone(),
        broker.endpoints.upload.clone(),
    );
    let tokens = ChannelTokens {
        broker,
        channel: channel_id,
    };
    // Fail early, with the sign-in message, if the saved sign-in no longer works.
    tokens.token().await.map_err(Failure::message)?;
    let uploaded = uploader
        .upload(&tokens, &file, &metadata, &cancel, |sent, total| {
            let _ = progress.send(UploadProgress { sent, total });
        })
        .await
        .map_err(Failure::message)?;
    Ok(Published {
        url: format!("https://youtu.be/{}", uploaded.video_id),
        video_id: uploaded.video_id,
    })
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

/// A fresh temporary folder to export clips into when they are only going to be
/// uploaded. The folder is cleaned up as each upload finishes.
#[tauri::command]
pub fn youtube_stage_folder(app: AppHandle) -> Result<String> {
    let data = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Could not find the app’s data folder.".to_string())?;
    let folder = staging::new_folder(&staging::root_in(&data), &oauth::random_token(12)?)?;
    Ok(folder.to_string_lossy().into_owned())
}

/// Deletes a temporary clip once YouTube has it. Only files made by
/// `youtube_stage_folder` can be deleted this way.
#[tauri::command]
pub fn youtube_discard_staged(app: AppHandle, path: PathBuf) -> Result<()> {
    let data = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Could not find the app’s data folder.".to_string())?;
    staging::discard(&staging::root_in(&data), &path)
}

#[tauri::command]
pub fn youtube_cancel_upload(state: State<'_, YouTubeState>, job_id: String) -> Result<()> {
    let jobs = state.uploads.lock().map_err(|error| error.to_string())?;
    if let Some(cancel) = jobs.get(&job_id) {
        cancel.store(true, Ordering::SeqCst);
    }
    Ok(())
}

/// Talks to the real Google and YouTube. Never runs by itself.
#[cfg(test)]
mod live {
    use super::*;
    use crate::youtube::store::{MemoryVault, Vault};
    use upload::Privacy;

    /// Signs in through your browser, then uploads one PRIVATE test video to the
    /// channel you pick. Set MINIVIDCUT_LIVE_VIDEO to an .mp4 and run:
    /// cargo test live_sign_in_and_private_upload -- --ignored --nocapture
    #[test]
    #[ignore = "opens your browser, signs in to YouTube and uploads one private test video"]
    fn live_sign_in_and_private_upload() {
        let video = std::env::var("MINIVIDCUT_LIVE_VIDEO").expect("set MINIVIDCUT_LIVE_VIDEO to an .mp4 file");
        let credentials = Credentials::from_build().expect("build with the YouTube credentials in src-tauri/.cargo/config.toml");
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let vault = Arc::new(MemoryVault::default());
            let broker = Arc::new(Broker::new(
                api::api_client(true).unwrap(),
                api::upload_client(true).unwrap(),
                Endpoints::google(),
                Some(credentials.clone()),
                vault.clone(),
            ));

            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            let redirect = format!("http://127.0.0.1:{port}/");
            let pkce = oauth::Pkce::new().unwrap();
            let state = oauth::random_token(16).unwrap();
            let address = oauth::authorization_url(&credentials.client_id, &redirect, &pkce.challenge, &state);
            eprintln!("\nSIGN-IN: opening your browser. If nothing opens, paste this address:\n{address}\n");
            let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &address]).spawn();

            let code = oauth::wait_for_code(&listener, &state, &AtomicBool::new(false), SIGN_IN_TIMEOUT).expect("sign-in finished");
            eprintln!("STEP 1 ok: Google sent the browser back with a code");
            let tokens = broker.exchange_code(&code, &pkce.verifier, &redirect).await.unwrap_or_else(|f| panic!("token exchange failed: {f:?}"));
            eprintln!("STEP 2 ok: code exchanged. granted scopes: {:?}", tokens.scopes);
            assert!(api::has_required_scopes(&tokens.scopes), "both permissions must stay ticked");
            let refresh = tokens.refresh.clone().expect("a refresh token");
            eprintln!("STEP 2 ok: a refresh token was issued ({} chars)", refresh.len());

            let (channel, picture) = broker.fetch_channel(&tokens.access).await.unwrap_or_else(|f| panic!("channel lookup failed: {f:?}"));
            eprintln!("STEP 3 ok: channel = {:?} handle = {:?} picture = {}", channel.title, channel.handle, picture.is_some());
            let avatar = match picture { Some(url) => broker.fetch_avatar(&url).await, None => None };
            eprintln!("STEP 3 ok: avatar downloaded = {}", avatar.is_some());

            vault.save(&channel.id, &refresh).unwrap();
            broker.remember(&channel.id, &tokens.access, tokens.expires_in);
            // A fresh broker has no cached token, so this proves the saved refresh token works.
            let again = Arc::new(Broker::new(api::api_client(true).unwrap(), api::upload_client(true).unwrap(), Endpoints::google(), Some(credentials), vault));
            let refreshed = again.access_token(&channel.id).await.unwrap_or_else(|f| panic!("refresh failed: {f:?}"));
            assert!(!refreshed.is_empty());
            eprintln!("STEP 4 ok: the saved refresh token produced a new access token");

            let file = VideoFile::open(std::path::Path::new(&video)).unwrap();
            let metadata = Metadata {
                title: "MiniVidCut test upload (safe to delete)".into(),
                description: "A 4-second generated test clip from MiniVidCut's upload test.".into(),
                tags: vec![],
                privacy: Privacy::Private,
                made_for_kids: false,
                publish_at: None,
            };
            metadata.validate().unwrap();
            let uploader = Uploader::new(again.upload_client.clone(), again.endpoints.upload.clone());
            let tokens = ChannelTokens { broker: again, channel: channel.id.clone() };
            let _ = tokens.token().await.unwrap();
            let uploaded = uploader
                .upload(&tokens, &file, &metadata, &AtomicBool::new(false), |sent, total| eprintln!("  uploaded {sent}/{total} bytes"))
                .await
                .unwrap_or_else(|f| panic!("upload failed: {f:?}"));
            eprintln!("STEP 5 ok: YouTube accepted the upload. video id = {}", uploaded.video_id);
            eprintln!("RESULT: https://youtu.be/{}  (private; delete it in YouTube Studio when done)", uploaded.video_id);
        });
    }
    /// `YYYY-MM-DDTHH:MM:SS.000Z` for a Unix time, so a test can schedule "two days from now".
    fn utc_text(seconds: i64) -> String {
        let days = seconds.div_euclid(86_400);
        let rest = seconds.rem_euclid(86_400);
        // Howard Hinnant's civil-from-days algorithm.
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let day = doy - (153 * mp + 2) / 5 + 1;
        let month = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = yoe + era * 400 + i64::from(month <= 2);
        format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z", rest / 3600, rest % 3600 / 60, rest % 60)
    }

    #[test]
    fn utc_text_round_trips_through_the_parser() {
        for seconds in [0, 86_399, 951_868_800, 1_796_144_400, 1_800_000_123] {
            assert_eq!(upload::parse_utc(&utc_text(seconds)), Some(seconds));
        }
        assert_eq!(utc_text(1_796_144_400), "2026-12-01T17:00:00.000Z");
    }

    /// Uses the channel already connected in the app (its sign-in is read from
    /// Windows Credential Manager) to upload one private video scheduled two days
    /// ahead, then asks YouTube what status it recorded. Set MINIVIDCUT_LIVE_VIDEO.
    /// cargo test live_scheduled_upload_with_the_saved_channel -- --ignored --nocapture
    #[test]
    #[ignore = "uploads one private, scheduled test video to the channel connected in the app"]
    fn live_scheduled_upload_with_the_saved_channel() {
        let video = std::env::var("MINIVIDCUT_LIVE_VIDEO").expect("set MINIVIDCUT_LIVE_VIDEO to an .mp4 file");
        let credentials = Credentials::from_build().expect("build with the YouTube credentials");
        let data = PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA")).join("com.minividcut.editor");
        let channels = ChannelStore::new(&data).list();
        let channel = channels.first().expect("connect a channel in the app first");
        eprintln!("CHANNEL: {} ({} connected)", channel.title, channels.len());
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let broker = Arc::new(Broker::new(
                api::api_client(true).unwrap(),
                api::upload_client(true).unwrap(),
                Endpoints::google(),
                Some(credentials),
                Arc::new(KeyringVault),
            ));
            let access = broker.access_token(&channel.id).await.unwrap_or_else(|f| panic!("the saved sign-in did not work: {f:?}"));
            eprintln!("STEP 1 ok: the saved sign-in produced an access token");

            let publish_at = utc_text(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64 + 2 * 86_400);
            let metadata = Metadata {
                title: "MiniVidCut scheduled test (safe to delete)".into(),
                description: "A 4-second generated clip that tests scheduled publishing.".into(),
                tags: vec![],
                // Public on purpose: a schedule must override this and keep the video private.
                privacy: Privacy::Public,
                made_for_kids: false,
                publish_at: Some(publish_at.clone()),
            };
            metadata.validate().unwrap();
            let file = VideoFile::open(std::path::Path::new(&video)).unwrap();
            let uploader = Uploader::new(broker.upload_client.clone(), broker.endpoints.upload.clone());
            let tokens = ChannelTokens { broker: broker.clone(), channel: channel.id.clone() };
            let uploaded = uploader
                .upload(&tokens, &file, &metadata, &AtomicBool::new(false), |sent, total| eprintln!("  uploaded {sent}/{total} bytes"))
                .await
                .unwrap_or_else(|f| panic!("upload failed: {f:?}"));
            eprintln!("STEP 2 ok: YouTube accepted the upload. video id = {}", uploaded.video_id);

            // Ask YouTube what it recorded.
            let response = broker
                .client
                .get(format!("{}/youtube/v3/videos?part=status&id={}", broker.endpoints.api, uploaded.video_id))
                .bearer_auth(&access)
                .send()
                .await
                .unwrap();
            let status = response.status().as_u16();
            let body: serde_json::Value = serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
            let recorded = &body["items"][0]["status"];
            eprintln!("STEP 3: YouTube says privacyStatus = {} publishAt = {} (asked for {publish_at})", recorded["privacyStatus"], recorded["publishAt"]);
            assert_eq!(status, 200, "{body}");
            assert_eq!(recorded["privacyStatus"], "private", "a scheduled video must be private until its time");
            assert_eq!(recorded["publishAt"].as_str().and_then(upload::parse_utc), upload::parse_utc(&publish_at), "YouTube recorded the same moment");
            eprintln!("RESULT: https://youtu.be/{}  (private, scheduled for {publish_at}; delete it in YouTube Studio when done)", uploaded.video_id);
        });
    }
}
