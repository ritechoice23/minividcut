//! Publishing straight to YouTube. People connect one or more channels, each
//! through Google's own sign-in in their browser, and then send exported clips
//! to any of them.
//!
//! MiniVidCut has no server. The sign-in tokens never leave this PC (they sit
//! in Windows Credential Manager) and the video goes from this PC to YouTube.

pub(crate) mod api;
pub(crate) mod broadcast;
pub(crate) mod oauth;
mod once;
pub(crate) mod sessions;
mod staging;
pub(crate) mod store;
pub(crate) mod thumbnail;
mod upload;

#[cfg(test)]
pub(crate) mod testing;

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
use sessions::Sessions;
use upload::{AccessTokens as _, Metadata, Uploader, VideoFile};

type Result<T> = std::result::Result<T, String>;

const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

pub struct YouTubeState {
    broker: Arc<Broker>,
    connecting: Arc<AtomicBool>,
    cancel_connect: Arc<AtomicBool>,
    uploads: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

/// Lets the Live tab go live on connected channels, and closes what an earlier run left open.
pub(crate) fn attach_live(app: &AppHandle) {
    let Ok(folder) = data_dir(app) else { return };
    let live = broadcast::YouTubeLive::new(app.state::<YouTubeState>().broker.clone(), folder.join("youtube-live.json"));
    crate::recording::commands::attach_youtube(app, live.clone());
    tauri::async_runtime::spawn(async move { live.sweep().await });
}

/// The connected channels with these ids that may go live, as (id, name).
pub(crate) fn live_channels(app: &AppHandle, ids: &[String]) -> Result<Vec<(String, String)>> {
    let known = channel_store(app)?.list();
    ids.iter()
        .map(|id| match known.iter().find(|channel| channel.id == *id) {
            Some(channel) if channel.live => Ok((channel.id.clone(), channel.title.clone())),
            Some(channel) => Err(format!("Allow live on {} first.", channel.title)),
            None => Err("That channel isn’t connected.".into()),
        })
        .collect()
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
/// channel. Connecting the same channel again just refreshes its sign-in. `live` also asks to
/// go live on it, which uploading never needs.
#[tauri::command]
pub async fn youtube_connect(app: AppHandle, state: State<'_, YouTubeState>, live: Option<bool>) -> Result<Channel> {
    let wants_live = live.unwrap_or(false);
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
    let address = oauth::authorization_url(&credentials.client_id, &redirect, &pkce.challenge, &csrf, wants_live);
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
    channel.live = api::may_go_live(&tokens.scopes);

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
    // Without its sign-in the broadcast could not be ended.
    if crate::recording::commands::live_on(&app, &channel_id) {
        return Err("This channel is live. End the stream before disconnecting it.".into());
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

pub(crate) fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map_err(|_| "Could not find the app’s data folder.".to_string())
}

/// Uploads one exported video to a connected channel. Progress comes through
/// `progress`; `job_id` is what `youtube_cancel_upload` stops.
///
/// An upload that was interrupted (connection lost, app closed, PC restarted)
/// is picked up where YouTube left off the next time the same file is uploaded,
/// instead of starting again. A file that may have arrived already is never sent
/// before YouTube has been asked about it; `known` are the videos of this channel that
/// are other clips.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn youtube_upload(
    app: AppHandle,
    state: State<'_, YouTubeState>,
    streams: State<'_, crate::streams::Streams>,
    channel_id: String,
    path: PathBuf,
    metadata: Metadata,
    progress: Events<UploadProgress>,
    job_id: String,
    stream: Option<String>,
    known: Option<Vec<String>>,
) -> Result<Published> {
    if !channel_store(&app)?.list().iter().any(|saved| saved.id == channel_id) {
        return Err("That channel isn’t connected. Connect it in Settings first.".into());
    }
    metadata.validate()?;
    // A clip that is still being exported can be uploaded as it is made. If it has
    // been dropped since (the export ended, or started over), the caller falls
    // back to the finished file.
    let file = match stream.as_deref() {
        Some(id) => VideoFile::growing(streams.get(id).ok_or_else(|| api::STREAM_LOST.to_string())?)?,
        None => VideoFile::open(&path)?,
    };
    let growing = file.growth.is_some();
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
    tokens.token().await.map_err(Failure::upload_message)?;
    let sessions = Arc::new(Sessions::new(data_dir(&app)?));
    let details = metadata.fingerprint();
    let key = |details: &str| sessions::upload_key(&tokens.channel, &file.path, file.len, file.modified, details);
    // A clip that is still being made has nothing to pick up. Once it is finished, its upload is
    // kept under the finished file, which is what a second try sends. So if YouTube takes the
    // whole video and its answer is lost, that try asks first instead of posting it twice.
    let earlier = if growing {
        None
    } else {
        let now = unix_now();
        // Versions before 2.0 kept it under the details as well.
        sessions.find(&key(""), now).or_else(|| sessions.find(&key(&details), now).map(|found| sessions::Attempt { details: details.clone(), ..found }))
    };
    let kept = Arc::new(Mutex::new((!growing).then(|| key(""))));
    let remember = {
        let (sessions, kept) = (sessions.clone(), kept.clone());
        let channel = tokens.channel.clone();
        let growth = file.growth.clone();
        move |address: &str| {
            let Ok(mut kept) = kept.lock() else { return };
            if kept.is_none() {
                *kept = growth.as_ref().and_then(|growth| finished_key(&channel, growth));
            }
            if let Some(key) = kept.as_ref() {
                let _ = sessions.put(key, address, &details, unix_now());
            }
        }
    };
    let job = once::Job { broker: &tokens.broker, channel: &tokens.channel, known: &known.unwrap_or_default(), uploader: &uploader };
    let outcome = job
        .send(&tokens, &file, &metadata, &cancel, earlier, remember, |sent, total| {
            let _ = progress.send(UploadProgress { sent, total });
        })
        .await;
    // Deliberately stopped: nothing to pick up later. One that arrived is noted, in case the app
    // closes before the queue is saved. Anything else (a dropped connection, the daily limit, a
    // sign-in problem) keeps its place.
    if let Some(key) = kept.lock().ok().and_then(|kept| kept.clone()) {
        match &outcome {
            Ok(uploaded) => drop(sessions.arrived(&key, &uploaded.video_id, unix_now())),
            Err(Failure::Canceled) => sessions.remove(&key),
            Err(_) => {}
        }
    }
    let uploaded = outcome.map_err(Failure::upload_message)?;
    Ok(Published {
        url: format!("https://youtu.be/{}", uploaded.video_id),
        video_id: uploaded.video_id,
    })
}

/// What the upload of a clip sent as it was made is remembered by once the clip is finished:
/// the same as uploading the finished file.
fn finished_key(channel: &str, growth: &crate::streams::Growth) -> Option<String> {
    let file = VideoFile::open(&growth.saved()?).ok()?;
    Some(sessions::upload_key(channel, &file.path, file.len, file.modified, ""))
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

/// When a connected channel already has videos waiting to go public (RFC 3339
/// times), so a new schedule can avoid taking the same moments.
#[tauri::command]
pub async fn youtube_scheduled(state: State<'_, YouTubeState>, channel_id: String) -> Result<Vec<String>> {
    if !valid_channel_id(&channel_id) {
        return Err("That channel isn’t connected. Connect it in Settings first.".into());
    }
    let broker = &state.broker;
    let access = broker.access_token(&channel_id).await.map_err(Failure::message)?;
    broker.scheduled_times(&access, &channel_id).await.map_err(Failure::message)
}

/// The videos already on a connected channel, so the same one is not uploaded twice.
#[tauri::command]
pub async fn youtube_uploads(state: State<'_, YouTubeState>, channel_id: String) -> Result<api::Uploads> {
    if !valid_channel_id(&channel_id) {
        return Err("That channel isn’t connected. Connect it in Settings first.".into());
    }
    let broker = &state.broker;
    let access = broker.access_token(&channel_id).await.map_err(Failure::message)?;
    broker.uploads(&access, &channel_id).await.map_err(Failure::message)
}

/// Which of these files still exist, so uploads left over from last time are
/// only offered again when their clips are still there.
#[tauri::command]
pub fn youtube_files_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths
        .iter()
        .take(1000)
        .map(|path| path.is_absolute() && path.is_file())
        .collect()
}

/// A fresh temporary folder to export clips into when they are only going to be
/// uploaded. The folder is cleaned up as each upload finishes.
#[tauri::command]
pub fn youtube_stage_folder(app: AppHandle) -> Result<String> {
    let data = data_dir(&app)?;
    let folder = staging::new_folder(&staging::root_in(&data), &oauth::random_token(12)?)?;
    Ok(folder.to_string_lossy().into_owned())
}

/// Deletes a temporary clip once YouTube has it. Only files made by
/// `youtube_stage_folder` can be deleted this way.
#[tauri::command]
pub fn youtube_discard_staged(app: AppHandle, path: PathBuf) -> Result<()> {
    staging::discard(&staging::root_in(&data_dir(&app)?), &path)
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
            let address = oauth::authorization_url(&credentials.client_id, &redirect, &pkce.challenge, &state, false);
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
                .upload(&tokens, &file, &metadata, &AtomicBool::new(false), None, |_| {}, |sent, total| eprintln!("  uploaded {sent}/{total} bytes"))
                .await
                .unwrap_or_else(|f| panic!("upload failed: {f:?}"));
            eprintln!("STEP 5 ok: YouTube accepted the upload. video id = {}", uploaded.video_id);
            eprintln!("RESULT: https://youtu.be/{}  (private; delete it in YouTube Studio when done)", uploaded.video_id);
        });
    }
    use super::broadcast::utc_text;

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
                .upload(&tokens, &file, &metadata, &AtomicBool::new(false), None, |_| {}, |sent, total| eprintln!("  uploaded {sent}/{total} bytes"))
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
    /// Uploads a clip WHILE ffmpeg is still writing it (fragmented MP4, total size
    /// unknown until the end) to the channel connected in the app, then waits for
    /// YouTube to finish processing it. Set MINIVIDCUT_LIVE_CODEC=hevc for the
    /// app's default "Compact" codec, otherwise it uses H.264.
    /// cargo test live_streamed_upload_with_the_saved_channel -- --ignored --nocapture
    #[test]
    #[ignore = "uploads one private test video to the channel connected in the app"]
    fn live_streamed_upload_with_the_saved_channel() {
        let credentials = Credentials::from_build().expect("build with the YouTube credentials");
        let data = PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA")).join("com.minividcut.editor");
        let channels = ChannelStore::new(&data).list();
        let channel = channels.first().expect("connect a channel in the app first");
        let hevc = std::env::var("MINIVIDCUT_LIVE_CODEC").is_ok_and(|codec| codec == "hevc");
        eprintln!("CHANNEL: {} · codec: {}", channel.title, if hevc { "HEVC (hvc1)" } else { "H.264" });
        let folder = tempfile::tempdir().unwrap();
        let output = folder.path().join("streaming.mp4");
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

            // ffmpeg writes in real time (-re), so the file really does grow during the upload.
            let mut args: Vec<&str> = vec![
                "-hide_banner", "-loglevel", "error", "-y",
                "-re", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30",
                "-re", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                "-t", "24", "-g", "60",
            ];
            if hevc {
                args.extend(["-c:v", "libx265", "-preset", "veryfast", "-crf", "24", "-tag:v", "hvc1", "-x265-params", "log-level=error"]);
            } else {
                args.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"]);
            }
            args.extend(["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4"]);
            let mut encoder = crate::video::command("ffmpeg").args(&args).arg(&output).stdin(std::process::Stdio::null()).spawn().expect("ffmpeg starts");

            let growth = crate::streams::Growth::new(&output);
            let file = VideoFile::growing(growth.clone()).unwrap();
            let metadata = Metadata {
                title: "MiniVidCut streamed test (safe to delete)".into(),
                description: "A generated clip uploaded while it was still being encoded.".into(),
                tags: vec![],
                privacy: Privacy::Private,
                made_for_kids: false,
                publish_at: None,
            };
            let mut uploader = Uploader::new(broker.upload_client.clone(), broker.endpoints.upload.clone());
            // Small chunks so the test sends several while the file grows.
            uploader.chunk = 256 * 1024;
            let tokens = ChannelTokens { broker: broker.clone(), channel: channel.id.clone() };
            let cancel = AtomicBool::new(false);
            let started = std::time::Instant::now();

            let watcher = async {
                // Remember the start of the file as soon as there is some, to prove it never changes afterwards.
                let mut prefix: Option<Vec<u8>> = None;
                loop {
                    if prefix.is_none() && growth.on_disk() >= 600 * 1024 {
                        prefix = std::fs::read(&output).ok().map(|bytes| bytes[..512 * 1024].to_vec());
                        eprintln!("  (the file is {} KB and still growing)", growth.on_disk() / 1024);
                    }
                    if let Ok(Some(status)) = encoder.try_wait() {
                        assert!(status.success(), "ffmpeg failed");
                        let bytes = std::fs::read(&output).unwrap();
                        growth.finish(bytes.len() as u64);
                        eprintln!("  encode finished after {:.1}s: {} KB", started.elapsed().as_secs_f64(), bytes.len() / 1024);
                        return (prefix, bytes);
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            };
            let upload = uploader.upload(&tokens, &file, &metadata, &cancel, None, |_| {}, |sent, total| eprintln!("  uploaded {} KB of about {} KB", sent / 1024, total / 1024));
            let (uploaded, (prefix, final_bytes)) = tokio::join!(upload, watcher);
            let uploaded = uploaded.unwrap_or_else(|f| panic!("streamed upload failed: {f:?}"));
            eprintln!("STEP 1 ok: YouTube accepted the streamed upload after {:.1}s. video id = {}", started.elapsed().as_secs_f64(), uploaded.video_id);
            if let Some(prefix) = prefix {
                assert_eq!(&final_bytes[..prefix.len()], &prefix[..], "the start of the file never changed while it was being written");
                eprintln!("STEP 2 ok: the first {} KB written were identical in the finished file", prefix.len() / 1024);
            }

            // Wait for YouTube to process it.
            let mut last = String::new();
            for _ in 0..60 {
                let response = broker
                    .client
                    .get(format!("{}/youtube/v3/videos?part=status,processingDetails,contentDetails&id={}", broker.endpoints.api, uploaded.video_id))
                    .bearer_auth(&access)
                    .send()
                    .await
                    .unwrap();
                let body: serde_json::Value = serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
                let item = &body["items"][0];
                let (upload_status, processing) = (item["status"]["uploadStatus"].as_str().unwrap_or("?"), item["processingDetails"]["processingStatus"].as_str().unwrap_or("?"));
                last = format!("uploadStatus={upload_status} processingStatus={processing} duration={} failure={}", item["contentDetails"]["duration"], item["processingDetails"]["processingFailureReason"]);
                eprintln!("  YouTube: {last}");
                assert!(!matches!(upload_status, "failed" | "rejected"), "YouTube refused the video: {last}");
                if processing == "succeeded" || upload_status == "processed" {
                    eprintln!("STEP 3 ok: YouTube processed the streamed file. {last}");
                    eprintln!("RESULT: https://youtu.be/{}  (private; delete it in YouTube Studio when done)", uploaded.video_id);
                    return;
                }
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
            panic!("YouTube did not finish processing in time: {last}");
        });
    }
    /// Reads the channel connected in the app the way the duplicate check does. Read-only.
    /// cargo test live_duplicate_check_reads_the_saved_channel -- --ignored --nocapture
    #[test]
    #[ignore = "reads the videos of the channel connected in the app"]
    fn live_duplicate_check_reads_the_saved_channel() {
        let credentials = Credentials::from_build().expect("build with the YouTube credentials");
        let data = PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA")).join("com.minividcut.editor");
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let broker = Broker::new(api::api_client(true).unwrap(), api::upload_client(true).unwrap(), Endpoints::google(), Some(credentials), Arc::new(KeyringVault));
            for channel in ChannelStore::new(&data).list() {
                let Ok(access) = broker.access_token(&channel.id).await else {
                    eprintln!("CHANNEL {}: needs connecting again, skipped", channel.title);
                    continue;
                };
                let found = broker.uploads(&access, &channel.id).await.unwrap();
                let timed = found.videos.iter().filter(|video| video.seconds.is_some()).count();
                eprintln!("CHANNEL {}: {} videos read, {timed} with a length, complete={}", channel.title, found.videos.len(), found.complete);
                for video in found.videos.iter().take(5) {
                    eprintln!("  {} | {:?}s | {}", video.id, video.seconds, video.title);
                }
                assert!(found.videos.iter().all(|video| !video.id.is_empty() && !video.title.is_empty()));
            }
        });
    }
    /// Checks that YouTube tells a channel's owner how many bytes each video had, which is how a
    /// video whose upload address expired is recognised. Read-only, and prints no titles.
    /// cargo test live_file_sizes_of_the_saved_channel -- --ignored --nocapture
    #[test]
    #[ignore = "reads the newest videos of the channel connected in the app"]
    fn live_file_sizes_of_the_saved_channel() {
        let credentials = Credentials::from_build().expect("build with the YouTube credentials");
        let data = PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA")).join("com.minividcut.editor");
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let broker = Broker::new(api::api_client(true).unwrap(), api::upload_client(true).unwrap(), Endpoints::google(), Some(credentials), Arc::new(KeyringVault));
            for (number, channel) in ChannelStore::new(&data).list().iter().enumerate() {
                let Ok(access) = broker.access_token(&channel.id).await else { eprintln!("channel {number}: needs connecting again"); continue };
                let (ids, _) = broker.upload_ids(&access, api::uploads_suffix(&channel.id).unwrap(), "").await.unwrap();
                match broker.videos(&access, once::PARTS, &ids).await {
                    Ok(videos) => {
                        let sized = videos.iter().filter(|video| once::size_of(video).is_some()).count();
                        let dated = videos.iter().filter(|video| once::uploaded_at(video).is_some()).count();
                        eprintln!("channel {number}: {} videos, {sized} with a size, {dated} with a date", videos.len());
                    }
                    Err(failure) => eprintln!("channel {number}: refused with {failure:?}"),
                }
            }
        });
    }
    /// Lists the newest videos on the channel connected in the app with their upload
    /// and processing state, so a missing upload can be traced. Read-only.
    /// cargo test live_recent_uploads_of_the_saved_channel -- --ignored --nocapture
    #[test]
    #[ignore = "reads the newest videos of the channel connected in the app"]
    fn live_recent_uploads_of_the_saved_channel() {
        let credentials = Credentials::from_build().expect("build with the YouTube credentials");
        let data = PathBuf::from(std::env::var("LOCALAPPDATA").expect("LOCALAPPDATA")).join("com.minividcut.editor");
        let channels = ChannelStore::new(&data).list();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let broker = Broker::new(api::api_client(true).unwrap(), api::upload_client(true).unwrap(), Endpoints::google(), Some(credentials), Arc::new(KeyringVault));
            for channel in &channels {
                let access = broker.access_token(&channel.id).await.unwrap_or_else(|f| panic!("sign-in for {} did not work: {f:?}", channel.title));
                let get = |url: String| {
                    let (client, access) = (broker.client.clone(), access.clone());
                    async move { serde_json::from_slice::<serde_json::Value>(&client.get(url).bearer_auth(access).send().await.unwrap().bytes().await.unwrap()).unwrap() }
                };
                let mine = get(format!("{}/youtube/v3/channels?part=contentDetails&mine=true", broker.endpoints.api)).await;
                let uploads = mine["items"][0]["contentDetails"]["relatedPlaylists"]["uploads"].as_str().unwrap_or_default().to_owned();
                eprintln!("CHANNEL {} ({}) uploads playlist {uploads}", channel.title, channel.id);
                let items = get(format!("{}/youtube/v3/playlistItems?part=contentDetails&maxResults=8&playlistId={uploads}", broker.endpoints.api)).await;
                let ids: Vec<String> = items["items"].as_array().cloned().unwrap_or_default().iter().filter_map(|item| item["contentDetails"]["videoId"].as_str().map(str::to_owned)).collect();
                if ids.is_empty() {
                    eprintln!("  no videos on this channel (response: {items})");
                    continue;
                }
                let videos = get(format!("{}/youtube/v3/videos?part=snippet,status,processingDetails,contentDetails&id={}", broker.endpoints.api, ids.join(","))).await;
                for video in videos["items"].as_array().cloned().unwrap_or_default() {
                    eprintln!(
                        "  {} | {} | uploaded {} | upload={} privacy={} publishAt={} processing={} duration={}",
                        video["id"].as_str().unwrap_or("?"),
                        video["snippet"]["title"].as_str().unwrap_or("?"),
                        video["snippet"]["publishedAt"].as_str().unwrap_or("?"),
                        video["status"]["uploadStatus"].as_str().unwrap_or("?"),
                        video["status"]["privacyStatus"].as_str().unwrap_or("?"),
                        video["status"]["publishAt"].as_str().unwrap_or("-"),
                        video["processingDetails"]["processingStatus"].as_str().unwrap_or("?"),
                        video["contentDetails"]["duration"].as_str().unwrap_or("?"),
                    );
                }
            }
        });
    }
}
