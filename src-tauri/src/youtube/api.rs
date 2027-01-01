//! Talking to Google: exchanging and refreshing sign-in tokens, reading which
//! channel a sign-in belongs to, and turning Google's errors into plain words.

use super::oauth::{SCOPE_LIVE, SCOPE_READONLY, SCOPE_UPLOAD};
use super::store::{Channel, Vault};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// Sentinel errors the interface turns into friendly messages.
pub const RECONNECT: &str = "reconnect";
pub const CANCELED: &str = "canceled";
/// MiniVidCut's daily allowance of YouTube uploads is used up.
pub const QUOTA: &str = "quota";
/// A clip being uploaded while it was made stopped being usable (the encode started over
/// or failed), so it has to be uploaded again from the finished file.
pub const STREAM_LOST: &str = "stream-lost";
/// The connection failed, so sending the same thing again later is all that is needed.
pub const OFFLINE: &str = "offline";
pub const NOT_CONFIGURED: &str = "YouTube publishing isn’t set up in this build of MiniVidCut.";

const NETWORK: &str = "Could not reach Google. Check your connection and try again.";
/// A token is refreshed this long before Google says it expires.
const TOKEN_MARGIN: Duration = Duration::from_secs(120);
const MAX_AVATAR: usize = 256 * 1024;
const AVATAR_HOSTS: [&str; 2] = ["yt3.ggpht.com", "yt3.googleusercontent.com"];

#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// The saved sign-in no longer works. The channel must be connected again.
    Reconnect,
    Canceled,
    /// The day's upload allowance is gone, so every other upload would fail too.
    Quota,
    /// The file being uploaded as it was made could not be completed.
    StreamLost,
    /// Nobody answered. The text says who.
    Offline(&'static str),
    /// The upload address no longer works, so only the channel can say whether the video arrived.
    Gone,
    Failed(String),
}

impl Failure {
    pub fn message(self) -> String {
        match self {
            Failure::Reconnect => RECONNECT.into(),
            Failure::Canceled => CANCELED.into(),
            Failure::Quota => QUOTA.into(),
            Failure::StreamLost => STREAM_LOST.into(),
            Failure::Offline(text) => text.into(),
            Failure::Gone => "The upload session expired. Try uploading again.".into(),
            Failure::Failed(text) => text,
        }
    }

    /// `message` for an upload, which is sent again by itself when only the connection failed.
    pub fn upload_message(self) -> String {
        match self {
            Failure::Offline(_) => OFFLINE.into(),
            other => other.message(),
        }
    }
}

impl From<String> for Failure {
    fn from(text: String) -> Self {
        Failure::Failed(text)
    }
}

#[derive(Clone)]
pub struct Endpoints {
    pub token: String,
    pub revoke: String,
    pub api: String,
    pub upload: String,
}

impl Endpoints {
    pub fn google() -> Self {
        Self {
            token: "https://oauth2.googleapis.com/token".into(),
            revoke: "https://oauth2.googleapis.com/revoke".into(),
            api: "https://www.googleapis.com".into(),
            upload: "https://www.googleapis.com/upload/youtube/v3/videos".into(),
        }
    }
}

/// The app's Google OAuth client. For a desktop app the secret is not
/// confidential (Google says so), but it still stays out of the repository and
/// is supplied when MiniVidCut is built.
#[derive(Clone)]
pub struct Credentials {
    pub client_id: String,
    pub client_secret: String,
}

impl Credentials {
    pub fn from_build() -> Option<Self> {
        let id = option_env!("MINIVIDCUT_YOUTUBE_CLIENT_ID")?.trim();
        let secret = option_env!("MINIVIDCUT_YOUTUBE_CLIENT_SECRET")?.trim();
        (!id.is_empty() && !secret.is_empty()).then(|| Self {
            client_id: id.into(),
            client_secret: secret.into(),
        })
    }
}

/// `https_only` is on in the app. Tests turn it off to talk to a local server.
pub fn api_client(https_only: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(https_only)
        .user_agent(concat!("MiniVidCut/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| NETWORK.to_string())
}

/// Uploads are long, so there is no overall limit, only one on silence.
pub fn upload_client(https_only: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(https_only)
        .user_agent(concat!("MiniVidCut/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| NETWORK.to_string())
}

pub struct Tokens {
    pub access: String,
    pub expires_in: Duration,
    pub refresh: Option<String>,
    pub scopes: Vec<String>,
}

/// Both scopes are needed, and Google lets people untick one on the consent screen.
pub fn has_required_scopes(scopes: &[String]) -> bool {
    [SCOPE_UPLOAD, SCOPE_READONLY]
        .iter()
        .all(|needed| scopes.iter().any(|scope| scope == needed))
}

/// Whether this sign-in may also go live. Uploading never needs it.
pub fn may_go_live(scopes: &[String]) -> bool {
    scopes.iter().any(|scope| scope == SCOPE_LIVE)
}

pub(super) fn google_message(body: &[u8]) -> (Vec<String>, String) {
    let value: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let reasons = value["error"]["errors"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|item| item["reason"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let message = value["error"]["message"].as_str().unwrap_or("").to_owned();
    (reasons, message)
}

/// Turns a failed YouTube API answer into something a person can act on.
pub fn classify_error(status: u16, body: &[u8]) -> Failure {
    let (reasons, message) = google_message(body);
    let has = |wanted: &[&str]| reasons.iter().any(|reason| wanted.contains(&reason.as_str()));
    if status == 401 || has(&["authError", "insufficientPermissions", "unauthorized"]) {
        return Failure::Reconnect;
    }
    if has(&["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"]) || status == 429 {
        return Failure::Quota;
    }
    if has(&["uploadLimitExceeded"]) {
        return Failure::Failed(
            "This channel has reached YouTube’s upload limit. Try again later.".into(),
        );
    }
    if has(&["youtubeSignupRequired"]) {
        return Failure::Failed(
            "This Google account has no YouTube channel yet. Create one on youtube.com first."
                .into(),
        );
    }
    let detail: String = message.chars().take(200).collect();
    if reasons.iter().any(|reason| reason.starts_with("invalid")) && !detail.is_empty() {
        return Failure::Failed(format!("YouTube didn’t accept the video details: {detail}"));
    }
    Failure::Failed(if detail.is_empty() {
        format!("YouTube returned an error ({status}).")
    } else {
        format!("YouTube rejected the upload ({status}): {detail}")
    })
}

/// How many pages of 50 uploads are read when looking for duplicates.
const UPLOAD_PAGES: usize = 10;

/// One video already on a channel.
#[derive(Debug, PartialEq, Serialize)]
pub struct Upload {
    pub id: String,
    pub title: String,
    /// Its length, when YouTube has worked it out.
    pub seconds: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct Uploads {
    pub videos: Vec<Upload>,
    /// False when the channel has more videos than were read.
    pub complete: bool,
}

/// A channel's uploads are the playlist with the same id, "UC" swapped for "UU".
pub(super) fn uploads_suffix(channel: &str) -> Option<&str> {
    channel.strip_prefix("UC").filter(|_| super::store::valid_channel_id(channel))
}

/// YouTube's "PT1H2M3S" as seconds. A video still being processed says "P0D", which is no length.
fn duration_seconds(text: &str) -> Option<u64> {
    let mut total = 0u64;
    let mut number = 0u64;
    let mut time = false;
    for letter in text.strip_prefix('P')?.chars() {
        if let Some(digit) = letter.to_digit(10) {
            number = number.checked_mul(10)?.checked_add(digit.into())?;
            continue;
        }
        let each = match (letter, time) {
            ('T', false) => {
                time = true;
                continue;
            }
            ('W', false) => 604_800,
            ('D', false) => 86_400,
            ('H', true) => 3_600,
            ('M', true) => 60,
            ('S', true) => 1,
            _ => return None,
        };
        total = total.checked_add(number.checked_mul(each)?)?;
        number = 0;
    }
    (total > 0).then_some(total)
}

#[derive(Deserialize)]
struct RawTokens {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    scope: Option<String>,
}

fn token_failure(status: u16, body: &[u8]) -> Failure {
    let value: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match value["error"].as_str() {
        Some("invalid_grant") => Failure::Reconnect,
        Some(code) if status == 400 || status == 401 => {
            Failure::Failed(format!("Google didn’t accept the sign-in ({code})."))
        }
        _ => Failure::Failed("Google couldn’t finish the sign-in. Try again.".into()),
    }
}

fn parse_tokens(status: u16, body: &[u8]) -> Result<Tokens, Failure> {
    if status != 200 {
        return Err(token_failure(status, body));
    }
    let raw: RawTokens = serde_json::from_slice(body)
        .map_err(|_| Failure::Failed("Google sent an unexpected sign-in answer.".into()))?;
    Ok(Tokens {
        access: raw.access_token,
        expires_in: Duration::from_secs(raw.expires_in),
        refresh: raw.refresh_token.filter(|token| !token.is_empty()),
        scopes: raw
            .scope
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect(),
    })
}

pub(crate) fn form(pairs: &[(&str, &str)]) -> String {
    let mut body = url::form_urlencoded::Serializer::new(String::new());
    for (key, value) in pairs {
        body.append_pair(key, value);
    }
    body.finish()
}

/// Talks to Google for every connected channel and remembers short-lived
/// access tokens so a batch of uploads signs in once.
pub struct Broker {
    pub client: reqwest::Client,
    pub upload_client: reqwest::Client,
    pub endpoints: Endpoints,
    pub credentials: Option<Credentials>,
    pub vault: Arc<dyn Vault>,
    cache: Mutex<HashMap<String, (String, Instant)>>,
}

impl Broker {
    pub fn new(
        client: reqwest::Client,
        upload_client: reqwest::Client,
        endpoints: Endpoints,
        credentials: Option<Credentials>,
        vault: Arc<dyn Vault>,
    ) -> Self {
        Self {
            client,
            upload_client,
            endpoints,
            credentials,
            vault,
            cache: Mutex::new(HashMap::new()),
        }
    }

    fn credentials(&self) -> Result<&Credentials, Failure> {
        self.credentials
            .as_ref()
            .ok_or_else(|| Failure::Failed(NOT_CONFIGURED.into()))
    }

    async fn post_form(&self, url: &str, pairs: &[(&str, &str)]) -> Result<(u16, Vec<u8>), Failure> {
        let response = self
            .client
            .post(url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form(pairs))
            .send()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status().as_u16();
        let body = response
            .bytes()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        Ok((status, body.to_vec()))
    }

    pub async fn exchange_code(
        &self,
        code: &str,
        verifier: &str,
        redirect_uri: &str,
    ) -> Result<Tokens, Failure> {
        let credentials = self.credentials()?;
        let (status, body) = self
            .post_form(
                &self.endpoints.token,
                &[
                    ("client_id", &credentials.client_id),
                    ("client_secret", &credentials.client_secret),
                    ("code", code),
                    ("code_verifier", verifier),
                    ("grant_type", "authorization_code"),
                    ("redirect_uri", redirect_uri),
                ],
            )
            .await?;
        parse_tokens(status, &body)
    }

    async fn refresh(&self, refresh_token: &str) -> Result<Tokens, Failure> {
        let credentials = self.credentials()?;
        let (status, body) = self
            .post_form(
                &self.endpoints.token,
                &[
                    ("client_id", &credentials.client_id),
                    ("client_secret", &credentials.client_secret),
                    ("refresh_token", refresh_token),
                    ("grant_type", "refresh_token"),
                ],
            )
            .await?;
        parse_tokens(status, &body)
    }

    /// Tells Google to stop honouring a sign-in. Best effort: the channel is
    /// already forgotten locally, so a failure here changes nothing for the user.
    pub async fn revoke(&self, token: &str) {
        let _ = self
            .post_form(&self.endpoints.revoke, &[("token", token)])
            .await;
    }

    pub fn remember(&self, channel: &str, access: &str, lasts: Duration) {
        if let Ok(mut cache) = self.cache.lock() {
            let until = Instant::now() + lasts.saturating_sub(TOKEN_MARGIN);
            cache.insert(channel.to_owned(), (access.to_owned(), until));
        }
    }

    pub fn forget(&self, channel: &str) {
        if let Ok(mut cache) = self.cache.lock() {
            cache.remove(channel);
        }
    }

    fn cached(&self, channel: &str) -> Option<String> {
        let cache = self.cache.lock().ok()?;
        cache
            .get(channel)
            .filter(|(_, until)| Instant::now() < *until)
            .map(|(token, _)| token.clone())
    }

    /// A working access token for a connected channel.
    pub async fn access_token(&self, channel: &str) -> Result<String, Failure> {
        if let Some(token) = self.cached(channel) {
            return Ok(token);
        }
        let saved = self
            .vault
            .load(channel)?
            .ok_or(Failure::Reconnect)?;
        let tokens = match self.refresh(&saved).await {
            Ok(tokens) => tokens,
            Err(failure) => {
                if failure == Failure::Reconnect {
                    self.forget(channel);
                }
                return Err(failure);
            }
        };
        if let Some(rotated) = &tokens.refresh {
            self.vault.save(channel, rotated)?;
        }
        self.remember(channel, &tokens.access, tokens.expires_in);
        Ok(tokens.access)
    }

    /// The channel a fresh sign-in belongs to. Without an avatar yet.
    pub async fn fetch_channel(&self, access: &str) -> Result<(Channel, Option<String>), Failure> {
        let response = self
            .client
            .get(format!(
                "{}/youtube/v3/channels?part=snippet&mine=true",
                self.endpoints.api
            ))
            .bearer_auth(access)
            .send()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status().as_u16();
        let body = response
            .bytes()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        if status != 200 {
            return Err(classify_error(status, &body));
        }
        let value: Value = serde_json::from_slice(&body)
            .map_err(|_| Failure::Failed("YouTube sent an unexpected answer.".into()))?;
        let item = value["items"].get(0).ok_or_else(|| {
            Failure::Failed(
                "This Google account has no YouTube channel. Create one on youtube.com, then connect again."
                    .into(),
            )
        })?;
        let id = item["id"].as_str().unwrap_or("");
        if !super::store::valid_channel_id(id) {
            return Err(Failure::Failed("YouTube sent an unexpected answer.".into()));
        }
        let snippet = &item["snippet"];
        let title = snippet["title"].as_str().unwrap_or("").trim();
        let channel = Channel {
            id: id.to_owned(),
            title: if title.is_empty() { "YouTube channel".into() } else { title.chars().take(100).collect() },
            handle: snippet["customUrl"]
                .as_str()
                .filter(|handle| !handle.is_empty() && handle.len() <= 100)
                .map(str::to_owned),
            avatar: None,
            live: false,
        };
        let picture = snippet["thumbnails"]["default"]["url"]
            .as_str()
            .map(str::to_owned);
        Ok((channel, picture))
    }

    /// One page of the channel's uploads, newest first: the video ids, and where the next page starts.
    pub(super) async fn upload_ids(&self, access: &str, rest: &str, page: &str) -> Result<(Vec<String>, Option<String>), Failure> {
        let mut url = format!(
            "{}/youtube/v3/playlistItems?part=contentDetails&maxResults=50&playlistId=UU{rest}",
            self.endpoints.api
        );
        if !page.is_empty() {
            url.push_str("&pageToken=");
            url.extend(url::form_urlencoded::byte_serialize(page.as_bytes()));
        }
        // A channel that has never uploaded has no uploads playlist at all.
        let Some(listed) = self.get_json_if_found(access, &url).await? else {
            return Ok((Vec::new(), None));
        };
        let ids = listed["items"]
            .as_array()
            .map(|items| items.iter().filter_map(|item| item["contentDetails"]["videoId"].as_str().map(str::to_owned)).collect())
            .unwrap_or_default();
        let next = listed["nextPageToken"].as_str().filter(|token| !token.is_empty()).map(str::to_owned);
        Ok((ids, next))
    }

    pub(super) async fn videos(&self, access: &str, parts: &str, ids: &[String]) -> Result<Vec<Value>, Failure> {
        let videos = self
            .get_json(
                access,
                &format!("{}/youtube/v3/videos?part={parts}&maxResults=50&id={}", self.endpoints.api, ids.join(",")),
            )
            .await?;
        Ok(videos["items"].as_array().cloned().unwrap_or_default())
    }

    /// When this channel's videos are already waiting to go public. Reads the 50
    /// newest uploads (a scheduled video is always a recent one) and keeps the
    /// private ones that carry a go-public time. Needs only the read-only permission.
    pub async fn scheduled_times(&self, access: &str, channel: &str) -> Result<Vec<String>, Failure> {
        let Some(rest) = uploads_suffix(channel) else {
            return Ok(Vec::new());
        };
        let (ids, _) = self.upload_ids(access, rest, "").await?;
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        Ok(self
            .videos(access, "status", &ids)
            .await?
            .iter()
            .filter(|item| item["status"]["privacyStatus"] == "private")
            .filter_map(|item| item["status"]["publishAt"].as_str().map(str::to_owned))
            .collect())
    }

    /// The videos already on a channel, newest first, so the same one is not
    /// uploaded twice. Videos YouTube rejected or could not process are left out,
    /// since uploading those again is what should happen.
    pub async fn uploads(&self, access: &str, channel: &str) -> Result<Uploads, Failure> {
        let mut found = Uploads { videos: Vec::new(), complete: true };
        let Some(rest) = uploads_suffix(channel) else {
            return Ok(found);
        };
        let mut page = String::new();
        for _ in 0..UPLOAD_PAGES {
            let (ids, next) = self.upload_ids(access, rest, &page).await?;
            if !ids.is_empty() {
                for item in self.videos(access, "snippet,contentDetails,status", &ids).await? {
                    if matches!(item["status"]["uploadStatus"].as_str(), Some("deleted" | "failed" | "rejected")) {
                        continue;
                    }
                    let Some(id) = item["id"].as_str() else { continue };
                    found.videos.push(Upload {
                        id: id.to_owned(),
                        title: item["snippet"]["title"].as_str().unwrap_or("").to_owned(),
                        seconds: item["contentDetails"]["duration"].as_str().and_then(duration_seconds),
                    });
                }
            }
            match next {
                Some(token) => page = token,
                None => return Ok(found),
            }
        }
        found.complete = false;
        Ok(found)
    }

    async fn get_json(&self, access: &str, url: &str) -> Result<Value, Failure> {
        self.get_json_if_found(access, url)
            .await?
            .ok_or_else(|| Failure::Failed("YouTube returned an error (404).".into()))
    }

    /// Like `get_json`, with `None` for something YouTube says is not there.
    async fn get_json_if_found(&self, access: &str, url: &str) -> Result<Option<Value>, Failure> {
        let response = self
            .client
            .get(url)
            .bearer_auth(access)
            .send()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status().as_u16();
        let body = response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?;
        if status == 404 {
            return Ok(None);
        }
        if status != 200 {
            return Err(classify_error(status, &body));
        }
        serde_json::from_slice(&body)
            .map(Some)
            .map_err(|_| Failure::Failed("YouTube sent an unexpected answer.".into()))
    }

    /// The channel picture as a data URL. Optional: any problem means no picture.
    pub async fn fetch_avatar(&self, address: &str) -> Option<String> {
        let url = url::Url::parse(address).ok()?;
        let host_ok = url.scheme() == "https"
            && url
                .host_str()
                .is_some_and(|host| AVATAR_HOSTS.contains(&host));
        if !host_ok {
            return None;
        }
        let mut response = self.client.get(url).send().await.ok()?;
        let kind = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)?
            .to_str()
            .ok()?
            .to_owned();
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::store::MemoryVault;
    use crate::youtube::testing::{serve, Response, Server};

    fn broker(server: &Server, vault: Arc<MemoryVault>) -> Broker {
        Broker::new(
            api_client(false).unwrap(),
            upload_client(false).unwrap(),
            Endpoints {
                token: format!("{}/token", server.url),
                revoke: format!("{}/revoke", server.url),
                api: server.url.clone(),
                upload: format!("{}/upload", server.url),
            },
            Some(Credentials {
                client_id: "client".into(),
                client_secret: "secret".into(),
            }),
            vault,
        )
    }

    fn scopes() -> String {
        format!("{SCOPE_UPLOAD} {SCOPE_READONLY}")
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_code_is_exchanged_with_the_verifier_and_the_granted_scopes_are_read() {
        let reply = format!(
            r#"{{"access_token":"at","expires_in":3599,"refresh_token":"rt","scope":"{}"}}"#,
            scopes()
        );
        let server = serve(move |_| Response::new(200, &reply));
        let broker = broker(&server, Arc::default());
        let tokens = broker
            .exchange_code("the code", "ver", "http://127.0.0.1:1/")
            .await
            .unwrap();
        assert_eq!(tokens.refresh.as_deref(), Some("rt"));
        assert!(has_required_scopes(&tokens.scopes));
        let sent = &server.logged()[0];
        let body = String::from_utf8(sent.body.clone()).unwrap();
        assert_eq!(sent.method, "POST");
        assert!(body.contains("code=the+code") && body.contains("code_verifier=ver"));
        assert!(body.contains("grant_type=authorization_code"));
        assert!(body.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A1%2F"));
    }

    #[test]
    fn unticking_a_permission_on_the_consent_screen_is_detected() {
        assert!(!has_required_scopes(&[SCOPE_UPLOAD.to_string()]));
        assert!(!has_required_scopes(&[]));
        assert!(has_required_scopes(&[
            SCOPE_READONLY.to_string(),
            SCOPE_UPLOAD.to_string()
        ]));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_revoked_sign_in_asks_to_reconnect_and_forgets_the_cached_token() {
        let server = serve(|_| Response::new(400, r#"{"error":"invalid_grant"}"#));
        let vault = Arc::new(MemoryVault::default());
        vault.save("UCone", "old").unwrap();
        let broker = broker(&server, vault);
        broker.remember("UCone", "stale", Duration::from_secs(10_000));
        broker.forget("UCone");
        assert_eq!(broker.access_token("UCone").await, Err(Failure::Reconnect));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn access_tokens_are_refreshed_once_and_reused() {
        let server = serve(|_| {
            Response::new(
                200,
                r#"{"access_token":"fresh","expires_in":3599,"scope":""}"#,
            )
        });
        let vault = Arc::new(MemoryVault::default());
        vault.save("UCone", "rt").unwrap();
        let broker = broker(&server, vault);
        assert_eq!(broker.access_token("UCone").await.unwrap(), "fresh");
        assert_eq!(broker.access_token("UCone").await.unwrap(), "fresh");
        assert_eq!(server.logged().len(), 1);
        assert!(String::from_utf8(server.logged()[0].body.clone())
            .unwrap()
            .contains("refresh_token=rt"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_channel_without_a_saved_sign_in_must_be_reconnected() {
        let server = serve(|_| Response::new(500, ""));
        let broker = broker(&server, Arc::default());
        assert_eq!(broker.access_token("UCnone").await, Err(Failure::Reconnect));
        assert!(server.logged().is_empty());
    }

    #[tokio::test(flavor = "current_thread")]
    async fn scheduled_times_are_the_private_uploads_with_a_go_public_time() {
        let server = serve(|request| {
            assert_eq!(request.header("authorization"), "Bearer at");
            if request.target.contains("/playlistItems") {
                assert!(request.target.contains("playlistId=UUabc123"));
                Response::new(200, r#"{"items":[{"contentDetails":{"videoId":"a"}},{"contentDetails":{"videoId":"b"}},{"contentDetails":{"videoId":"c"}}]}"#)
            } else {
                assert!(request.target.contains("id=a,b,c"));
                Response::new(200, r#"{"items":[
                    {"id":"a","status":{"privacyStatus":"private","publishAt":"2030-01-02T18:00:00Z"}},
                    {"id":"b","status":{"privacyStatus":"private"}},
                    {"id":"c","status":{"privacyStatus":"public"}}]}"#)
            }
        });
        let broker = broker(&server, Arc::default());
        assert_eq!(
            broker.scheduled_times("at", "UCabc123").await.unwrap(),
            vec!["2030-01-02T18:00:00Z".to_string()]
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_channel_with_no_uploads_has_nothing_scheduled() {
        let server = serve(|_| Response::new(200, r#"{"items":[]}"#));
        let broker = broker(&server, Arc::default());
        assert!(broker.scheduled_times("at", "UCabc123").await.unwrap().is_empty());
        assert_eq!(server.logged().len(), 1);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn uploads_are_read_page_by_page_without_the_rejected_ones() {
        let server = serve(|request| {
            if request.target.contains("/playlistItems") {
                if request.target.contains("pageToken=next") {
                    Response::new(200, r#"{"items":[{"contentDetails":{"videoId":"c"}}]}"#)
                } else {
                    Response::new(200, r#"{"nextPageToken":"next","items":[{"contentDetails":{"videoId":"a"}},{"contentDetails":{"videoId":"b"}}]}"#)
                }
            } else if request.target.contains("id=c") {
                Response::new(200, r#"{"items":[{"id":"c","snippet":{"title":"Older"},"contentDetails":{"duration":"P0D"},"status":{"uploadStatus":"uploaded"}}]}"#)
            } else {
                assert!(request.target.contains("part=snippet,contentDetails,status"));
                Response::new(200, r#"{"items":[
                    {"id":"a","snippet":{"title":"Moon"},"contentDetails":{"duration":"PT1M5S"},"status":{"uploadStatus":"processed"}},
                    {"id":"b","snippet":{"title":"Refused"},"contentDetails":{"duration":"PT30S"},"status":{"uploadStatus":"rejected"}}]}"#)
            }
        });
        let found = broker(&server, Arc::default()).uploads("at", "UCabc123").await.unwrap();
        assert!(found.complete);
        assert_eq!(
            found.videos,
            vec![
                Upload { id: "a".into(), title: "Moon".into(), seconds: Some(65) },
                Upload { id: "c".into(), title: "Older".into(), seconds: None },
            ]
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn reading_uploads_stops_at_the_page_limit_and_says_there_are_more() {
        let server = serve(|request| {
            if request.target.contains("/playlistItems") {
                Response::new(200, r#"{"nextPageToken":"more","items":[{"contentDetails":{"videoId":"a"}}]}"#)
            } else {
                Response::new(200, r#"{"items":[]}"#)
            }
        });
        let found = broker(&server, Arc::default()).uploads("at", "UCabc123").await.unwrap();
        assert!(!found.complete);
        assert_eq!(server.logged().len(), UPLOAD_PAGES * 2);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_channel_that_never_uploaded_has_no_uploads() {
        let server = serve(|_| Response::new(404, r#"{"error":{"errors":[{"reason":"playlistNotFound"}]}}"#));
        let found = broker(&server, Arc::default()).uploads("at", "UCabc123").await.unwrap();
        assert!(found.complete && found.videos.is_empty());
    }

    #[test]
    fn youtube_lengths_are_read_as_seconds() {
        assert_eq!(duration_seconds("PT45S"), Some(45));
        assert_eq!(duration_seconds("PT1H2M3S"), Some(3723));
        assert_eq!(duration_seconds("P1DT1S"), Some(86_401));
        assert_eq!(duration_seconds("P0D"), None);
        assert_eq!(duration_seconds("soon"), None);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_signed_in_channel_is_read_from_youtube() {
        let server = serve(|request| {
            assert!(request.target.contains("mine=true"));
            assert_eq!(request.header("authorization"), "Bearer at");
            Response::new(
                200,
                r#"{"items":[{"id":"UCabc123","snippet":{"title":"Moon Tours","customUrl":"@moontours","thumbnails":{"default":{"url":"https://yt3.ggpht.com/a"}}}}]}"#,
            )
        });
        let (channel, picture) = broker(&server, Arc::default())
            .fetch_channel("at")
            .await
            .unwrap();
        assert_eq!(channel.id, "UCabc123");
        assert_eq!(channel.title, "Moon Tours");
        assert_eq!(channel.handle.as_deref(), Some("@moontours"));
        assert_eq!(picture.as_deref(), Some("https://yt3.ggpht.com/a"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn an_account_without_a_channel_gets_a_clear_message() {
        let server = serve(|_| Response::new(200, r#"{"items":[]}"#));
        let error = broker(&server, Arc::default())
            .fetch_channel("at")
            .await
            .unwrap_err();
        assert!(matches!(error, Failure::Failed(text) if text.contains("no YouTube channel")));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn pictures_only_come_from_google_image_hosts() {
        let server = serve(|_| Response::new(200, "x"));
        let broker = broker(&server, Arc::default());
        assert!(broker.fetch_avatar("https://evil.test/a.png").await.is_none());
        assert!(broker
            .fetch_avatar(&format!("{}/a.png", server.url))
            .await
            .is_none());
        assert!(server.logged().is_empty());
    }

    #[test]
    fn google_errors_become_actionable_messages() {
        let body = |reason: &str, message: &str| {
            format!(r#"{{"error":{{"message":"{message}","errors":[{{"reason":"{reason}"}}]}}}}"#)
        };
        assert_eq!(classify_error(401, b""), Failure::Reconnect);
        assert_eq!(
            classify_error(403, body("insufficientPermissions", "x").as_bytes()),
            Failure::Reconnect
        );
        assert_eq!(classify_error(403, body("quotaExceeded", "x").as_bytes()), Failure::Quota);
        assert_eq!(classify_error(403, body("dailyLimitExceeded", "x").as_bytes()), Failure::Quota);
        assert_eq!(classify_error(429, b""), Failure::Quota);
        assert!(matches!(
            classify_error(400, body("uploadLimitExceeded", "x").as_bytes()),
            Failure::Failed(text) if text.contains("upload limit")
        ));
        assert!(matches!(
            classify_error(403, body("youtubeSignupRequired", "x").as_bytes()),
            Failure::Failed(text) if text.contains("no YouTube channel")
        ));
        assert!(matches!(
            classify_error(400, body("invalidTitle", "Bad title").as_bytes()),
            Failure::Failed(text) if text.contains("Bad title")
        ));
        assert!(matches!(
            classify_error(500, b"<html>"),
            Failure::Failed(text) if text.contains("500")
        ));
    }

    #[test]
    fn failures_map_to_the_strings_the_interface_understands() {
        assert_eq!(Failure::Reconnect.message(), RECONNECT);
        assert_eq!(Failure::Canceled.message(), CANCELED);
        assert_eq!(Failure::Quota.message(), QUOTA);
        assert_eq!(Failure::StreamLost.message(), STREAM_LOST);
        assert_eq!(Failure::Failed("x".into()).message(), "x");
    }
}
