//! Talking to TikTok: exchanging and refreshing sign-in tokens, reading which
//! account a sign-in belongs to, sending a video to that account's inbox as a
//! draft, and turning TikTok's errors into plain words.
//!
//! A video is sent in pieces. TikTok needs the final size up front, so a clip
//! has to be completely exported before it can go up.

use crate::youtube::api::{form, Failure};
use crate::youtube::store::Vault;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    time::{Duration, Instant},
};

pub const NOT_CONFIGURED: &str = "TikTok publishing isn’t set up in this build of MiniVidCut.";
const NETWORK: &str = "Could not reach TikTok. Check your connection and try again.";
const TOKEN_MARGIN: Duration = Duration::from_secs(120);
const MAX_AVATAR: usize = 256 * 1024;
const AVATAR_HOST_SUFFIXES: [&str; 5] = ["tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com", "tiktokv.com", "tiktok.com"];
/// TikTok takes pieces of 5 MB to 64 MB (the last one may be up to 128 MB).
pub const CHUNK: u64 = 10 * 1024 * 1024;
const ATTEMPTS: u32 = 4;
/// How many times, at `poll` intervals, TikTok is asked whether it has the video before the upload is reported as sent.
const CONFIRM_ROUNDS: u32 = 30;

pub const REQUIRED_SCOPES: [&str; 2] = ["user.info.basic", "video.upload"];

#[derive(Clone)]
pub struct Credentials {
    pub client_key: String,
    pub client_secret: String,
}

impl Credentials {
    // Public binaries cannot protect a provider secret.
    #[cfg(not(debug_assertions))]
    pub fn from_build() -> Option<Self> {
        None
    }

    #[cfg(debug_assertions)]
    pub fn from_build() -> Option<Self> {
        let key = option_env!("MINIVIDCUT_TIKTOK_CLIENT_KEY")?.trim();
        let secret = option_env!("MINIVIDCUT_TIKTOK_CLIENT_SECRET")?.trim();
        (!key.is_empty() && !secret.is_empty()).then(|| Self {
            client_key: key.into(),
            client_secret: secret.into(),
        })
    }
}

#[derive(Clone)]
pub struct Endpoints {
    pub token: String,
    pub user_info: String,
    pub init: String,
    pub status: String,
    /// Where TikTok may say to send the pieces. Anything else is refused, so a
    /// tampered reply cannot make the app send a video somewhere unexpected.
    pub upload_hosts: Vec<String>,
}

impl Endpoints {
    pub fn tiktok() -> Self {
        Self {
            token: "https://open.tiktokapis.com/v2/oauth/token/".into(),
            user_info: "https://open.tiktokapis.com/v2/user/info/?fields=open_id,avatar_url,display_name".into(),
            init: "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/".into(),
            status: "https://open.tiktokapis.com/v2/post/publish/status/fetch/".into(),
            upload_hosts: vec!["tiktokapis.com".into(), "tiktok.com".into()],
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
    let builder = if long {
        builder.read_timeout(Duration::from_secs(90))
    } else {
        builder.timeout(Duration::from_secs(30))
    };
    builder.build().map_err(|_| NETWORK.to_string())
}

pub struct Tokens {
    pub access: String,
    pub expires_in: Duration,
    pub refresh: String,
    pub scopes: Vec<String>,
}

/// Both permissions are needed, and people can untick one on TikTok's consent screen.
pub fn has_required_scopes(scopes: &[String]) -> bool {
    REQUIRED_SCOPES.iter().all(|needed| scopes.iter().any(|scope| scope == needed))
}

fn text(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned()
}

/// Turns TikTok's `error` object into a failure. `None` means the call worked.
fn api_error(body: &Value) -> Option<Failure> {
    let error = body.get("error")?;
    let code = text(error, "code");
    if code.is_empty() || code == "ok" {
        return None;
    }
    let message = text(error, "message");
    Some(match code.as_str() {
        "access_token_invalid" | "scope_not_authorized" | "scope_permission_missed" => Failure::Reconnect,
        // Only a few videos can wait in someone's TikTok inbox at a time.
        "spam_risk_too_many_pending_share" => Failure::Quota,
        "rate_limit_exceeded" => Failure::Failed("TikTok is limiting how fast videos can be sent. Wait a few minutes and try again.".into()),
        "spam_risk" | "spam_risk_user_banned_from_posting" => Failure::Failed("TikTok isn’t allowing this account to receive videos right now.".into()),
        _ if !message.trim().is_empty() => Failure::Failed(message.trim().chars().take(300).collect()),
        _ => Failure::Failed(format!("TikTok couldn’t accept the video ({code}).")),
    })
}

fn json_body(body: &[u8]) -> Result<Value, Failure> {
    serde_json::from_slice(body).map_err(|_| Failure::Failed("TikTok sent an answer MiniVidCut couldn’t read.".into()))
}

/// Reads the answer to a sign-in or refresh. `refreshing` decides what a refusal
/// means: a refresh token that no longer works needs a new sign-in.
fn parse_tokens(body: &[u8], refreshing: bool) -> Result<Tokens, Failure> {
    let value = json_body(body)?;
    if let Some(error) = value.get("error").and_then(Value::as_str).filter(|error| !error.is_empty()) {
        return Err(match (refreshing, error) {
            (true, _) => Failure::Reconnect,
            (false, "access_denied") => Failure::Failed("The sign-in was canceled.".into()),
            _ => Failure::Failed("TikTok didn’t accept the sign-in. Try connecting again.".into()),
        });
    }
    let access = text(&value, "access_token");
    let refresh = text(&value, "refresh_token");
    if access.is_empty() || refresh.is_empty() {
        return Err(if refreshing { Failure::Reconnect } else { Failure::Failed("TikTok didn’t keep the sign-in. Connect again and approve every permission.".into()) });
    }
    Ok(Tokens {
        access,
        refresh,
        expires_in: Duration::from_secs(value.get("expires_in").and_then(Value::as_u64).unwrap_or(3600)),
        scopes: text(&value, "scope").split(',').filter(|scope| !scope.is_empty()).map(str::to_owned).collect(),
    })
}

/// How a file of `size` bytes is cut into pieces: the size of each piece and how
/// many there are. The last piece takes whatever is left over.
pub fn plan_chunks(size: u64, chunk: u64) -> (u64, u64) {
    let count = (size / chunk).max(1);
    (if count == 1 { size } else { chunk }, count)
}

/// First and last byte (inclusive) of piece `index`.
pub fn chunk_bounds(size: u64, chunk: u64, count: u64, index: u64) -> (u64, u64) {
    let start = index * chunk;
    let end = if index + 1 == count { size } else { start + chunk };
    (start, end - 1)
}

fn read_part(path: &Path, start: u64, length: u64) -> Result<Vec<u8>, String> {
    let mut file = std::fs::File::open(path).map_err(|_| "The clip can’t be read.".to_string())?;
    file.seek(SeekFrom::Start(start)).map_err(|error| error.to_string())?;
    let mut data = vec![0u8; length as usize];
    file.read_exact(&mut data).map_err(|_| "The clip ended sooner than expected.".to_string())?;
    Ok(data)
}

/// Talks to TikTok for every connected account and remembers short-lived access
/// tokens so a batch of uploads signs in once.
pub struct Broker {
    pub client: reqwest::Client,
    pub upload_client: reqwest::Client,
    pub endpoints: Endpoints,
    pub credentials: Option<Credentials>,
    pub vault: Arc<dyn Vault>,
    /// Size of each piece sent. Tests make this small.
    pub chunk: u64,
    /// How long to wait between asking TikTok whether it has the video.
    pub poll: Duration,
    cache: Mutex<HashMap<String, (String, Instant)>>,
}

impl Broker {
    pub fn new(client: reqwest::Client, upload_client: reqwest::Client, endpoints: Endpoints, credentials: Option<Credentials>, vault: Arc<dyn Vault>) -> Self {
        Self {
            client,
            upload_client,
            endpoints,
            credentials,
            vault,
            chunk: CHUNK,
            poll: Duration::from_millis(2500),
            cache: Mutex::new(HashMap::new()),
        }
    }

    fn credentials(&self) -> Result<&Credentials, Failure> {
        self.credentials.as_ref().ok_or_else(|| Failure::Failed(NOT_CONFIGURED.into()))
    }

    async fn post_form(&self, pairs: &[(&str, &str)]) -> Result<Vec<u8>, Failure> {
        let response = self
            .client
            .post(&self.endpoints.token)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form(pairs))
            .send()
            .await
            .map_err(|_| Failure::Offline(NETWORK))?;
        Ok(response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?.to_vec())
    }

    pub async fn exchange_code(&self, code: &str, verifier: &str, redirect_uri: &str) -> Result<Tokens, Failure> {
        let credentials = self.credentials()?;
        let body = self
            .post_form(&[
                ("client_key", &credentials.client_key),
                ("client_secret", &credentials.client_secret),
                ("code", code),
                ("grant_type", "authorization_code"),
                ("redirect_uri", redirect_uri),
                ("code_verifier", verifier),
            ])
            .await?;
        parse_tokens(&body, false)
    }

    async fn refresh(&self, refresh_token: &str) -> Result<Tokens, Failure> {
        let credentials = self.credentials()?;
        let body = self
            .post_form(&[
                ("client_key", &credentials.client_key),
                ("client_secret", &credentials.client_secret),
                ("grant_type", "refresh_token"),
                ("refresh_token", refresh_token),
            ])
            .await?;
        parse_tokens(&body, true)
    }

    pub fn remember(&self, account: &str, access: &str, expires_in: Duration) {
        let valid_until = Instant::now() + expires_in.saturating_sub(TOKEN_MARGIN);
        if let Ok(mut cache) = self.cache.lock() {
            cache.insert(account.to_owned(), (access.to_owned(), valid_until));
        }
    }

    pub fn forget(&self, account: &str) {
        if let Ok(mut cache) = self.cache.lock() {
            cache.remove(account);
        }
    }

    /// A working access token for the account, refreshing the sign-in when the
    /// last one has run out. TikTok may hand back a new refresh token, which is kept.
    pub async fn access_token(&self, account: &str) -> Result<String, Failure> {
        if let Ok(cache) = self.cache.lock() {
            if let Some((token, valid_until)) = cache.get(account) {
                if Instant::now() < *valid_until {
                    return Ok(token.clone());
                }
            }
        }
        let saved = self.vault.load(account)?.ok_or(Failure::Reconnect)?;
        let tokens = match self.refresh(&saved).await {
            Ok(tokens) => tokens,
            Err(Failure::Reconnect) => {
                self.forget(account);
                return Err(Failure::Reconnect);
            }
            Err(other) => return Err(other),
        };
        if tokens.refresh != saved {
            self.vault.save(account, &tokens.refresh)?;
        }
        self.remember(account, &tokens.access, tokens.expires_in);
        Ok(tokens.access)
    }

    async fn call(&self, request: reqwest::RequestBuilder) -> Result<Value, Failure> {
        let response = request.send().await.map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status();
        let bytes = response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?;
        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
            return Err(if status.is_server_error() { Failure::Offline(NETWORK) } else { Failure::Failed(format!("TikTok returned an error ({}).", status.as_u16())) });
        };
        match api_error(&value) {
            Some(failure) => Err(failure),
            None if status.is_success() => Ok(value),
            None => Err(Failure::Failed(format!("TikTok returned an error ({}).", status.as_u16()))),
        }
    }

    /// The account's id, name and picture address.
    pub async fn fetch_account(&self, access: &str) -> Result<(super::store::Account, Option<String>), Failure> {
        let value = self.call(self.client.get(&self.endpoints.user_info).bearer_auth(access)).await?;
        let user = value.pointer("/data/user").ok_or_else(|| Failure::Failed("TikTok didn’t say which account this is.".into()))?;
        let id = text(user, "open_id");
        if id.is_empty() {
            return Err(Failure::Failed("TikTok didn’t say which account this is.".into()));
        }
        let name = text(user, "display_name");
        let picture = Some(text(user, "avatar_url")).filter(|address| !address.is_empty());
        Ok((super::store::Account { name: if name.trim().is_empty() { "TikTok account".into() } else { name }, id, avatar: None }, picture))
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
    pub(super) async fn upload(&self, account: &str, path: &Path, cancel: &AtomicBool, progress: impl Fn(u64, u64)) -> Result<String, Failure> {
        self.upload_once(account, path, cancel, progress, None, |_| {}).await
    }

    /// Whether a video an earlier try sent reached TikTok whole.
    async fn has_all(&self, access: &str, publish_id: &str, size: u64) -> Result<bool, Failure> {
        let asked = self
            .client
            .post(&self.endpoints.status)
            .bearer_auth(access)
            .header("Content-Type", "application/json; charset=UTF-8")
            .body(json!({ "publish_id": publish_id }).to_string());
        let data = self.call(asked).await?["data"].clone();
        Ok(match text(&data, "status").as_str() {
            "FAILED" => false,
            "PROCESSING_UPLOAD" => data["uploaded_bytes"].as_u64().is_some_and(|bytes| bytes >= size),
            _ => true,
        })
    }

    /// Sends a video to the account's TikTok inbox as a draft, and returns its id.
    /// `progress` is called with bytes sent and the total after every piece.
    ///
    /// `note` is given that id just before the last piece goes, and `None` when it can no longer
    /// become a draft. `earlier` is the id an earlier try noted, which TikTok is asked about
    /// first, so a video is not sent twice.
    pub async fn upload_once(&self, account: &str, path: &Path, cancel: &AtomicBool, progress: impl Fn(u64, u64), earlier: Option<&str>, note: impl Fn(Option<&str>)) -> Result<String, Failure> {
        let size = std::fs::metadata(path).map(|info| info.len()).map_err(|_| Failure::Failed("The clip can’t be read.".into()))?;
        if size == 0 {
            return Err(Failure::Failed("The clip is empty.".into()));
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(Failure::Canceled);
        }
        let access = self.access_token(account).await?;
        if let Some(id) = earlier.filter(|id| !id.is_empty()) {
            match self.has_all(&access, id, size).await {
                Ok(true) => return Ok(id.into()),
                Ok(false) => note(None),
                // Nobody can say whether it arrived. The person looks, and trying again sends it anew.
                Err(Failure::Failed(_)) => {
                    note(None);
                    return Err(Failure::Failed("This video may be in your TikTok inbox already. Look there, and try again only if it isn’t.".into()));
                }
                Err(other) => return Err(other),
            }
        }
        let (chunk, count) = plan_chunks(size, self.chunk);
        let body = json!({ "source_info": { "source": "FILE_UPLOAD", "video_size": size, "chunk_size": chunk, "total_chunk_count": count } });
        let started = self
            .call(
                self.client
                    .post(&self.endpoints.init)
                    .bearer_auth(&access)
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .body(body.to_string()),
            )
            .await?;
        let publish_id = text(&started["data"], "publish_id");
        let upload_url = text(&started["data"], "upload_url");
        if publish_id.is_empty() || !self.upload_address_ok(&upload_url) {
            return Err(Failure::Failed("TikTok didn’t say where to send the video.".into()));
        }

        for index in 0..count {
            let (first, last) = chunk_bounds(size, chunk, count, index);
            let length = last - first + 1;
            let part = {
                let path = path.to_path_buf();
                tauri::async_runtime::spawn_blocking(move || read_part(&path, first, length))
                    .await
                    .map_err(|error| Failure::Failed(error.to_string()))?
                    .map_err(Failure::Failed)?
            };
            if index + 1 == count {
                note(Some(&publish_id));
            }
            self.send_part(&upload_url, part, first, last, size, cancel).await?;
            progress(last + 1, size);
        }
        if let Err(refused) = self.confirm(&access, &publish_id).await {
            note(None);
            return Err(refused);
        }
        Ok(publish_id)
    }

    async fn send_part(&self, address: &str, part: Vec<u8>, first: u64, last: u64, size: u64, cancel: &AtomicBool) -> Result<(), Failure> {
        let mut attempt = 0;
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Canceled);
            }
            attempt += 1;
            let sent = self
                .upload_client
                .put(address)
                .header("Content-Type", "video/mp4")
                .header("Content-Range", format!("bytes {first}-{last}/{size}"))
                .body(part.clone())
                .send()
                .await;
            let retry = match sent {
                Ok(response) => {
                    let status = response.status().as_u16();
                    if matches!(status, 200 | 201 | 206) {
                        return Ok(());
                    }
                    if status < 500 && status != 429 {
                        let detail = response.text().await.unwrap_or_default();
                        let reason = serde_json::from_str::<Value>(&detail).ok().and_then(|value| api_error(&value));
                        return Err(reason.unwrap_or_else(|| Failure::Failed(format!("TikTok refused part of the video ({status})."))));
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

    /// What TikTok says about a video that was sent: its status and, when it failed, why.
    pub async fn publish_status(&self, account: &str, publish_id: &str) -> Result<(String, String), Failure> {
        let access = self.access_token(account).await?;
        let value = self
            .call(
                self.client
                    .post(&self.endpoints.status)
                    .bearer_auth(&access)
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .body(json!({ "publish_id": publish_id }).to_string()),
            )
            .await?;
        Ok((text(&value["data"], "status"), text(&value["data"], "fail_reason")))
    }

    /// Waits for TikTok to say the draft reached the inbox. If it is still working
    /// after a while, the video is on its way and that is reported as success; the
    /// person can ask again later.
    async fn confirm(&self, access: &str, publish_id: &str) -> Result<(), Failure> {
        for round in 0..CONFIRM_ROUNDS {
            let value = self
                .call(
                    self.client
                        .post(&self.endpoints.status)
                        .bearer_auth(access)
                        .header("Content-Type", "application/json; charset=UTF-8")
                        .body(json!({ "publish_id": publish_id }).to_string()),
                )
                .await
                // TikTok already has the whole video. Failing here would make a second try send it twice.
                .unwrap_or(Value::Null);
            match text(&value["data"], "status").as_str() {
                "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" => return Ok(()),
                "FAILED" => {
                    let reason = text(&value["data"], "fail_reason");
                    return Err(Failure::Failed(if reason.is_empty() { "TikTok couldn’t process the video.".into() } else { format!("TikTok couldn’t process the video ({reason}).") }));
                }
                _ => {}
            }
            if round + 1 < CONFIRM_ROUNDS {
                tokio::time::sleep(self.poll).await;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::store::MemoryVault;
    use crate::youtube::testing::{serve, Request, Response, Server};

    fn broker(server: &Server, vault: Arc<MemoryVault>) -> Broker {
        let mut endpoints = Endpoints::tiktok();
        endpoints.token = format!("{}/token", server.url);
        endpoints.user_info = format!("{}/user", server.url);
        endpoints.init = format!("{}/init", server.url);
        endpoints.status = format!("{}/status", server.url);
        endpoints.upload_hosts = vec!["127.0.0.1".into()];
        let mut broker = Broker::new(
            client(false, false).unwrap(),
            client(false, true).unwrap(),
            endpoints,
            Some(Credentials { client_key: "key".into(), client_secret: "secret".into() }),
            vault,
        );
        broker.poll = Duration::ZERO;
        broker
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    fn body_text(request: &Request) -> String {
        String::from_utf8_lossy(&request.body).into_owned()
    }

    #[test]
    fn the_last_piece_takes_the_remainder_and_small_files_go_in_one_piece() {
        assert_eq!(plan_chunks(3_000_000, CHUNK), (3_000_000, 1));
        assert_eq!(plan_chunks(CHUNK * 3 + 123, CHUNK), (CHUNK, 3));
        assert_eq!(plan_chunks(CHUNK + 5, CHUNK), (CHUNK + 5, 1), "under two pieces' worth is one piece");
        let (chunk, count) = plan_chunks(CHUNK * 3 + 123, CHUNK);
        let ranges: Vec<_> = (0..count).map(|i| chunk_bounds(CHUNK * 3 + 123, chunk, count, i)).collect();
        assert_eq!(ranges[0], (0, CHUNK - 1));
        assert_eq!(ranges[2], (CHUNK * 2, CHUNK * 3 + 122), "the last piece reaches the end");
        // The pieces cover the file exactly once.
        assert_eq!(ranges.windows(2).filter(|pair| pair[0].1 + 1 != pair[1].0).count(), 0);
    }

    #[test]
    fn errors_become_plain_words_and_the_right_kind_of_failure() {
        let failure = |code: &str, message: &str| api_error(&json!({ "error": { "code": code, "message": message } }));
        assert_eq!(failure("ok", ""), None);
        assert_eq!(api_error(&json!({ "data": {} })), None);
        assert_eq!(failure("access_token_invalid", "x"), Some(Failure::Reconnect));
        assert_eq!(failure("scope_not_authorized", "x"), Some(Failure::Reconnect));
        assert_eq!(failure("spam_risk_too_many_pending_share", "x"), Some(Failure::Quota));
        assert!(matches!(failure("rate_limit_exceeded", ""), Some(Failure::Failed(text)) if text.contains("Wait a few minutes")));
        assert_eq!(failure("something_new", "Video is too long"), Some(Failure::Failed("Video is too long".into())));
        assert!(matches!(failure("something_new", ""), Some(Failure::Failed(text)) if text.contains("something_new")));
    }

    #[test]
    fn signing_in_sends_the_verifier_and_reads_the_account_and_permissions() {
        let server = serve(|request| {
            assert_eq!(request.target, "/token");
            Response::new(200, r#"{"access_token":"A1","refresh_token":"R1","open_id":"-000abc","expires_in":86400,"scope":"user.info.basic,video.upload"}"#)
        });
        let broker = broker(&server, Arc::default());
        let tokens = runtime().block_on(broker.exchange_code("the code", "verifier", "http://127.0.0.1:53683/tiktok/callback")).unwrap();
        assert_eq!((tokens.access.as_str(), tokens.refresh.as_str()), ("A1", "R1"));
        assert!(has_required_scopes(&tokens.scopes));
        assert!(!has_required_scopes(&["user.info.basic".to_string()]));
        let sent = body_text(&server.logged()[0]);
        for expected in ["client_key=key", "client_secret=secret", "code=the+code", "grant_type=authorization_code", "code_verifier=verifier"] {
            assert!(sent.contains(expected), "{expected} in {sent}");
        }
    }

    #[test]
    fn a_refused_sign_in_and_a_dead_refresh_token_are_told_apart() {
        let server = serve(|_| Response::new(200, r#"{"error":"invalid_grant","error_description":"expired"}"#));
        let broker = broker(&server, Arc::default());
        assert!(matches!(runtime().block_on(broker.exchange_code("c", "v", "r")), Err(Failure::Failed(_))));
        broker.vault.save("acct", "old").unwrap();
        assert_eq!(runtime().block_on(broker.access_token("acct")), Err(Failure::Reconnect));
        assert_eq!(runtime().block_on(broker.access_token("never-connected")), Err(Failure::Reconnect));
    }

    #[test]
    fn an_access_token_is_reused_until_it_expires_and_a_new_refresh_token_is_kept() {
        let server = serve(|_| Response::new(200, r#"{"access_token":"A2","refresh_token":"R2","open_id":"o","expires_in":86400,"scope":"user.info.basic,video.upload"}"#));
        let vault = Arc::new(MemoryVault::default());
        vault.save("acct", "R1").unwrap();
        let broker = broker(&server, vault.clone());
        let rt = runtime();
        assert_eq!(rt.block_on(broker.access_token("acct")).unwrap(), "A2");
        assert_eq!(rt.block_on(broker.access_token("acct")).unwrap(), "A2");
        assert_eq!(server.logged().len(), 1, "the second call used the remembered token");
        assert_eq!(vault.load("acct").unwrap().as_deref(), Some("R2"), "the rotated refresh token replaced the old one");
        assert!(body_text(&server.logged()[0]).contains("refresh_token=R1"));
    }

    #[test]
    fn the_account_is_read_from_its_profile() {
        let server = serve(|request| {
            assert_eq!(request.header("authorization"), "Bearer tok");
            Response::new(200, r#"{"data":{"user":{"open_id":"-000abc","display_name":"Moon Tours","avatar_url":"https://p16.tiktokcdn.com/a.jpeg"}},"error":{"code":"ok"}}"#)
        });
        let broker = broker(&server, Arc::default());
        let (account, picture) = runtime().block_on(broker.fetch_account("tok")).unwrap();
        assert_eq!((account.id.as_str(), account.name.as_str()), ("-000abc", "Moon Tours"));
        assert_eq!(picture.as_deref(), Some("https://p16.tiktokcdn.com/a.jpeg"));
        // Pictures are only fetched from TikTok's own hosts.
        assert!(runtime().block_on(broker.fetch_avatar("https://evil.example/a.png")).is_none());
        assert!(runtime().block_on(broker.fetch_avatar("http://p16.tiktokcdn.com/a.png")).is_none());
        assert!(runtime().block_on(broker.fetch_avatar("https://nottiktokcdn.com/a.png")).is_none());
    }

    /// A fake TikTok that accepts the init call, takes pieces on /put, and reports `status`.
    fn tiktok(status: &'static str, put_status: u16) -> Server {
        let base: Arc<Mutex<String>> = Arc::default();
        let known = base.clone();
        let server = serve(move |request| match request.target.as_str() {
            "/init" => Response::new(200, &format!(r#"{{"data":{{"publish_id":"v_inbox_file~1","upload_url":"{}/put?token=x"}},"error":{{"code":"ok"}}}}"#, known.lock().unwrap())),
            t if t.starts_with("/put") => Response::new(put_status, "{}"),
            "/status" => Response::new(200, &format!(r#"{{"data":{{"status":"{status}","fail_reason":"duplicate_content"}},"error":{{"code":"ok"}}}}"#)),
            other => panic!("unexpected call to {other}"),
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    fn connected(server: &Server) -> Broker {
        let vault = Arc::new(MemoryVault::default());
        let broker = broker(server, vault);
        broker.remember("acct", "tok", Duration::from_secs(3600));
        broker
    }

    #[test]
    fn a_video_is_sent_in_pieces_in_order_with_the_right_ranges_and_progress() {
        let server = tiktok("SEND_TO_USER_INBOX", 206);
        let mut broker = connected(&server);
        broker.chunk = 10;
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        let content: Vec<u8> = (0u8..35).collect();
        std::fs::write(&path, &content).unwrap();
        let seen = Mutex::new(Vec::new());
        let id = runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(false), |sent, total| seen.lock().unwrap().push((sent, total)))).unwrap();
        assert_eq!(id, "v_inbox_file~1");
        assert_eq!(*seen.lock().unwrap(), [(10, 35), (20, 35), (35, 35)], "three pieces; the last takes the remainder");
        let log = server.logged();
        let init: Value = serde_json::from_slice(&log[0].body).unwrap();
        assert_eq!(init["source_info"], json!({ "source": "FILE_UPLOAD", "video_size": 35, "chunk_size": 10, "total_chunk_count": 3 }));
        let puts: Vec<_> = log.iter().filter(|r| r.method == "PUT").collect();
        assert_eq!(puts.len(), 3);
        assert_eq!(puts[0].header("content-range"), "bytes 0-9/35");
        assert_eq!(puts[2].header("content-range"), "bytes 20-34/35");
        let joined: Vec<u8> = puts.iter().flat_map(|r| r.body.clone()).collect();
        assert_eq!(joined, content, "the pieces add up to the file");
        assert_eq!(puts[0].header("content-type"), "video/mp4");
        assert_eq!(log.last().unwrap().target, "/status");
    }

    #[test]
    fn a_draft_that_arrived_is_not_sent_twice() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, [1; 35]).unwrap();
        // (what TikTok says about the earlier try, whether the video is sent again)
        for (answer, status, again) in [
            (r#"{"data":{"status":"SEND_TO_USER_INBOX"},"error":{"code":"ok"}}"#, 200, false),
            (r#"{"data":{"status":"PROCESSING_UPLOAD","uploaded_bytes":35},"error":{"code":"ok"}}"#, 200, false),
            (r#"{"data":{"status":"PROCESSING_UPLOAD","uploaded_bytes":20},"error":{"code":"ok"}}"#, 200, true),
            (r#"{"data":{"status":"FAILED","fail_reason":"x"},"error":{"code":"ok"}}"#, 200, true),
            ("", 503, false),
        ] {
            let base: Arc<Mutex<String>> = Arc::default();
            let shared = base.clone();
            let server = serve(move |request| match request.target.as_str() {
                "/status" if String::from_utf8_lossy(&request.body).contains("earlier") => Response::new(status, answer),
                "/status" => Response::new(200, r#"{"data":{"status":"SEND_TO_USER_INBOX"},"error":{"code":"ok"}}"#),
                "/init" => Response::new(200, &format!(r#"{{"data":{{"publish_id":"new","upload_url":"{}/put"}},"error":{{"code":"ok"}}}}"#, shared.lock().unwrap())),
                _ => Response::new(201, ""),
            });
            *base.lock().unwrap() = server.url.clone();
            let notes = Mutex::new(Vec::new());
            let sent = runtime().block_on(connected(&server).upload_once("acct", &path, &AtomicBool::new(false), |_, _| {}, Some("earlier"), |note| notes.lock().unwrap().push(note.map(str::to_owned))));
            assert_eq!(server.logged().iter().any(|request| request.method == "PUT"), again, "{answer}");
            if status == 503 {
                assert!(matches!(sent, Err(Failure::Offline(_))), "asked again later");
                assert!(notes.lock().unwrap().is_empty(), "and still remembered");
            } else {
                assert_eq!(sent.unwrap(), if again { "new" } else { "earlier" });
                assert_eq!(*notes.lock().unwrap(), if again { vec![None, Some("new".to_owned())] } else { vec![] });
            }
        }
    }

    #[test]
    fn a_video_tiktok_already_has_is_not_called_failed_when_it_cannot_be_asked_about() {
        // The quote makes every answer about the video unreadable.
        let server = tiktok("\"", 201);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, b"video").unwrap();
        assert!(runtime().block_on(connected(&server).upload("acct", &path, &AtomicBool::new(false), |_, _| {})).is_ok());
    }

    #[test]
    fn a_video_that_tiktok_cannot_process_is_reported_with_its_reason() {
        let server = tiktok("FAILED", 201);
        let broker = connected(&server);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, b"video").unwrap();
        let outcome = runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(false), |_, _| {}));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("duplicate_content")));
    }

    #[test]
    fn a_video_still_processing_counts_as_sent() {
        let server = tiktok("PROCESSING_UPLOAD", 201);
        let broker = connected(&server);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, b"video").unwrap();
        assert!(runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(false), |_, _| {})).is_ok());
        assert_eq!(server.logged().iter().filter(|r| r.target == "/status").count(), CONFIRM_ROUNDS as usize, "it asked a limited number of times");
    }

    #[test]
    fn nothing_is_sent_when_canceled_empty_or_pointed_somewhere_unexpected() {
        let server = tiktok("SEND_TO_USER_INBOX", 201);
        let broker = connected(&server);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, b"video").unwrap();
        assert_eq!(runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(true), |_, _| {})), Err(Failure::Canceled));
        let empty = folder.path().join("empty.mp4");
        std::fs::write(&empty, b"").unwrap();
        assert!(matches!(runtime().block_on(broker.upload("acct", &empty, &AtomicBool::new(false), |_, _| {})), Err(Failure::Failed(_))));
        assert!(server.logged().is_empty(), "no request was made");

        // A reply that names another host is refused before any video is sent.
        let hostile = serve(|request| match request.target.as_str() {
            "/init" => Response::new(200, r#"{"data":{"publish_id":"p","upload_url":"https://evil.example/put"},"error":{"code":"ok"}}"#),
            other => panic!("unexpected call to {other}"),
        });
        let broker = connected(&hostile);
        let outcome = runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(false), |_, _| {}));
        assert!(matches!(outcome, Err(Failure::Failed(text)) if text.contains("where to send")));
    }

    #[test]
    fn a_refusal_from_tiktok_is_not_retried_and_a_hiccup_is() {
        let refused = tiktok("SEND_TO_USER_INBOX", 403);
        let broker = connected(&refused);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, b"video").unwrap();
        assert!(runtime().block_on(broker.upload("acct", &path, &AtomicBool::new(false), |_, _| {})).is_err());
        assert_eq!(refused.logged().iter().filter(|r| r.method == "PUT").count(), 1, "a 4xx is final");

        let hiccup_calls = Arc::new(Mutex::new(0));
        let counter = hiccup_calls.clone();
        let base: Arc<Mutex<String>> = Arc::default();
        let known = base.clone();
        let flaky = serve(move |request| match request.target.as_str() {
            "/init" => Response::new(200, &format!(r#"{{"data":{{"publish_id":"p","upload_url":"{}/put"}},"error":{{"code":"ok"}}}}"#, known.lock().unwrap())),
            "/put" => {
                let mut calls = counter.lock().unwrap();
                *calls += 1;
                Response::new(if *calls == 1 { 503 } else { 201 }, "{}")
            }
            _ => Response::new(200, r#"{"data":{"status":"SEND_TO_USER_INBOX"},"error":{"code":"ok"}}"#),
        });
        *base.lock().unwrap() = flaky.url.clone();
        assert!(runtime().block_on(connected(&flaky).upload("acct", &path, &AtomicBool::new(false), |_, _| {})).is_ok());
        assert_eq!(*hiccup_calls.lock().unwrap(), 2, "one failed try, then success");
    }

    #[test]
    fn a_sent_video_can_be_checked_again_later() {
        let server = tiktok("SEND_TO_USER_INBOX", 201);
        let broker = connected(&server);
        let (status, reason) = runtime().block_on(broker.publish_status("acct", "v_inbox_file~1")).unwrap();
        assert_eq!((status.as_str(), reason.as_str()), ("SEND_TO_USER_INBOX", "duplicate_content"));
        assert!(body_text(&server.logged()[0]).contains("v_inbox_file~1"));
        let failed = tiktok("FAILED", 201);
        let (status, reason) = runtime().block_on(connected(&failed).publish_status("acct", "x")).unwrap();
        assert_eq!((status.as_str(), reason.as_str()), ("FAILED", "duplicate_content"));
    }
}
