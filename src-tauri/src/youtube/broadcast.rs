//! Going live on a connected channel without copying a stream key. YouTube is asked for a
//! broadcast (what viewers see) and a stream (where the video goes), the two are joined, and
//! the address and key that come back are handed to the Live tab's own sender.
//!
//! The key is never written down: a new one is made for every broadcast. What is written down is
//! which broadcasts are open, so one left behind by a crash is closed the next time the app runs.

use super::{
    api::{classify_error, google_message, Broker, Failure, RECONNECT},
    store::valid_channel_id,
};
use crate::recording::live::{Broadcaster, Details, Opened};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

const NETWORK: &str = "Could not reach YouTube. Check your connection and try again.";
const NOT_ALLOWED: &str = "MiniVidCut may not go live on this channel yet. Edit this destination and choose Allow live.";
/// YouTube wants a start time in the future. The broadcast starts when the video arrives, not then.
const START_IN: i64 = 30;
/// How long ending waits for a broadcast that is still starting.
const CLOSE_TRIES: u32 = 24;

/// `YYYY-MM-DDTHH:MM:SS.000Z` for a Unix time.
pub(super) fn utc_text(seconds: i64) -> String {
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

/// What YouTube said no to, in words that say what to do about it.
fn classify(status: u16, body: &[u8]) -> Failure {
    let (reasons, _) = google_message(body);
    let has = |wanted: &str| reasons.iter().any(|reason| reason == wanted);
    let say = |text: &str| Failure::Failed(text.into());
    if has("liveStreamingNotEnabled") {
        return say("Live streaming is not turned on for this channel. Turn it on at youtube.com/features, then try again. YouTube can take up to a day.");
    }
    if has("livePermissionBlocked") {
        return say("YouTube has paused live streaming on this channel. See youtube.com/features for the reason.");
    }
    if has("insufficientLivePermissions") || has("insufficientPermissions") || has("ACCESS_TOKEN_SCOPE_INSUFFICIENT") {
        return say(NOT_ALLOWED);
    }
    if has("userBroadcastsExceedLimit") {
        return say("This channel has too many live or scheduled streams. Delete some in YouTube Studio, then try again.");
    }
    if has("userRequestsExceedRateLimit") || has("rateLimitExceeded") {
        return say("This channel started too many streams in a short time. Wait a few minutes, then try again.");
    }
    if has("invalidScheduledStartTime") {
        return say("YouTube turned down the start time. Check that this computer's clock is right, then try again.");
    }
    if has("invalidTitle") || has("titleRequired") {
        return say("YouTube didn’t accept the title. Change it and try again.");
    }
    if has("invalidDescription") {
        return say("YouTube didn’t accept the description. Change it and try again.");
    }
    match classify_error(status, body) {
        Failure::Quota => say("YouTube’s daily limit for MiniVidCut has been reached. To go live today, add a stream URL and key from YouTube Studio."),
        Failure::Failed(text) => Failure::Failed(text.replace("rejected the upload", "turned the stream down").replace("the video details", "the stream details")),
        other => other,
    }
}

/// The words for a failure as the row in the Live tab shows them.
fn words(failure: Failure) -> String {
    match failure {
        Failure::Reconnect => "The sign-in for this channel stopped working. Connect it again in Settings, then allow live.".into(),
        other => {
            let text = other.message();
            if text == RECONNECT { NOT_ALLOWED.into() } else { text }
        }
    }
}

/// One broadcast this app opened and has not closed yet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Open {
    channel: String,
    broadcast: String,
    stream: String,
}

impl Broker {
    /// One call to the live part of the YouTube API.
    async fn live_call(&self, method: reqwest::Method, access: &str, path: &str, body: Option<Value>) -> Result<Value, Failure> {
        let mut request = self.client.request(method, format!("{}/youtube/v3/{path}", self.endpoints.api)).bearer_auth(access);
        request = match body {
            Some(body) => request.header("Content-Type", "application/json").body(body.to_string()),
            // YouTube turns down a POST that does not say how long it is.
            None => request.header("Content-Length", "0"),
        };
        let response = request.send().await.map_err(|_| Failure::Offline(NETWORK))?;
        let status = response.status().as_u16();
        let body = response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?;
        if !(200..300).contains(&status) {
            return Err(classify(status, &body));
        }
        if body.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&body).map_err(|_| Failure::Failed("YouTube sent an unexpected answer.".into()))
    }

    /// Makes a stream and a broadcast and joins them. Nothing is public until video arrives.
    async fn open_broadcast(&self, access: &str, details: &Details, now: i64) -> Result<(Open, String), Failure> {
        let unexpected = || Failure::Failed("YouTube sent an unexpected answer.".into());
        let stream = self
            .live_call(reqwest::Method::POST, access, "liveStreams?part=snippet,cdn,contentDetails", Some(json!({
                "snippet": { "title": "MiniVidCut" },
                "cdn": { "ingestionType": "rtmp", "resolution": "variable", "frameRate": "variable" },
                "contentDetails": { "isReusable": false },
            })))
            .await?;
        let stream_id = stream["id"].as_str().filter(|id| valid_id(id)).ok_or_else(unexpected)?.to_owned();
        let ingestion = &stream["cdn"]["ingestionInfo"];
        let address = ingestion["rtmpsIngestionAddress"].as_str().or_else(|| ingestion["ingestionAddress"].as_str()).ok_or_else(unexpected)?;
        let key = ingestion["streamName"].as_str().filter(|key| !key.is_empty()).ok_or_else(unexpected)?;
        let link = format!("{}/{key}", address.trim_end_matches('/'));

        let broadcast = self
            .live_call(reqwest::Method::POST, access, "liveBroadcasts?part=snippet,status,contentDetails", Some(json!({
                "snippet": { "title": details.title, "description": details.description, "scheduledStartTime": utc_text(now + START_IN) },
                "status": { "privacyStatus": details.privacy.name(), "selfDeclaredMadeForKids": details.made_for_kids },
                // It goes live as the video arrives. It is not ended by a minute without video,
                // because a connection that drops for longer than that is still reconnecting.
                "contentDetails": { "enableAutoStart": true, "enableAutoStop": false, "monitorStream": { "enableMonitorStream": false } },
            })))
            .await?;
        let id = broadcast["id"].as_str().filter(|id| valid_id(id)).ok_or_else(unexpected)?.to_owned();
        if let Err(failure) = self.live_call(reqwest::Method::POST, access, &format!("liveBroadcasts/bind?part=id&id={id}&streamId={stream_id}"), None).await {
            // Never leave an empty event on the channel's page.
            let _ = self.live_call(reqwest::Method::DELETE, access, &format!("liveBroadcasts?id={id}"), None).await;
            return Err(failure);
        }
        Ok((Open { channel: String::new(), broadcast: id, stream: stream_id }, link))
    }

    /// Ends a broadcast. One that never went live is removed, since it has nothing to keep.
    /// One that did is only ever completed: its recording stays on the channel.
    async fn close_broadcast(&self, access: &str, id: &str, wait: Duration) -> Result<(), Failure> {
        for _ in 0..CLOSE_TRIES {
            let found = self.live_call(reqwest::Method::GET, access, &format!("liveBroadcasts?part=status&id={id}"), None).await?;
            match found["items"][0]["status"]["lifeCycleStatus"].as_str() {
                None | Some("complete" | "revoked") => return Ok(()),
                Some("created" | "ready") => {
                    self.live_call(reqwest::Method::DELETE, access, &format!("liveBroadcasts?id={id}"), None).await?;
                    return Ok(());
                }
                Some("live" | "testing") => {
                    self.live_call(reqwest::Method::POST, access, &format!("liveBroadcasts/transition?part=status&broadcastStatus=complete&id={id}"), None).await?;
                    return Ok(());
                }
                // Still starting: it can be ended once it has started.
                Some(_) => tokio::time::sleep(wait).await,
            }
        }
        Err(Failure::Failed("YouTube did not finish starting this stream.".into()))
    }

    /// Whether video is still arriving on a stream.
    async fn receiving(&self, access: &str, stream: &str) -> Result<bool, Failure> {
        let found = self.live_call(reqwest::Method::GET, access, &format!("liveStreams?part=status&id={stream}"), None).await?;
        Ok(found["items"][0]["status"]["streamStatus"] == "active")
    }
}

fn valid_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// What the Live tab uses to open and close broadcasts.
pub(crate) struct YouTubeLive {
    broker: Arc<Broker>,
    /// The broadcasts that are open, written down so a crash does not leave them behind.
    file: PathBuf,
    writing: Mutex<()>,
    wait: Duration,
}

impl YouTubeLive {
    pub(super) fn new(broker: Arc<Broker>, file: PathBuf) -> Arc<Self> {
        Arc::new(Self { broker, file, writing: Mutex::new(()), wait: Duration::from_secs(5) })
    }

    fn lock(&self) -> MutexGuard<'_, ()> {
        self.writing.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn open_ones(&self) -> Vec<Open> {
        std::fs::read(&self.file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    /// A list that cannot be written only means a crash would leave a stream open, so it is not
    /// a reason to stop someone going live.
    fn note(&self, change: impl FnOnce(&mut Vec<Open>)) {
        let _guard = self.lock();
        let mut list = self.open_ones();
        change(&mut list);
        if let Ok(text) = serde_json::to_vec(&list) {
            let temporary = self.file.with_extension("tmp");
            let _ = std::fs::write(&temporary, text).and_then(|()| std::fs::rename(&temporary, &self.file));
        }
    }

    async fn finish(&self, channel: &str, broadcast: &str) -> Result<(), Failure> {
        let access = self.broker.access_token(channel).await?;
        self.broker.close_broadcast(&access, broadcast, self.wait).await?;
        self.note(|list| list.retain(|open| open.broadcast != broadcast));
        Ok(())
    }

    /// Closes what an earlier run left open. A stream that is still being sent to belongs to
    /// another copy of the app, so it is left alone.
    pub(super) async fn sweep(&self) {
        let left = self.open_ones();
        for _ in 0..5 {
            let mut busy = false;
            for open in &left {
                if !self.open_ones().contains(open) || !valid_channel_id(&open.channel) || !valid_id(&open.broadcast) || !valid_id(&open.stream) {
                    continue;
                }
                let receiving = match self.broker.access_token(&open.channel).await {
                    Ok(access) => self.broker.receiving(&access, &open.stream).await,
                    Err(failure) => Err(failure),
                };
                match receiving {
                    Ok(false) => busy |= self.finish(&open.channel, &open.broadcast).await.is_err(),
                    // Disconnected since, so there is no way to ask any more.
                    Err(Failure::Reconnect) => {}
                    Ok(true) | Err(_) => busy = true,
                }
            }
            if !busy {
                return;
            }
            tokio::time::sleep(self.wait * 12).await;
        }
    }
}

impl Broadcaster for YouTubeLive {
    fn open(&self, channel: &str, details: &Details) -> Result<Opened, String> {
        if !valid_channel_id(channel) {
            return Err("That channel isn’t connected.".into());
        }
        tauri::async_runtime::block_on(async {
            let access = self.broker.access_token(channel).await.map_err(words)?;
            let now = i64::try_from(super::unix_now()).unwrap_or(0);
            let (open, link) = self.broker.open_broadcast(&access, details, now).await.map_err(words)?;
            let broadcast = open.broadcast.clone();
            self.note(|list| list.push(Open { channel: channel.into(), ..open }));
            Ok(Opened { watch: format!("https://youtu.be/{broadcast}"), broadcast, link })
        })
    }

    fn close(self: Arc<Self>, channel: String, broadcast: String) {
        tauri::async_runtime::spawn(async move {
            // What could not be closed stays on the list and is closed the next time the app runs.
            for _ in 0..3 {
                if self.finish(&channel, &broadcast).await.is_ok() {
                    return;
                }
                tokio::time::sleep(self.wait * 2).await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::super::{api::{api_client, Credentials, Endpoints}, store::{MemoryVault, Vault as _}, testing::{serve, Request, Response, Server}};
    use super::*;
    use crate::recording::live::Privacy;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const CHANNEL: &str = "UCabcdefghijklmnopqrstuv";

    fn live(server: &Server, folder: &std::path::Path) -> Arc<YouTubeLive> {
        let vault = Arc::new(MemoryVault::default());
        vault.save(CHANNEL, "refresh").unwrap();
        let client = api_client(false).unwrap();
        let endpoints = Endpoints { token: format!("{}/token", server.url), revoke: format!("{}/revoke", server.url), api: server.url.clone(), upload: server.url.clone() };
        let broker = Broker::new(client.clone(), client, endpoints, Some(Credentials { client_id: "id".into(), client_secret: "secret".into() }), vault);
        broker.remember(CHANNEL, "access", Duration::from_secs(3600));
        Arc::new(YouTubeLive { broker: Arc::new(broker), file: folder.join("open.json"), writing: Mutex::new(()), wait: Duration::from_millis(5) })
    }

    fn details() -> Details {
        Details { title: "Sunday service".into(), description: String::new(), privacy: Privacy::Unlisted, made_for_kids: false }
    }

    fn made(request: &Request) -> Response {
        match (request.method.as_str(), request.target.split('?').next().unwrap()) {
            ("POST", "/youtube/v3/liveStreams") => Response::new(200, r#"{"id":"stream1","cdn":{"ingestionInfo":{"streamName":"abcd-secret","ingestionAddress":"rtmp://a.rtmp.youtube.com/live2","rtmpsIngestionAddress":"rtmps://a.rtmps.youtube.com/live2"}}}"#),
            ("POST", "/youtube/v3/liveBroadcasts") => Response::new(200, r#"{"id":"cast1"}"#),
            ("DELETE", _) => Response::new(204, ""),
            _ => Response::new(200, "{}"),
        }
    }

    fn refusal(status: u16, reason: &str) -> Response {
        Response::new(status, &json!({ "error": { "message": "no", "errors": [{ "reason": reason }] } }).to_string())
    }

    fn asked(server: &Server) -> Vec<String> {
        server.logged().iter().map(|request| format!("{} {}", request.method, request.target)).collect()
    }

    #[test]
    fn a_broadcast_is_made_joined_to_a_stream_and_written_down_without_its_key() {
        let folder = tempfile::tempdir().unwrap();
        let server = serve(made);
        let opened = live(&server, folder.path()).open(CHANNEL, &details()).unwrap();
        assert_eq!(opened.link, "rtmps://a.rtmps.youtube.com/live2/abcd-secret");
        assert_eq!((opened.broadcast.as_str(), opened.watch.as_str()), ("cast1", "https://youtu.be/cast1"));
        let requests = server.logged();
        let sent: Value = serde_json::from_slice(&requests[1].body).unwrap();
        assert_eq!((sent["snippet"]["title"].as_str(), sent["status"]["privacyStatus"].as_str()), (Some("Sunday service"), Some("unlisted")));
        assert_eq!((&sent["contentDetails"]["enableAutoStart"], &sent["contentDetails"]["enableAutoStop"]), (&json!(true), &json!(false)));
        assert_eq!(sent["status"]["selfDeclaredMadeForKids"], json!(false));
        assert_eq!(requests[2].target, "/youtube/v3/liveBroadcasts/bind?part=id&id=cast1&streamId=stream1");
        assert!(requests.iter().all(|request| request.header("authorization") == "Bearer access"));
        let saved = std::fs::read_to_string(folder.path().join("open.json")).unwrap();
        assert!(saved.contains("cast1") && !saved.contains("secret"), "{saved}");
    }

    #[test]
    fn a_broadcast_that_cannot_be_joined_is_taken_away_again() {
        let folder = tempfile::tempdir().unwrap();
        let server = serve(|request| if request.target.contains("/bind") { refusal(403, "liveStreamingNotEnabled") } else { made(request) });
        let error = live(&server, folder.path()).open(CHANNEL, &details()).err().unwrap();
        assert!(error.contains("youtube.com/features"), "{error}");
        assert_eq!(asked(&server).last().unwrap(), "DELETE /youtube/v3/liveBroadcasts?id=cast1");
        assert!(!folder.path().join("open.json").exists());
    }

    #[test]
    fn every_refusal_says_what_to_do() {
        for (status, reason, says) in [
            (403, "livePermissionBlocked", "paused live streaming"),
            (403, "insufficientLivePermissions", "Allow live"),
            (403, "insufficientPermissions", "Allow live"),
            (403, "userBroadcastsExceedLimit", "too many live or scheduled"),
            (403, "userRequestsExceedRateLimit", "Wait a few minutes"),
            (403, "quotaExceeded", "stream URL and key"),
            (400, "invalidScheduledStartTime", "clock"),
            (401, "authError", "Connect it again"),
        ] {
            let body = json!({ "error": { "message": "no", "errors": [{ "reason": reason }] } }).to_string();
            let text = words(classify(status, body.as_bytes()));
            assert!(text.contains(says), "{reason} said {text:?}");
        }
        assert!(!words(classify(500, b"{}")).contains("upload"));
    }

    fn with_status(states: &'static [&'static str]) -> Server {
        let at = AtomicUsize::new(0);
        serve(move |request| {
            if request.method == "GET" && request.target.starts_with("/youtube/v3/liveBroadcasts") {
                let state = states[at.fetch_add(1, Ordering::SeqCst).min(states.len() - 1)];
                return Response::new(200, &json!({ "items": [{ "status": { "lifeCycleStatus": state } }] }).to_string());
            }
            if request.method == "GET" {
                return Response::new(200, r#"{"items":[{"status":{"streamStatus":"inactive"}}]}"#);
            }
            made(request)
        })
    }

    fn close(states: &'static [&'static str]) -> Vec<String> {
        let folder = tempfile::tempdir().unwrap();
        let server = with_status(states);
        let live = live(&server, folder.path());
        live.note(|list| list.push(Open { channel: CHANNEL.into(), broadcast: "cast1".into(), stream: "stream1".into() }));
        tauri::async_runtime::block_on(live.finish(CHANNEL, "cast1")).unwrap();
        assert!(live.open_ones().is_empty());
        asked(&server).into_iter().filter(|line| !line.starts_with("GET")).collect()
    }

    #[test]
    fn a_broadcast_that_went_live_is_completed_and_never_deleted() {
        let complete = "POST /youtube/v3/liveBroadcasts/transition?part=status&broadcastStatus=complete&id=cast1";
        assert_eq!(close(&["live"]), [complete]);
        assert_eq!(close(&["liveStarting", "liveStarting", "live"]), [complete]);
        assert!(close(&["complete"]).is_empty());
        // Nothing ever arrived, so there is no recording to lose.
        assert_eq!(close(&["ready"]), ["DELETE /youtube/v3/liveBroadcasts?id=cast1"]);
    }

    #[test]
    fn what_a_crash_left_open_is_closed_unless_it_is_still_being_sent_to() {
        let folder = tempfile::tempdir().unwrap();
        let left = Open { channel: CHANNEL.into(), broadcast: "cast1".into(), stream: "stream1".into() };
        let server = with_status(&["live"]);
        let closing = live(&server, folder.path());
        closing.note(|list| list.push(left.clone()));
        tauri::async_runtime::block_on(closing.sweep());
        assert!(closing.open_ones().is_empty());

        let server = serve(|_| Response::new(200, r#"{"items":[{"status":{"streamStatus":"active","lifeCycleStatus":"live"}}]}"#));
        let other = live(&server, folder.path());
        other.note(|list| list.push(left.clone()));
        tauri::async_runtime::block_on(other.sweep());
        assert_eq!(other.open_ones(), [left]);
        assert!(asked(&server).iter().all(|line| line.starts_with("GET /youtube/v3/liveStreams")));
    }

    #[test]
    fn times_are_written_the_way_youtube_reads_them() {
        assert_eq!(utc_text(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(utc_text(1_798_761_600), "2027-01-01T00:00:00.000Z");
    }
}
