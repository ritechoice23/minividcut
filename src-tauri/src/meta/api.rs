//! Talking to Meta's Graph API: turning a sign-in into Page access tokens,
//! listing the Pages (and their linked Instagram accounts) a person shared, and
//! publishing a video as a Reel to a Page or an Instagram account.
//!
//! Both services publish straight away (there are no drafts) and both take the
//! file in one resumable upload from this PC, so no server is involved.
//! Page access tokens obtained from a long-lived sign-in do not expire, so they
//! are kept as they are and there is nothing to refresh.

use super::oauth::GRAPH_VERSION;
use super::store::{Account, Kind};
use crate::youtube::api::{form, Failure};
use crate::youtube::store::Vault;
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::stream;
use serde_json::Value;
use std::{
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

pub const NOT_CONFIGURED: &str = "Facebook and Instagram publishing isn’t set up in this build of MiniVidCut.";
const NETWORK: &str = "Could not reach Facebook. Check your connection and try again.";
const MAX_AVATAR: usize = 256 * 1024;
const AVATAR_HOST_SUFFIXES: [&str; 3] = ["fbcdn.net", "facebook.com", "cdninstagram.com"];
/// How much of the file is read and sent at a time.
const PIECE: usize = 1024 * 1024;
const ATTEMPTS: u32 = 3;
/// How many times, at `poll` intervals, Instagram is asked whether it has finished processing a video.
const INSTAGRAM_ROUNDS: u32 = 120;
/// Facebook keeps processing after it has the video, so only a short wait is worth it.
const FACEBOOK_ROUNDS: u32 = 20;

/// Needed to list Pages and publish to them. People can untick any on Facebook's consent screen.
pub const REQUIRED_SCOPES: [&str; 3] = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
/// Needed on top of those to publish to Instagram. Without them only the Pages are connected.
pub const INSTAGRAM_SCOPES: [&str; 2] = ["instagram_basic", "instagram_content_publish"];

pub fn has_scopes(granted: &[String], needed: &[&str]) -> bool {
    needed.iter().all(|scope| granted.iter().any(|item| item == scope))
}

#[derive(Clone)]
pub struct Credentials {
    pub app_id: String,
    pub app_secret: String,
}

impl Credentials {
    // Public binaries cannot protect a provider secret.
    #[cfg(not(debug_assertions))]
    pub fn from_build() -> Option<Self> {
        None
    }

    #[cfg(debug_assertions)]
    pub fn from_build() -> Option<Self> {
        let id = option_env!("MINIVIDCUT_META_APP_ID")?.trim();
        let secret = option_env!("MINIVIDCUT_META_APP_SECRET")?.trim();
        (!id.is_empty() && !secret.is_empty()).then(|| Self {
            app_id: id.into(),
            app_secret: secret.into(),
        })
    }
}

#[derive(Clone)]
pub struct Endpoints {
    pub graph: String,
    /// Where Meta may say to send the video. Anything else is refused, so a
    /// tampered reply cannot make the app send a video somewhere unexpected.
    pub upload_hosts: Vec<String>,
}

impl Endpoints {
    pub fn meta() -> Self {
        Self {
            graph: format!("https://graph.facebook.com/{GRAPH_VERSION}"),
            upload_hosts: vec!["facebook.com".into()],
        }
    }
}

/// `https_only` is on in the app. Tests turn it off to talk to a local server.
pub fn client(https_only: bool, long: bool) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .https_only(https_only)
        .user_agent(concat!("MiniVidCut/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none());
    let builder = if long { builder.read_timeout(Duration::from_secs(120)) } else { builder.timeout(Duration::from_secs(30)) };
    builder.build().map_err(|_| NETWORK.to_string())
}

fn text(value: &Value, key: &str) -> String {
    match value.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

/// Turns Meta's `error` object into a failure. `None` means the call worked.
fn graph_error(body: &Value) -> Option<Failure> {
    let error = body.get("error").filter(|error| error.is_object())?;
    let code = error.get("code").and_then(Value::as_i64).unwrap_or(0);
    let subcode = error.get("error_subcode").and_then(Value::as_i64).unwrap_or(0);
    let shown = text(error, "error_user_msg");
    let message = text(error, "message");
    Some(match (code, subcode) {
        // The sign-in expired or was revoked, or a permission is missing.
        (190 | 102 | 10, _) | (200..=299, _) => Failure::Reconnect,
        // The number of posts an account may publish through apps per day.
        (9, _) | (_, 2_207_042) => Failure::Quota,
        (4 | 17 | 32 | 613, _) => Failure::Failed("Facebook is limiting how fast videos can be sent. Wait a few minutes and try again.".into()),
        _ => {
            let reason = [shown.trim(), message.trim()].into_iter().find(|reason| !reason.is_empty()).unwrap_or_default();
            Failure::Failed(if reason.is_empty() { format!("Facebook couldn’t accept the video (error {code}).") } else { reason.chars().take(300).collect() })
        }
    })
}

/// Meta says "processing" in many ways; a status that means it gave up carries the reason.
fn processing_failed(service: &str, detail: &str) -> Failure {
    let detail = detail.trim();
    Failure::Failed(if detail.is_empty() { format!("{service} couldn’t process the video.") } else { format!("{service} couldn’t process the video ({}).", detail.chars().take(200).collect::<String>()) })
}

/// The caption and title a video goes up with.
pub struct Post {
    pub caption: String,
    pub title: String,
    /// Reject scheduled uploads from older clients before making any requests.
    pub publish_at: Option<i64>,
}

pub struct Published {
    pub id: String,
    pub url: String,
}

/// Called with the bytes sent so far and the total.
pub type Progress = Arc<dyn Fn(u64, u64) + Send + Sync>;
/// Told the name of an upload that is about to become a post, or `None` when it can't.
pub type Note<'a> = &'a (dyn Fn(Option<&str>) + Send + Sync);

fn reel(video: &str) -> Published {
    Published { url: format!("https://www.facebook.com/reel/{video}"), id: video.into() }
}

/// A Page with what it links to.
pub struct PageInfo {
    pub id: String,
    pub name: String,
    pub token: String,
    pub picture: Option<String>,
    pub instagram: Option<InstagramInfo>,
}

pub struct InstagramInfo {
    pub id: String,
    pub name: String,
    pub username: String,
    pub picture: Option<String>,
}

pub struct Broker {
    pub client: reqwest::Client,
    pub upload_client: reqwest::Client,
    pub endpoints: Endpoints,
    pub credentials: Option<Credentials>,
    pub vault: Arc<dyn Vault>,
    /// How long to wait between asking Meta whether it has finished with a video.
    pub poll: Duration,
}

impl Broker {
    pub fn new(client: reqwest::Client, upload_client: reqwest::Client, endpoints: Endpoints, credentials: Option<Credentials>, vault: Arc<dyn Vault>) -> Self {
        Self {
            client,
            upload_client,
            endpoints,
            credentials,
            vault,
            poll: Duration::from_secs(3),
        }
    }

    fn credentials(&self) -> Result<&Credentials, Failure> {
        self.credentials.as_ref().ok_or_else(|| Failure::Failed(NOT_CONFIGURED.into()))
    }

    fn address(&self, path: &str, query: &[(&str, &str)]) -> Result<url::Url, Failure> {
        let mut url = url::Url::parse(&format!("{}/{path}", self.endpoints.graph)).map_err(|_| Failure::Failed("Facebook’s address is invalid.".into()))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        Ok(url)
    }

    async fn call(&self, request: reqwest::RequestBuilder) -> Result<Value, Failure> {
        let response = request.send().await.map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status();
        let bytes = response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?;
        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
            return Err(if status.is_server_error() { Failure::Offline(NETWORK) } else { Failure::Failed(format!("Facebook returned an error ({}).", status.as_u16())) });
        };
        match graph_error(&value) {
            Some(failure) => Err(failure),
            None if status.is_success() => Ok(value),
            None => Err(Failure::Failed(format!("Facebook returned an error ({}).", status.as_u16()))),
        }
    }

    async fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, Failure> {
        self.call(self.client.get(self.address(path, query)?)).await
    }

    async fn post(&self, path: &str, pairs: &[(&str, &str)]) -> Result<Value, Failure> {
        self.call(
            self.client
                .post(self.address(path, &[])?)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(form(pairs)),
        )
        .await
    }

    /// Turns the one-time code into a long-lived sign-in, which is what makes Page tokens last.
    /// The result is only used to list the Pages and is never kept.
    pub async fn exchange_code(&self, code: &str, redirect_uri: &str) -> Result<String, Failure> {
        let credentials = self.credentials()?;
        let refused = |failure: Failure| match failure {
            Failure::Failed(text) if text.starts_with("Facebook is limiting") || text.contains("reach Facebook") => Failure::Failed(text),
            _ => Failure::Failed("Facebook didn’t accept the sign-in. Try connecting again.".into()),
        };
        let short = self
            .post(
                "oauth/access_token",
                &[("client_id", &credentials.app_id), ("client_secret", &credentials.app_secret), ("redirect_uri", redirect_uri), ("code", code)],
            )
            .await
            .map_err(refused)?;
        let short = text(&short, "access_token");
        if short.is_empty() {
            return Err(Failure::Failed("Facebook didn’t keep the sign-in. Connect again and approve every permission.".into()));
        }
        let long = self
            .post(
                "oauth/access_token",
                &[("grant_type", "fb_exchange_token"), ("client_id", &credentials.app_id), ("client_secret", &credentials.app_secret), ("fb_exchange_token", &short)],
            )
            .await
            .map_err(refused)?;
        Ok(Some(text(&long, "access_token")).filter(|token| !token.is_empty()).unwrap_or(short))
    }

    /// The permissions the person actually granted (they can untick some).
    pub async fn granted_permissions(&self, user_token: &str) -> Result<Vec<String>, Failure> {
        let value = self.get("me/permissions", &[("access_token", user_token)]).await?;
        Ok(value["data"]
            .as_array()
            .map(|list| list.iter().filter(|item| text(item, "status") == "granted").map(|item| text(item, "permission")).collect())
            .unwrap_or_default())
    }

    /// The Pages the person shared with MiniVidCut, with each Page's access token
    /// and the Instagram professional account linked to it, if any.
    pub async fn list_pages(&self, user_token: &str) -> Result<Vec<PageInfo>, Failure> {
        let fields = "id,name,access_token,picture.type(large){url},instagram_business_account{id,name,username,profile_picture_url}";
        let value = self.get("me/accounts", &[("fields", fields), ("limit", "100"), ("access_token", user_token)]).await?;
        let mut pages = Vec::new();
        for item in value["data"].as_array().into_iter().flatten() {
            let (id, token) = (text(item, "id"), text(item, "access_token"));
            if id.is_empty() || token.is_empty() {
                continue;
            }
            let instagram = item.get("instagram_business_account").filter(|account| !text(account, "id").is_empty()).map(|account| InstagramInfo {
                id: text(account, "id"),
                name: text(account, "name"),
                username: text(account, "username"),
                picture: Some(text(account, "profile_picture_url")).filter(|address| !address.is_empty()),
            });
            pages.push(PageInfo {
                name: Some(text(item, "name")).filter(|name| !name.trim().is_empty()).unwrap_or_else(|| "Facebook Page".into()),
                picture: item.pointer("/picture/data/url").and_then(Value::as_str).map(str::to_owned).filter(|address| !address.is_empty()),
                id,
                token,
                instagram,
            });
        }
        Ok(pages)
    }

    pub async fn fetch_avatar(&self, address: &str) -> Option<String> {
        let url = url::Url::parse(address).ok()?;
        let host_ok = url.scheme() == "https"
            && url.host_str().is_some_and(|host| AVATAR_HOST_SUFFIXES.iter().any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}"))));
        if !host_ok {
            return None;
        }
        let mut response = self.client.get(url).send().await.ok()?;
        let kind = response.headers().get(reqwest::header::CONTENT_TYPE)?.to_str().ok()?.to_owned();
        if !matches!(kind.as_str(), "image/jpeg" | "image/png" | "image/webp") {
            return None;
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if bytes.len() + chunk.len() > MAX_AVATAR {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        Some(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
    }

    fn upload_address_ok(&self, address: &str) -> bool {
        url::Url::parse(address).ok().and_then(|url| url.host_str().map(str::to_owned)).is_some_and(|host| {
            self.endpoints.upload_hosts.iter().any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
        })
    }

    #[cfg(test)]
    async fn publish(&self, account: &Account, post: &Post, path: &Path, cancel: &Arc<AtomicBool>, progress: Progress) -> Result<Published, Failure> {
        self.publish_once(account, post, path, cancel, progress, None, &|_| {}).await
    }

    /// Publishes one video as a Reel to the account and returns its id and address.
    ///
    /// `note` is given the name of the upload just before the step that makes it public, and
    /// `None` when that name can no longer become a post. `earlier` is the name an earlier try
    /// noted: that upload is asked about, and finished if need be, so nothing is posted twice.
    #[allow(clippy::too_many_arguments)]
    pub async fn publish_once(&self, account: &Account, post: &Post, path: &Path, cancel: &Arc<AtomicBool>, progress: Progress, earlier: Option<&str>, note: Note<'_>) -> Result<Published, Failure> {
        if post.publish_at.is_some() {
            return Err(Failure::Failed("Facebook and Instagram are available only for immediate publishing.".into()));
        }
        let size = std::fs::metadata(path).map(|info| info.len()).map_err(|_| Failure::Failed("The clip can’t be read.".into()))?;
        if size == 0 {
            return Err(Failure::Failed("The clip is empty.".into()));
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(Failure::Canceled);
        }
        let token = self.vault.load(&account.page_id)?.ok_or(Failure::Reconnect)?;
        if let Some(name) = earlier.filter(|name| !name.is_empty() && name.chars().all(|c| c.is_ascii_digit())) {
            let picked_up = match account.kind {
                Kind::Instagram => self.finish_instagram(account, name, &token, cancel, note).await,
                Kind::Facebook => self.pick_up_facebook(account, post, name, &token, cancel, note).await,
            };
            match picked_up {
                Err(Failure::Gone) => note(None),
                // Nobody can say whether it was posted. The person looks, and trying again sends it anew.
                Err(Failure::Failed(_)) => {
                    note(None);
                    return Err(Failure::Failed("This video may have been posted already. Check the account, and try again only if it isn’t there.".into()));
                }
                settled => return settled,
            }
        }
        match account.kind {
            Kind::Instagram => self.publish_instagram(account, post, path, size, &token, cancel, progress, note).await,
            Kind::Facebook => self.publish_facebook(account, post, path, size, &token, cancel, progress, note).await,
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn publish_instagram(&self, account: &Account, post: &Post, path: &Path, size: u64, token: &str, cancel: &Arc<AtomicBool>, progress: Progress, note: Note<'_>) -> Result<Published, Failure> {
        let started = self
            .post(
                &format!("{}/media", account.id),
                &[("media_type", "REELS"), ("upload_type", "resumable"), ("caption", &post.caption), ("share_to_feed", "true"), ("access_token", token)],
            )
            .await?;
        let container = text(&started, "id");
        let uri = text(&started, "uri");
        if container.is_empty() || !self.upload_address_ok(&uri) {
            return Err(Failure::Failed("Instagram didn’t say where to send the video.".into()));
        }
        self.send_file(&uri, token, path, size, cancel, progress).await?;
        match self.finish_instagram(account, &container, token, cancel, note).await {
            Err(Failure::Gone) => Err(processing_failed("Instagram", "expired")),
            settled => settled,
        }
    }

    /// Waits until Instagram is ready with an uploaded video, then makes it public. One that is
    /// public already is left alone. `Failure::Gone` when it never can be.
    async fn finish_instagram(&self, account: &Account, container: &str, token: &str, cancel: &Arc<AtomicBool>, note: Note<'_>) -> Result<Published, Failure> {
        let mut finished = false;
        for round in 0..INSTAGRAM_ROUNDS {
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Canceled);
            }
            let state = self.get(container, &[("fields", "status_code,status"), ("access_token", token)]).await?;
            match text(&state, "status_code").as_str() {
                "FINISHED" => {
                    finished = true;
                    break;
                }
                "PUBLISHED" => return Ok(Published { id: container.into(), url: "https://www.instagram.com/".into() }),
                "EXPIRED" => return Err(Failure::Gone),
                "ERROR" => {
                    note(None);
                    return Err(processing_failed("Instagram", &text(&state, "status")));
                }
                _ => {}
            }
            if round + 1 < INSTAGRAM_ROUNDS {
                tokio::time::sleep(self.poll).await;
            }
        }
        if !finished {
            return Err(Failure::Failed("Instagram is still processing the video. Try this clip again in a few minutes.".into()));
        }
        note(Some(container));
        let done = self.post(&format!("{}/media_publish", account.id), &[("creation_id", container), ("access_token", token)]).await?;
        let media = text(&done, "id");
        if media.is_empty() {
            return Err(Failure::Failed("Instagram didn’t confirm that the video was published.".into()));
        }
        // The link is a nicety: the video is already published if this fails.
        let link = self.get(&media, &[("fields", "permalink"), ("access_token", token)]).await.ok().map(|value| text(&value, "permalink"));
        let url = link.filter(|link| link.starts_with("https://")).unwrap_or_else(|| "https://www.instagram.com/".into());
        Ok(Published { id: media, url })
    }

    #[allow(clippy::too_many_arguments)]
    async fn publish_facebook(&self, account: &Account, post: &Post, path: &Path, size: u64, token: &str, cancel: &Arc<AtomicBool>, progress: Progress, note: Note<'_>) -> Result<Published, Failure> {
        let endpoint = format!("{}/video_reels", account.page_id);
        let started = self.post(&endpoint, &[("upload_phase", "start"), ("access_token", token)]).await?;
        let video = text(&started, "video_id");
        let upload_url = text(&started, "upload_url");
        if video.is_empty() || !video.chars().all(|c| c.is_ascii_digit()) || !self.upload_address_ok(&upload_url) {
            return Err(Failure::Failed("Facebook didn’t say where to send the video.".into()));
        }
        self.send_file(&upload_url, token, path, size, cancel, progress).await?;
        self.finish_facebook(account, post, &video, token, cancel, note).await
    }

    /// Goes on with a video an earlier try had sent. `Failure::Gone` when it never became a post.
    async fn pick_up_facebook(&self, account: &Account, post: &Post, video: &str, token: &str, cancel: &Arc<AtomicBool>, note: Note<'_>) -> Result<Published, Failure> {
        let state = self.get(video, &[("fields", "status"), ("access_token", token)]).await?;
        let at = |path: &str| state.pointer(path).and_then(Value::as_str).unwrap_or_default();
        let (whole, publishing) = (at("/status/video_status"), at("/status/publishing_phase/status"));
        if matches!(whole, "error" | "expired" | "upload_failed") {
            return Err(Failure::Gone);
        }
        if whole == "ready" || matches!(publishing, "complete" | "completed" | "in_progress") {
            return Ok(reel(video));
        }
        // It has the video and was never told to post it. Telling it again names the same video.
        self.finish_facebook(account, post, video, token, cancel, note).await
    }

    async fn finish_facebook(&self, account: &Account, post: &Post, video: &str, token: &str, cancel: &Arc<AtomicBool>, note: Note<'_>) -> Result<Published, Failure> {
        let endpoint = format!("{}/video_reels", account.page_id);
        note(Some(video));
        let mut fields = vec![("upload_phase", "finish"), ("video_id", video), ("video_state", "PUBLISHED"), ("description", post.caption.as_str()), ("access_token", token)];
        if !post.title.is_empty() {
            fields.push(("title", post.title.as_str()));
        }
        let finished = self.post(&endpoint, &fields).await?;
        if finished.get("success") == Some(&Value::Bool(false)) {
            return Err(Failure::Failed("Facebook didn’t accept the video.".into()));
        }
        // Facebook finishes processing in its own time, so a video still being worked on is on its way.
        for round in 0..FACEBOOK_ROUNDS {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            // Facebook accepted the video. Failing on a question about it would make a second try post it twice.
            let state = self.get(video, &[("fields", "status"), ("access_token", token)]).await.unwrap_or(Value::Null);
            match state.pointer("/status/video_status").and_then(Value::as_str).unwrap_or_default() {
                "ready" => break,
                "error" => {
                    let detail = state.pointer("/status/processing_phase/errors/0/message").and_then(Value::as_str).unwrap_or_default();
                    note(None);
                    return Err(processing_failed("Facebook", detail));
                }
                _ => {}
            }
            if round + 1 < FACEBOOK_ROUNDS {
                tokio::time::sleep(self.poll).await;
            }
        }
        Ok(reel(video))
    }

    /// Sends the whole file in one request, read a piece at a time so progress is
    /// real and a big clip never sits in memory. Both services take it this way.
    async fn send_file(&self, address: &str, token: &str, path: &Path, size: u64, cancel: &Arc<AtomicBool>, progress: Progress) -> Result<(), Failure> {
        let mut attempt = 0;
        loop {
            attempt += 1;
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Canceled);
            }
            let file = std::fs::File::open(path).map_err(|_| Failure::Failed("The clip can’t be read.".into()))?;
            let (watch, report) = (cancel.clone(), progress.clone());
            // The state is the file and how much has gone; a failure ends the stream after reporting itself.
            let body = reqwest::Body::wrap_stream(stream::unfold((Some(file), 0u64), move |(file, sent)| {
                let (watch, report) = (watch.clone(), report.clone());
                async move {
                    let file = file?;
                    if sent >= size {
                        return None;
                    }
                    if watch.load(Ordering::SeqCst) {
                        return Some((Err(std::io::Error::other("canceled")), (None, size)));
                    }
                    let read = tauri::async_runtime::spawn_blocking(move || {
                        let mut file = file;
                        let mut piece = vec![0u8; PIECE.min((size - sent) as usize)];
                        let outcome = file.read_exact(&mut piece).map(|_| piece);
                        (file, outcome)
                    })
                    .await;
                    match read {
                        Ok((file, Ok(piece))) => {
                            let sent = sent + piece.len() as u64;
                            report(sent, size);
                            Some((Ok(piece), (Some(file), sent)))
                        }
                        Ok((_, Err(error))) => Some((Err(error), (None, size))),
                        Err(error) => Some((Err(std::io::Error::other(error.to_string())), (None, size))),
                    }
                }
            }));
            let sent = self
                .upload_client
                .post(address)
                .header("Authorization", format!("OAuth {token}"))
                .header("offset", "0")
                .header("file_size", size.to_string())
                .header("Content-Length", size.to_string())
                .header("Content-Type", "application/octet-stream")
                .body(body)
                .send()
                .await;
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Canceled);
            }
            let retry = match sent {
                Ok(response) => {
                    let status = response.status().as_u16();
                    let bytes = response.bytes().await.unwrap_or_default();
                    let value = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
                    if (200..300).contains(&status) && value.get("success") != Some(&Value::Bool(false)) {
                        return Ok(());
                    }
                    if status < 500 && status != 429 {
                        return Err(graph_error(&value)
                            .or_else(|| value.pointer("/debug_info/message").and_then(Value::as_str).map(|message| Failure::Failed(message.chars().take(300).collect())))
                            .unwrap_or_else(|| Failure::Failed(format!("Facebook refused the video ({status})."))));
                    }
                    true
                }
                Err(_) => true,
            };
            if retry && attempt >= ATTEMPTS {
                return Err(Failure::Offline(NETWORK));
            }
            tokio::time::sleep(Duration::from_millis(500 * u64::from(attempt))).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::store::MemoryVault;
    use crate::youtube::testing::{serve, Request, Response, Server};
    use serde_json::json;
    use std::sync::Mutex;

    fn broker(server: &Server, vault: Arc<MemoryVault>) -> Broker {
        let endpoints = Endpoints { graph: format!("{}/v", server.url), upload_hosts: vec!["127.0.0.1".into()] };
        let mut broker = Broker::new(client(false, false).unwrap(), client(false, true).unwrap(), endpoints, Some(Credentials { app_id: "app".into(), app_secret: "secret".into() }), vault);
        broker.poll = Duration::ZERO;
        broker
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    fn body_text(request: &Request) -> String {
        String::from_utf8_lossy(&request.body).into_owned()
    }

    fn account(kind: Kind) -> Account {
        let (id, handle) = if kind == Kind::Instagram { ("900", Some("@moon".to_string())) } else { ("100", None) };
        Account { id: id.into(), name: "Moon".into(), kind, page_id: "100".into(), handle, avatar: None }
    }

    fn connected(server: &Server) -> Broker {
        let vault = Arc::new(MemoryVault::default());
        vault.save("100", "PAGE").unwrap();
        broker(server, vault)
    }

    fn clip(content: &[u8]) -> (tempfile::TempDir, std::path::PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, content).unwrap();
        (folder, path)
    }

    fn post() -> Post {
        Post { caption: "Hello world".into(), title: "Hello".into(), publish_at: None }
    }

    fn quiet() -> Progress {
        Arc::new(|_, _| {})
    }

    #[test]
    fn errors_become_plain_words_and_the_right_kind_of_failure() {
        let failure = |code: i64, sub: i64, message: &str| graph_error(&json!({ "error": { "code": code, "error_subcode": sub, "message": message } }));
        assert_eq!(graph_error(&json!({ "id": "1" })), None);
        assert_eq!(graph_error(&json!({ "error": "invalid_grant" })), None, "only Graph's error objects count");
        assert_eq!(failure(190, 0, "expired"), Some(Failure::Reconnect));
        assert_eq!(failure(200, 0, "needs pages_manage_posts"), Some(Failure::Reconnect));
        assert_eq!(failure(9, 0, "x"), Some(Failure::Quota));
        assert_eq!(failure(100, 2_207_042, "x"), Some(Failure::Quota));
        assert!(matches!(failure(4, 0, ""), Some(Failure::Failed(text)) if text.contains("Wait a few minutes")));
        assert_eq!(failure(100, 0, "Video is too long"), Some(Failure::Failed("Video is too long".into())));
        let shown = graph_error(&json!({ "error": { "code": 100, "message": "tech", "error_user_msg": "Friendly words" } }));
        assert_eq!(shown, Some(Failure::Failed("Friendly words".into())), "the message meant for people wins");
        assert!(matches!(failure(100, 0, ""), Some(Failure::Failed(text)) if text.contains("100")));
    }

    #[test]
    fn signing_in_makes_a_long_lived_token_and_lists_pages_with_their_instagram() {
        let server = serve(|request| {
            let body = String::from_utf8_lossy(&request.body).into_owned();
            if request.target.starts_with("/v/oauth/access_token") && body.contains("code=the+code") {
                return Response::new(200, r#"{"access_token":"SHORT"}"#);
            }
            if request.target.starts_with("/v/oauth/access_token") && body.contains("fb_exchange_token=SHORT") {
                return Response::new(200, r#"{"access_token":"LONG"}"#);
            }
            if request.target.starts_with("/v/me/permissions") {
                assert!(request.target.contains("access_token=LONG"));
                return Response::new(200, r#"{"data":[{"permission":"pages_show_list","status":"granted"},{"permission":"pages_manage_posts","status":"declined"}]}"#);
            }
            if request.target.starts_with("/v/me/accounts") {
                return Response::new(
                    200,
                    r#"{"data":[
                        {"id":"100","name":"Moon Tours","access_token":"PAGE1","picture":{"data":{"url":"https://scontent.fbcdn.net/a.jpg"}},
                         "instagram_business_account":{"id":"900","name":"Moon","username":"moon","profile_picture_url":"https://x.cdninstagram.com/b.jpg"}},
                        {"id":"200","name":"","access_token":"PAGE2"},
                        {"id":"300","name":"No token"}
                    ]}"#,
                );
            }
            panic!("unexpected call to {}", request.target)
        });
        let broker = broker(&server, Arc::default());
        let rt = runtime();
        assert_eq!(rt.block_on(broker.exchange_code("the code", "https://example.test/cb/")).unwrap(), "LONG");
        let first = body_text(&server.logged()[0]);
        for expected in ["client_id=app", "client_secret=secret", "redirect_uri=https%3A%2F%2Fexample.test%2Fcb%2F"] {
            assert!(first.contains(expected), "{expected} in {first}");
        }

        let granted = rt.block_on(broker.granted_permissions("LONG")).unwrap();
        assert_eq!(granted, ["pages_show_list"], "a declined permission is not granted");
        assert!(has_scopes(&granted, &["pages_show_list"]));
        assert!(!has_scopes(&granted, &REQUIRED_SCOPES));

        let pages = rt.block_on(broker.list_pages("LONG")).unwrap();
        assert_eq!(pages.len(), 2, "a Page without a token cannot publish and is left out");
        assert_eq!((pages[0].id.as_str(), pages[0].token.as_str(), pages[0].name.as_str()), ("100", "PAGE1", "Moon Tours"));
        assert_eq!(pages[0].instagram.as_ref().map(|ig| (ig.id.as_str(), ig.username.as_str())), Some(("900", "moon")));
        assert_eq!(pages[1].name, "Facebook Page");
        assert!(pages[1].instagram.is_none());
    }

    #[test]
    fn a_refused_sign_in_is_reported_without_leaking_details() {
        let server = serve(|_| Response::new(400, r#"{"error":{"message":"Error validating verification code","code":100}}"#));
        let outcome = runtime().block_on(broker(&server, Arc::default()).exchange_code("c", "r"));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("didn’t accept the sign-in")));
    }

    #[test]
    fn pictures_are_only_fetched_from_metas_own_hosts() {
        let server = serve(|_| Response::new(200, ""));
        let broker = broker(&server, Arc::default());
        let rt = runtime();
        assert!(rt.block_on(broker.fetch_avatar("https://evil.example/a.png")).is_none());
        assert!(rt.block_on(broker.fetch_avatar("http://scontent.fbcdn.net/a.png")).is_none());
        assert!(rt.block_on(broker.fetch_avatar("https://notfbcdn.net/a.png")).is_none());
        assert!(server.logged().is_empty(), "nothing was requested");
    }

    /// A fake Instagram. `states` are the container's statuses, one per check.
    fn instagram(states: &'static [&'static str], upload_status: u16) -> Server {
        let base: Arc<Mutex<String>> = Arc::default();
        let known = base.clone();
        let checks = Arc::new(Mutex::new(0usize));
        let server = serve(move |request| {
            let target = request.target.as_str();
            if target == "/v/900/media" {
                return Response::new(200, &format!(r#"{{"id":"555","uri":"{}/rupload/555"}}"#, known.lock().unwrap()));
            }
            if target == "/rupload/555" {
                return Response::new(upload_status, if upload_status == 200 { r#"{"success":true}"# } else { r#"{"debug_info":{"message":"The video is too large"}}"# });
            }
            if target.starts_with("/v/555?") {
                let mut seen = checks.lock().unwrap();
                let state = states[(*seen).min(states.len() - 1)];
                *seen += 1;
                return Response::new(200, &format!(r#"{{"status_code":"{state}","status":"Error: bad codec"}}"#));
            }
            // The link belongs to the published media, not to the upload container.
            if target.starts_with("/v/777?") {
                return Response::new(200, r#"{"permalink":"https://www.instagram.com/reel/ABC/"}"#);
            }
            if target == "/v/900/media_publish" {
                return Response::new(200, r#"{"id":"777"}"#);
            }
            panic!("unexpected call to {target}")
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    #[test]
    fn a_reel_whose_last_answer_was_lost_is_not_posted_twice() {
        let (_keep, path) = clip(b"video");
        let again = |server: &Server, kind: Kind| {
            let notes = Mutex::new(Vec::new());
            let sent = runtime().block_on(connected(server).publish_once(&account(kind), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet(), Some("555"), &|note| notes.lock().unwrap().push(note.map(str::to_owned))));
            let posts = server.logged().iter().filter(|request| request.method == "POST").map(|request| request.target.clone()).collect::<Vec<_>>();
            (sent, posts, notes.into_inner().unwrap())
        };
        // Posted: nothing is sent. Ready but never posted: only the last step is done.
        let (sent, posts, _) = again(&instagram(&["PUBLISHED"], 200), Kind::Instagram);
        assert!(sent.is_ok() && posts.is_empty(), "{posts:?}");
        let (sent, posts, notes) = again(&instagram(&["FINISHED"], 200), Kind::Instagram);
        assert_eq!((sent.unwrap().id.as_str(), posts.as_slice(), notes.as_slice()), ("777", &["/v/900/media_publish".to_owned()][..], &[Some("555".to_owned())][..]));
        // Expired unposted: sent anew.
        let (sent, posts, _) = again(&instagram(&["EXPIRED", "FINISHED"], 200), Kind::Instagram);
        assert!(sent.is_ok() && posts.first().is_some_and(|target| target == "/v/900/media"), "{posts:?}");

        let status = |body: &'static str, code: u16| serve(move |request| if request.method == "GET" { Response::new(code, body) } else { Response::new(200, r#"{"success":true}"#) });
        for posted in [r#"{"status":{"video_status":"ready"}}"#, r#"{"status":{"video_status":"processing","publishing_phase":{"status":"completed"}}}"#] {
            let (sent, posts, _) = again(&status(posted, 200), Kind::Facebook);
            assert!(sent.unwrap().url.ends_with("/reel/555") && posts.is_empty(), "{posts:?}");
        }
        let (sent, posts, _) = again(&status(r#"{"status":{"video_status":"upload_complete","publishing_phase":{"status":"not_started"}}}"#, 200), Kind::Facebook);
        assert!(sent.is_ok() && posts == ["/v/100/video_reels"], "told to post the video it has: {posts:?}");
        for kind in [Kind::Instagram, Kind::Facebook] {
            // Nobody answers: asked again later. An answer that settles nothing: the person decides.
            let (sent, posts, notes) = again(&status("", 503), kind);
            assert!(matches!(sent, Err(Failure::Offline(_))) && posts.is_empty() && notes.is_empty());
            let (sent, posts, notes) = again(&status(r#"{"error":{"code":100,"message":"gone"}}"#, 400), kind);
            assert!(matches!(sent, Err(Failure::Failed(text)) if text.contains("posted already")) && posts.is_empty() && notes == [None]);
        }
    }

    #[test]
    fn a_reel_goes_to_instagram_in_one_upload_then_is_published_when_ready() {
        let server = instagram(&["IN_PROGRESS", "IN_PROGRESS", "FINISHED"], 200);
        let broker = connected(&server);
        let content: Vec<u8> = (0..255u8).cycle().take(2 * 1024 * 1024 + 5).collect();
        let (_keep, path) = clip(&content);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        let progress: Progress = Arc::new(move |sent, total| sink.lock().unwrap().push((sent, total)));
        let published = runtime().block_on(broker.publish(&account(Kind::Instagram), &post(), &path, &Arc::new(AtomicBool::new(false)), progress)).unwrap();
        assert_eq!((published.id.as_str(), published.url.as_str()), ("777", "https://www.instagram.com/reel/ABC/"));

        let log = server.logged();
        let start = body_text(&log[0]);
        for expected in ["media_type=REELS", "upload_type=resumable", "caption=Hello+world", "access_token=PAGE"] {
            assert!(start.contains(expected), "{expected} in {start}");
        }
        let upload = log.iter().find(|request| request.target == "/rupload/555").unwrap();
        assert_eq!(upload.header("authorization"), "OAuth PAGE");
        assert_eq!(upload.header("offset"), "0");
        assert_eq!(upload.header("file_size"), content.len().to_string());
        assert_eq!(upload.body, content, "the whole file arrived intact");
        assert_eq!(log.iter().filter(|request| request.target.contains("fields=status_code")).count(), 3, "it waited until processing finished");
        assert!(log.iter().position(|request| request.target == "/v/900/media_publish").unwrap() > log.iter().rposition(|request| request.target.contains("fields=status_code")).unwrap(), "published only after it was ready");

        let seen = seen.lock().unwrap();
        assert_eq!(seen.last(), Some(&(content.len() as u64, content.len() as u64)));
        assert!(seen.len() >= 3 && seen.windows(2).all(|pair| pair[0].0 < pair[1].0), "progress rises with every piece");
    }

    #[test]
    fn a_video_instagram_cannot_process_is_reported_and_never_published() {
        let server = instagram(&["ERROR"], 200);
        let (_keep, path) = clip(b"video");
        let outcome = runtime().block_on(connected(&server).publish(&account(Kind::Instagram), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet()));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("bad codec")));
        assert!(!server.logged().iter().any(|request| request.target.contains("media_publish")));
    }

    #[test]
    fn a_refusal_while_uploading_is_not_retried_and_explains_itself() {
        let server = instagram(&["FINISHED"], 400);
        let (_keep, path) = clip(b"video");
        let outcome = runtime().block_on(connected(&server).publish(&account(Kind::Instagram), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet()));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("too large")));
        assert_eq!(server.logged().iter().filter(|request| request.target == "/rupload/555").count(), 1, "a 4xx is final");
    }

    /// A fake Facebook Page.
    fn facebook(video_status: &'static str) -> Server {
        let base: Arc<Mutex<String>> = Arc::default();
        let known = base.clone();
        let server = serve(move |request| {
            let target = request.target.as_str();
            let body = String::from_utf8_lossy(&request.body).into_owned();
            if target == "/v/100/video_reels" && body.contains("upload_phase=start") {
                return Response::new(200, &format!(r#"{{"video_id":"4242","upload_url":"{}/rupload/4242"}}"#, known.lock().unwrap()));
            }
            if target == "/rupload/4242" {
                return Response::new(200, r#"{"success":true}"#);
            }
            if target == "/v/100/video_reels" && body.contains("upload_phase=finish") {
                return Response::new(200, r#"{"success":true}"#);
            }
            if target.starts_with("/v/4242?") {
                return Response::new(200, &format!(r#"{{"status":{{"video_status":"{video_status}","processing_phase":{{"errors":[{{"message":"Too short"}}]}}}}}}"#));
            }
            panic!("unexpected call to {target}")
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    #[test]
    fn a_reel_goes_to_a_facebook_page_with_its_caption_and_title() {
        let server = facebook("ready");
        let (_keep, path) = clip(b"some video bytes");
        let published = runtime().block_on(connected(&server).publish(&account(Kind::Facebook), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet())).unwrap();
        assert_eq!((published.id.as_str(), published.url.as_str()), ("4242", "https://www.facebook.com/reel/4242"));
        let log = server.logged();
        let finish = log.iter().map(body_text).find(|body| body.contains("upload_phase=finish")).unwrap();
        for expected in ["video_id=4242", "video_state=PUBLISHED", "description=Hello+world", "title=Hello"] {
            assert!(finish.contains(expected), "{expected} in {finish}");
        }
        assert_eq!(log.iter().find(|request| request.target == "/rupload/4242").unwrap().body, b"some video bytes");
    }

    #[test]
    fn scheduled_meta_uploads_are_rejected_before_contacting_either_service() {
        let server = facebook("ready");
        let (_keep, path) = clip(b"video");
        let scheduled = Post { publish_at: Some(1_900_000_000), ..post() };
        for kind in [Kind::Facebook, Kind::Instagram] {
            let result = runtime().block_on(connected(&server).publish(&account(kind), &scheduled, &path, &Arc::new(AtomicBool::new(false)), quiet()));
            assert!(matches!(result, Err(Failure::Failed(reason)) if reason.contains("immediate publishing")));
        }
        assert!(server.logged().is_empty());
    }

    #[test]
    fn a_facebook_video_that_fails_processing_says_why_and_one_still_working_counts_as_sent() {
        let (_keep, path) = clip(b"video");
        let failed = runtime().block_on(connected(&facebook("error")).publish(&account(Kind::Facebook), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet()));
        assert!(matches!(failed, Err(Failure::Failed(text)) if text.contains("Too short")));
        // The quote makes every answer about the video unreadable, but Facebook accepted it.
        assert!(runtime().block_on(connected(&facebook("\"")).publish(&account(Kind::Facebook), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet())).is_ok());
        let working = facebook("processing");
        assert!(runtime().block_on(connected(&working).publish(&account(Kind::Facebook), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet())).is_ok());
        assert_eq!(working.logged().iter().filter(|request| request.target.starts_with("/v/4242?")).count(), FACEBOOK_ROUNDS as usize, "it asked a limited number of times");
    }

    #[test]
    fn nothing_is_sent_when_canceled_empty_unsigned_or_pointed_somewhere_unexpected() {
        let server = instagram(&["FINISHED"], 200);
        let broker = connected(&server);
        let (keep, path) = clip(b"video");
        let ig = account(Kind::Instagram);
        let rt = runtime();
        assert_eq!(rt.block_on(broker.publish(&ig, &post(), &path, &Arc::new(AtomicBool::new(true)), quiet())).err(), Some(Failure::Canceled));
        let empty = keep.path().join("empty.mp4");
        std::fs::write(&empty, b"").unwrap();
        assert!(matches!(rt.block_on(broker.publish(&ig, &post(), &empty, &Arc::new(AtomicBool::new(false)), quiet())), Err(Failure::Failed(_))));
        let unsigned = self::broker(&server, Arc::default());
        assert_eq!(rt.block_on(unsigned.publish(&ig, &post(), &path, &Arc::new(AtomicBool::new(false)), quiet())).err(), Some(Failure::Reconnect));
        assert!(server.logged().is_empty(), "no request was made");

        // A reply that names another host is refused before any video is sent.
        let hostile = serve(|request| match request.target.as_str() {
            "/v/900/media" => Response::new(200, r#"{"id":"1","uri":"https://evil.example/upload"}"#),
            other => panic!("unexpected call to {other}"),
        });
        let outcome = rt.block_on(connected(&hostile).publish(&ig, &post(), &path, &Arc::new(AtomicBool::new(false)), quiet()));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("where to send")));
    }

    #[test]
    fn a_network_hiccup_while_uploading_is_retried_from_the_start() {
        let base: Arc<Mutex<String>> = Arc::default();
        let known = base.clone();
        let uploads = Arc::new(Mutex::new(0));
        let counter = uploads.clone();
        let server = serve(move |request| match request.target.as_str() {
            "/v/900/media" => Response::new(200, &format!(r#"{{"id":"1","uri":"{}/up"}}"#, known.lock().unwrap())),
            "/up" => {
                let mut calls = counter.lock().unwrap();
                *calls += 1;
                if *calls == 1 { Response::new(503, "{}") } else { Response::new(200, r#"{"success":true}"#) }
            }
            t if t.starts_with("/v/1?") => Response::new(200, r#"{"status_code":"FINISHED"}"#),
            "/v/900/media_publish" => Response::new(200, r#"{"id":"9"}"#),
            other => panic!("unexpected call to {other}"),
        });
        *base.lock().unwrap() = server.url.clone();
        let (_keep, path) = clip(b"video");
        let outcome = runtime().block_on(connected(&server).publish(&account(Kind::Instagram), &post(), &path, &Arc::new(AtomicBool::new(false)), quiet()));
        assert!(outcome.is_ok());
        assert_eq!(*uploads.lock().unwrap(), 2, "one failed try, then success");
    }
}
