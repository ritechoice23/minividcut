//! Sends one video file to YouTube with Google's resumable upload protocol:
//! the file goes up in chunks, and a dropped connection resumes from what
//! YouTube already has instead of starting over.

use super::api::{classify_error, Failure};
use crate::streams::{Growth, Phase};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    future::Future,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use url::Url;

/// YouTube's own ceiling for one upload.
const MAX_BYTES: u64 = 256 * 1024 * 1024 * 1024;
/// Chunks must be a multiple of 256 KiB.
pub const CHUNK: u64 = 8 * 1024 * 1024;
const LOST: &str = "The connection to YouTube kept dropping. Try again.";
const UNNAMED: &str = "YouTube finished the upload but didn’t say which video it is. Check YouTube Studio.";
const EXPIRED: &str = "The upload session expired. Try uploading again.";
const SESSION_HOSTS: [&str; 3] = [".googleapis.com", ".google.com", ".youtube.com"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Privacy {
    Private,
    Unlisted,
    Public,
}

impl Privacy {
    fn as_str(self) -> &'static str {
        match self {
            Privacy::Private => "private",
            Privacy::Unlisted => "unlisted",
            Privacy::Public => "public",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub privacy: Privacy,
    /// YouTube requires every video to be declared as made for kids or not.
    #[serde(default)]
    pub made_for_kids: bool,
    /// When the video should go public, as UTC like `2026-12-01T17:00:00.000Z`.
    /// YouTube keeps it private until then, so `privacy` is ignored when this is set.
    #[serde(default)]
    pub publish_at: Option<String>,
}

/// Seconds since 1970 for a UTC time written `YYYY-MM-DDTHH:MM:SS[.fraction]Z`,
/// or None for anything else. Only this exact shape is accepted, because it is
/// sent to YouTube as written.
pub fn parse_utc(text: &str) -> Option<i64> {
    let text = text.strip_suffix('Z')?;
    let (date, time) = text.split_once('T')?;
    let (clock, fraction) = match time.split_once('.') {
        Some((clock, fraction)) => (clock, Some(fraction)),
        None => (time, None),
    };
    if fraction.is_some_and(|digits| digits.is_empty() || digits.len() > 9 || !digits.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    let number = |part: &str, width: usize| (part.len() == width && part.chars().all(|c| c.is_ascii_digit())).then(|| part.parse::<i64>().ok()).flatten();
    let mut d = date.split('-');
    let (year, month, day) = (number(d.next()?, 4)?, number(d.next()?, 2)?, number(d.next()?, 2)?);
    let mut t = clock.split(':');
    let (hour, minute, second) = (number(t.next()?, 2)?, number(t.next()?, 2)?, number(t.next()?, 2)?);
    if d.next().is_some() || t.next().is_some() || !(1..=12).contains(&month) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days_in_month = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(month - 1) as usize];
    if day < 1 || day > days_in_month {
        return None;
    }
    // Days from 1970-01-01 (Howard Hinnant's civil-from-days algorithm, reversed).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + hour * 3600 + minute * 60 + second)
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs() as i64)
}

impl Metadata {
    /// Checks the limits YouTube enforces so a bad title fails here, with a
    /// clear message, instead of after the whole file has uploaded.
    pub fn validate(&self) -> Result<(), String> {
        self.validate_at(now_seconds())
    }

    /// Everything that is sent to YouTube about the video, as one string, so a
    /// saved upload is only continued when nothing about it has changed.
    pub fn fingerprint(&self) -> String {
        format!(
            "{}\u{0}{}\u{0}{:?}\u{0}{}\u{0}{}\u{0}{}",
            self.title.trim(),
            self.description,
            self.tags,
            self.privacy.as_str(),
            self.made_for_kids,
            self.publish_at.as_deref().unwrap_or("")
        )
    }

    /// `validate`, with the current time given so it can be tested.
    pub fn validate_at(&self, now: i64) -> Result<(), String> {
        if let Some(at) = &self.publish_at {
            let when = parse_utc(at).ok_or("The publish time isn’t valid.")?;
            if when <= now {
                return Err("The publish time has already passed. Pick a later one.".into());
            }
        }
        let title = self.title.trim();
        if title.is_empty() {
            return Err("Give the video a title.".into());
        }
        if title.chars().count() > 100 {
            return Err("The title can be at most 100 characters.".into());
        }
        if title.chars().any(char::is_control) {
            return Err("The title can’t contain line breaks.".into());
        }
        if self.description.len() > 5000 {
            return Err("The description is too long (5,000 characters at most).".into());
        }
        let angled = |text: &str| text.contains(['<', '>']);
        if angled(title) || angled(&self.description) || self.tags.iter().any(|tag| angled(tag)) {
            return Err("YouTube doesn’t allow < or > in titles, descriptions or tags.".into());
        }
        if self.tags.iter().any(|tag| tag.trim().is_empty()) {
            return Err("Tags can’t be empty.".into());
        }
        let tag_length: usize = self.tags.iter().map(|tag| tag.chars().count() + 1).sum();
        if tag_length > 500 {
            return Err("The tags are too long (500 characters in total).".into());
        }
        Ok(())
    }

    fn body(&self) -> Value {
        let mut snippet = json!({
            "title": self.title.trim(),
            "description": self.description,
            // "People & Blogs": a safe default that people can change in Studio.
            "categoryId": "22",
        });
        if !self.tags.is_empty() {
            snippet["tags"] = json!(self.tags.iter().map(|tag| tag.trim()).collect::<Vec<_>>());
        }
        let mut status = json!({
            "privacyStatus": self.privacy.as_str(),
            "selfDeclaredMadeForKids": self.made_for_kids,
            "embeddable": true,
        });
        if let Some(at) = &self.publish_at {
            // A scheduled video must start out private; YouTube makes it public at that time.
            status["privacyStatus"] = json!("private");
            status["publishAt"] = json!(at);
        }
        json!({ "snippet": snippet, "status": status })
    }
}

pub struct VideoFile {
    pub path: PathBuf,
    pub len: u64,
    /// When the file last changed (Unix seconds), so a saved upload is never reused for a different file.
    pub modified: u64,
    pub mime: &'static str,
    /// Set when the file is still being written and is uploaded as it grows.
    pub growth: Option<Arc<Growth>>,
}

impl VideoFile {
    pub fn open(path: &Path) -> Result<Self, String> {
        if !path.is_absolute() {
            return Err("Choose an exported video to upload.".into());
        }
        let mime = match path
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("mp4" | "m4v") => "video/mp4",
            Some("mov") => "video/quicktime",
            Some("webm") => "video/webm",
            Some("mkv") => "video/x-matroska",
            _ => return Err("YouTube can only take MP4, MOV, WebM or MKV videos.".into()),
        };
        let info = path
            .metadata()
            .map_err(|_| "The exported video can’t be found. Export it again.".to_string())?;
        if !info.is_file() || info.len() == 0 {
            return Err("The exported video is empty or missing. Export it again.".into());
        }
        if info.len() > MAX_BYTES {
            return Err("The video is larger than YouTube’s 256 GB limit.".into());
        }
        let modified = info
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |elapsed| elapsed.as_secs());
        Ok(Self {
            path: path.to_path_buf(),
            len: info.len(),
            modified,
            mime,
            growth: None,
        })
    }

    /// A clip that is still being exported. It is uploaded a piece at a time as
    /// it is written, and the total is only known once the export is done.
    pub fn growing(growth: Arc<Growth>) -> Result<Self, String> {
        if !growth.path().is_absolute() {
            return Err("Choose an exported video to upload.".into());
        }
        Ok(Self {
            path: growth.path().to_path_buf(),
            len: 0,
            modified: 0,
            mime: "video/mp4",
            growth: Some(growth),
        })
    }

    /// The full size, once it is known.
    pub fn total(&self) -> Option<u64> {
        match &self.growth {
            None => Some(self.len),
            Some(growth) => growth.final_len(),
        }
    }

    /// How many bytes are complete and can be read now.
    pub fn available(&self) -> u64 {
        match &self.growth {
            None => self.len,
            Some(growth) => growth.final_len().unwrap_or_else(|| growth.on_disk()),
        }
    }

    /// What to show as the total: the real one, or an estimate from how far the export has got.
    pub fn progress_total(&self) -> u64 {
        match (self.total(), &self.growth) {
            (Some(total), _) => total,
            (None, Some(growth)) => {
                let (have, done) = (self.available(), growth.fraction());
                if done > 0.02 { (have as f64 / done) as u64 } else { have }
            }
            (None, None) => self.len,
        }
    }

    /// Why a growing file can no longer be uploaded, if it can't.
    pub fn trouble(&self) -> Option<Failure> {
        match self.growth.as_ref().map(|growth| growth.phase()) {
            Some(Phase::Failed | Phase::Restarted) => Some(Failure::StreamLost),
            Some(Phase::Canceled) => Some(Failure::Canceled),
            _ => None,
        }
    }
}

pub trait AccessTokens: Send + Sync {
    fn token(&self) -> impl Future<Output = Result<String, Failure>> + Send;
}

#[derive(Debug, PartialEq, Eq)]
pub struct Uploaded {
    pub video_id: String,
}

enum Step {
    Done(Uploaded),
    /// YouTube has this many bytes and wants the rest.
    Next(u64),
}

enum Attempt {
    /// Worth trying again: the network dropped or YouTube had a hiccup.
    Retry,
    Fatal(Failure),
}

impl From<Failure> for Attempt {
    fn from(failure: Failure) -> Self {
        Attempt::Fatal(failure)
    }
}

/// `bytes=0-8388607` → 8388608. No header means YouTube has nothing yet.
pub fn received_bytes(range: Option<&str>) -> Option<u64> {
    let Some(range) = range else { return Some(0) };
    let (_, last) = range.trim().strip_prefix("bytes=")?.split_once('-')?;
    last.trim().parse::<u64>().ok()?.checked_add(1)
}

/// `total` is `*` while the size is not known yet (a clip still being made).
fn content_range(start: u64, end: u64, total: Option<u64>) -> String {
    let total = total.map_or_else(|| "*".to_owned(), |total| total.to_string());
    if start >= end {
        format!("bytes */{total}")
    } else {
        format!("bytes {start}-{}/{total}", end - 1)
    }
}

/// An upload session may only live on Google's own hosts, because every
/// request sent to it carries the channel's access token.
fn session_allowed(session: &Url, endpoint: &Url) -> bool {
    if session.origin() == endpoint.origin() {
        return true;
    }
    session.scheme() == "https"
        && session
            .host_str()
            .is_some_and(|host| SESSION_HOSTS.iter().any(|suffix| host.ends_with(suffix)))
}

fn read_part(path: &Path, offset: u64, len: u64) -> Result<Vec<u8>, String> {
    let mut file = std::fs::File::open(path)
        .map_err(|_| "The exported video can’t be read. Export it again.".to_string())?;
    file.seek(SeekFrom::Start(offset))
        .map_err(|error| error.to_string())?;
    let mut data = vec![0u8; len as usize];
    file.read_exact(&mut data)
        .map_err(|_| "The exported video changed while uploading. Export it again.".to_string())?;
    Ok(data)
}

pub struct Uploader {
    pub client: reqwest::Client,
    pub endpoint: String,
    pub chunk: u64,
    /// The first pause before a retry. It doubles each time.
    pub backoff: Duration,
    /// How long to wait before checking again when a clip that is still being made has not got far enough.
    pub wait: Duration,
    pub retries: u32,
}

impl Uploader {
    pub fn new(client: reqwest::Client, endpoint: String) -> Self {
        Self {
            client,
            endpoint,
            chunk: CHUNK,
            backoff: Duration::from_secs(2),
            wait: Duration::from_millis(300),
            retries: 5,
        }
    }

    async fn pause(&self, attempt: u32) {
        tokio::time::sleep(self.backoff * 2u32.saturating_pow(attempt.min(6))).await;
    }

    async fn start(
        &self,
        token: &str,
        file: &VideoFile,
        metadata: &Metadata,
    ) -> Result<String, Attempt> {
        let mut url = Url::parse(&self.endpoint)
            .map_err(|_| Failure::Failed("The upload address is invalid.".into()))?;
        url.query_pairs_mut()
            .append_pair("uploadType", "resumable")
            .append_pair("part", "snippet,status");
        let mut request = self
            .client
            .post(url.clone())
            .bearer_auth(token)
            .header("X-Upload-Content-Type", file.mime)
            .header("Content-Type", "application/json; charset=UTF-8")
            .timeout(Duration::from_secs(30))
            .body(metadata.body().to_string());
        if let Some(total) = file.total() {
            request = request.header("X-Upload-Content-Length", total);
        }
        let response = request.send().await.map_err(|_| Attempt::Retry)?;
        let status = response.status().as_u16();
        if matches!(status, 500 | 502 | 503 | 504) {
            return Err(Attempt::Retry);
        }
        if status != 200 {
            let body = response.bytes().await.unwrap_or_default();
            return Err(classify_error(status, &body).into());
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| Url::parse(value).ok())
            .filter(|session| session_allowed(session, &url))
            .ok_or_else(|| Failure::Failed("YouTube didn’t start the upload. Try again.".into()))?;
        Ok(location.into())
    }

    /// Sends the bytes from `start` to `end` (or only asks how much YouTube
    /// has, when the range is empty).
    async fn put(
        &self,
        session: &str,
        token: &str,
        file: &VideoFile,
        start: u64,
        end: u64,
        total: Option<u64>,
    ) -> Result<Step, Attempt> {
        let body = if start < end {
            let (path, growth) = (file.path.clone(), file.growth.clone());
            tauri::async_runtime::spawn_blocking(move || match growth {
                // A clip still being made is read through one open handle, which keeps working
                // when the exporter renames the file to its final name.
                Some(growth) => growth.read(start, end - start),
                None => read_part(&path, start, end - start),
            })
            .await
            .map_err(|error| Failure::Failed(error.to_string()))?
            .map_err(Failure::Failed)?
        } else {
            Vec::new()
        };
        let response = self
            .client
            .put(session)
            .bearer_auth(token)
            .header("Content-Range", content_range(start, end, total))
            .header("Content-Type", file.mime)
            .timeout(Duration::from_secs(300))
            .body(body)
            .send()
            .await
            .map_err(|_| Attempt::Retry)?;
        let status = response.status().as_u16();
        match status {
            200 | 201 => {
                let body = response.bytes().await.map_err(|_| Attempt::Retry)?;
                let value: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                match value["id"].as_str().filter(|id| !id.is_empty()) {
                    Some(id) => Ok(Step::Done(Uploaded {
                        video_id: id.to_owned(),
                    })),
                    None => Err(Failure::Failed(
                        UNNAMED.into(),
                    )
                    .into()),
                }
            }
            308 => {
                let range = response
                    .headers()
                    .get(reqwest::header::RANGE)
                    .and_then(|value| value.to_str().ok());
                match received_bytes(range) {
                    Some(next) if next <= file.available().max(total.unwrap_or(0)) => Ok(Step::Next(next)),
                    _ => Err(Failure::Failed("YouTube sent an unexpected answer.".into()).into()),
                }
            }
            500 | 502 | 503 | 504 => Err(Attempt::Retry),
            404 | 410 => Err(Failure::Failed(EXPIRED.into()).into()),
            _ => {
                let body = response.bytes().await.unwrap_or_default();
                Err(classify_error(status, &body).into())
            }
        }
    }

    /// Asks YouTube for a new upload address, trying again if it hiccups.
    async fn open_session(
        &self,
        tokens: &impl AccessTokens,
        file: &VideoFile,
        metadata: &Metadata,
        cancel: &AtomicBool,
    ) -> Result<String, Failure> {
        let mut attempt = 0;
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Canceled);
            }
            match self.start(&tokens.token().await?, file, metadata).await {
                Ok(session) => return Ok(session),
                Err(Attempt::Fatal(failure)) => return Err(failure),
                Err(Attempt::Retry) if attempt < self.retries => {
                    self.pause(attempt).await;
                    attempt += 1;
                }
                Err(Attempt::Retry) => return Err(Failure::Failed(LOST.into())),
            }
        }
    }

    /// Uploads the file. `progress` gets (bytes sent, total) after every chunk.
    ///
    /// `saved` is the address of an earlier, unfinished upload of this same file.
    /// When it is given, YouTube is asked how much it already has and only the rest
    /// is sent; if that upload has expired, a new one starts from the beginning.
    /// `remember` is told about every new upload address so it can be kept, and once more when a
    /// clip sent as it is made is finished, before its last piece goes.
    pub async fn upload(
        &self,
        tokens: &impl AccessTokens,
        file: &VideoFile,
        metadata: &Metadata,
        cancel: &AtomicBool,
        saved: Option<String>,
        remember: impl Fn(&str) + Send + Sync,
        progress: impl Fn(u64, u64) + Send + Sync,
    ) -> Result<Uploaded, Failure> {
        let check = || {
            if cancel.load(Ordering::SeqCst) {
                Err(Failure::Canceled)
            } else {
                Ok(())
            }
        };
        // An address from disk is only trusted if it points at Google, like a fresh one.
        let trusted = |address: &str| {
            Url::parse(address)
                .ok()
                .zip(Url::parse(&self.endpoint).ok())
                .is_some_and(|(session, endpoint)| session_allowed(&session, &endpoint))
        };
        let mut resumed = saved.as_deref().is_some_and(trusted);
        let mut session = match saved.filter(|_| resumed) {
            Some(address) => address,
            None => {
                let fresh = self.open_session(tokens, file, metadata, cancel).await?;
                remember(&fresh);
                fresh
            }
        };
        let report = |sent: u64| progress(sent, file.progress_total().max(sent));
        report(0);
        let (mut offset, mut failures) = (0u64, 0u32);
        // After an interruption (or when picking up an old upload) the next
        // request only asks how much arrived.
        let mut asking = resumed;
        let mut finished = file.growth.is_none();
        loop {
            check()?;
            if let Some(trouble) = file.trouble() {
                return Err(trouble);
            }
            let total = file.total();
            if total.is_some() && !finished {
                finished = true;
                remember(&session);
            }
            let available = file.available();
            let end = if asking {
                offset
            } else {
                let wanted = offset + self.chunk;
                match total {
                    Some(total) => wanted.min(total),
                    None if available >= wanted => wanted,
                    // The clip is still being made and has not got this far:
                    // wait for more, then look again.
                    None => {
                        tokio::time::sleep(self.wait).await;
                        continue;
                    }
                }
            };
            let token = tokens.token().await?;
            match self.put(&session, &token, file, offset, end, total).await {
                Ok(Step::Done(video)) => {
                    let sent = file.total().unwrap_or(end);
                    progress(sent, sent);
                    return Ok(video);
                }
                Ok(Step::Next(next)) => {
                    let (moved, was_asking) = (next > offset, asking);
                    offset = next;
                    asking = false;
                    report(offset);
                    if moved {
                        failures = 0;
                    } else if !was_asking {
                        // YouTube kept nothing of what was just sent.
                        failures += 1;
                    }
                    if file.total().is_some_and(|total| offset >= total) {
                        // Everything is there but the final answer was missed.
                        asking = true;
                        failures += 1;
                    }
                    if failures > self.retries {
                        return Err(Failure::Failed(LOST.into()));
                    }
                }
                // The earlier upload is gone (it expired), or YouTube refuses to go on with it. Start this one over.
                Err(Attempt::Fatal(Failure::Failed(reason))) if resumed && (reason == EXPIRED || (asking && reason != UNNAMED)) => {
                    session = self.open_session(tokens, file, metadata, cancel).await?;
                    remember(&session);
                    resumed = false;
                    (offset, failures, asking) = (0, 0, false);
                    report(0);
                }
                Err(Attempt::Fatal(failure)) => return Err(failure),
                Err(Attempt::Retry) => {
                    failures += 1;
                    asking = true;
                    if failures > self.retries {
                        return Err(Failure::Failed(LOST.into()));
                    }
                    self.pause(failures - 1).await;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::testing::{serve, Request, Response, Server};
    use std::sync::{
        atomic::{AtomicU32, AtomicU64},
        Arc, Mutex,
    };

    struct Fixed;
    impl AccessTokens for Fixed {
        async fn token(&self) -> Result<String, Failure> {
            Ok("tok".into())
        }
    }

    fn metadata() -> Metadata {
        Metadata {
            title: "  Lava plains ".into(),
            description: "From the moon tour".into(),
            tags: vec!["moon".into(), "tour".into()],
            privacy: Privacy::Unlisted,
            made_for_kids: false,
            publish_at: None,
        }
    }

    fn video(bytes: usize) -> (tempfile::TempDir, VideoFile) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, (0..bytes).map(|n| n as u8).collect::<Vec<_>>()).unwrap();
        let file = VideoFile::open(&path).unwrap();
        (folder, file)
    }

    fn uploader(server: &Server, chunk: u64) -> Uploader {
        let mut uploader = Uploader::new(
            crate::youtube::api::upload_client(false).unwrap(),
            format!("{}/upload", server.url),
        );
        uploader.chunk = chunk;
        uploader.backoff = Duration::ZERO;
        uploader.wait = Duration::from_millis(5);
        uploader.retries = 3;
        uploader
    }

    /// A resumable-upload server. `flaky` fails the nth chunk request once.
    fn youtube(flaky: Option<usize>) -> Server {
        let received = Arc::new(AtomicU64::new(0));
        let chunks = Arc::new(AtomicU32::new(0));
        let base = Arc::new(Mutex::new(String::new()));
        let shared = base.clone();
        let server = serve(move |request: &Request| {
            if request.method == "POST" {
                let location = format!("{}/session/abc", shared.lock().unwrap());
                return Response::new(200, "").header("Location", &location);
            }
            let range = request.header("content-range");
            let (span, total) = range.trim_start_matches("bytes ").split_once('/').unwrap();
            let total: u64 = total.parse().unwrap();
            if span == "*" {
                let have = received.load(Ordering::SeqCst);
                return if have == 0 {
                    Response::new(308, "")
                } else {
                    Response::new(308, "").header("Range", &format!("bytes=0-{}", have - 1))
                };
            }
            let nth = chunks.fetch_add(1, Ordering::SeqCst) as usize;
            if flaky == Some(nth) {
                return Response::new(503, "busy");
            }
            let (from, to) = span.split_once('-').unwrap();
            let (from, to): (u64, u64) = (from.parse().unwrap(), to.parse().unwrap());
            assert_eq!(from, received.load(Ordering::SeqCst), "chunks must follow on");
            assert_eq!(request.body.len() as u64, to - from + 1);
            received.store(to + 1, Ordering::SeqCst);
            if to + 1 == total {
                Response::new(200, r#"{"id":"vid123"}"#)
            } else {
                Response::new(308, "").header("Range", &format!("bytes=0-{to}"))
            }
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_video_goes_up_in_chunks_with_its_details_and_reports_progress() {
        let server = youtube(None);
        let (_folder, file) = video(10);
        let seen = Mutex::new(Vec::new());
        let uploaded = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |sent, total| {
                seen.lock().unwrap().push((sent, total));
            })
            .await
            .unwrap();
        assert_eq!(uploaded.video_id, "vid123");
        assert_eq!(*seen.lock().unwrap(), [(0, 10), (4, 10), (8, 10), (10, 10)]);
        let requests = server.logged();
        assert_eq!(requests.len(), 4);
        let start = &requests[0];
        assert!(start.target.contains("uploadType=resumable"));
        assert!(start.target.contains("part=snippet%2Cstatus"));
        assert_eq!(start.header("authorization"), "Bearer tok");
        assert_eq!(start.header("x-upload-content-length"), "10");
        assert_eq!(start.header("x-upload-content-type"), "video/mp4");
        let body: Value = serde_json::from_slice(&start.body).unwrap();
        assert_eq!(body["snippet"]["title"], "Lava plains");
        assert_eq!(body["status"]["privacyStatus"], "unlisted");
        assert_eq!(body["status"]["selfDeclaredMadeForKids"], false);
        assert_eq!(body["snippet"]["tags"][1], "tour");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_hiccup_mid_upload_resumes_from_what_youtube_already_has() {
        let server = youtube(Some(1));
        let (_folder, file) = video(10);
        let uploaded = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |_, _| {})
            .await
            .unwrap();
        assert_eq!(uploaded.video_id, "vid123");
        let ranges: Vec<_> = server
            .logged()
            .iter()
            .skip(1)
            .map(|request| request.header("content-range").to_owned())
            .collect();
        assert_eq!(
            ranges,
            ["bytes 0-3/10", "bytes 4-7/10", "bytes */10", "bytes 4-7/10", "bytes 8-9/10"]
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn repeated_server_errors_end_in_a_clear_message_not_a_hang() {
        let server = serve(|_| Response::new(503, "busy"));
        let (_folder, file) = video(8);
        let started = std::time::Instant::now();
        let error = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(error, Failure::Failed(LOST.into()));
        assert_eq!(server.logged().len(), 4);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn quota_and_sign_in_problems_stop_the_upload_with_the_right_message() {
        let quota = serve(|_| {
            Response::new(
                403,
                r#"{"error":{"message":"quota","errors":[{"reason":"quotaExceeded"}]}}"#,
            )
        });
        let (_folder, file) = video(8);
        let error = uploader(&quota, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(error, Failure::Quota);
        assert_eq!(quota.logged().len(), 1);

        let signed_out = serve(|_| Response::new(401, ""));
        let error = uploader(&signed_out, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(error, Failure::Reconnect);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn canceling_stops_between_chunks() {
        let server = youtube(None);
        let (_folder, file) = video(10);
        let cancel = AtomicBool::new(false);
        let error = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &cancel, None, |_| {}, |sent, _| {
                if sent >= 4 {
                    cancel.store(true, Ordering::SeqCst);
                }
            })
            .await
            .unwrap_err();
        assert_eq!(error, Failure::Canceled);
        assert_eq!(server.logged().len(), 2);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn an_upload_session_on_a_foreign_host_never_receives_the_token() {
        let server = serve(|request| {
            if request.method == "POST" {
                Response::new(200, "").header("Location", "https://evil.example/steal")
            } else {
                Response::new(500, "")
            }
        });
        let (_folder, file) = video(8);
        let error = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |_| {}, |_, _| {})
            .await
            .unwrap_err();
        assert!(matches!(error, Failure::Failed(text) if text.contains("didn’t start")));
        assert_eq!(server.logged().len(), 1);
    }

    /// Answers a resumable PUT the way YouTube does, given how many bytes it already has.
    fn resumable_put(received: &AtomicU64, request: &Request) -> Response {
        let range = request.header("content-range");
        let (span, total) = range.trim_start_matches("bytes ").split_once('/').unwrap();
        let total: u64 = total.parse().unwrap();
        let have = received.load(Ordering::SeqCst);
        if span == "*" {
            return if have == 0 { Response::new(308, "") } else { Response::new(308, "").header("Range", &format!("bytes=0-{}", have - 1)) };
        }
        let (from, to) = span.split_once('-').unwrap();
        let (from, to): (u64, u64) = (from.parse().unwrap(), to.parse().unwrap());
        assert_eq!(from, have, "chunks must follow on from what YouTube has");
        received.store(to + 1, Ordering::SeqCst);
        if to + 1 == total {
            Response::new(200, r#"{"id":"vid123"}"#)
        } else {
            Response::new(308, "").header("Range", &format!("bytes=0-{to}"))
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn an_interrupted_upload_continues_from_what_youtube_already_has() {
        let received = Arc::new(AtomicU64::new(4));
        let server = serve(move |request: &Request| {
            assert_ne!(request.method, "POST", "no new upload is started when one can be continued");
            resumable_put(&received, request)
        });
        let (_folder, file) = video(10);
        let remembered = Mutex::new(Vec::new());
        let saved = format!("{}/session/earlier", server.url);
        let seen = Mutex::new(Vec::new());
        let uploaded = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), Some(saved), |address| remembered.lock().unwrap().push(address.to_owned()), |sent, _| {
                seen.lock().unwrap().push(sent);
            })
            .await
            .unwrap();
        assert_eq!(uploaded.video_id, "vid123");
        let ranges: Vec<_> = server.logged().iter().map(|request| request.header("content-range").to_owned()).collect();
        assert_eq!(ranges, ["bytes */10", "bytes 4-7/10", "bytes 8-9/10"], "it asked first, then sent only the missing part");
        assert!(remembered.lock().unwrap().is_empty(), "the address it already had is not announced again");
        assert!(seen.lock().unwrap().contains(&4), "progress jumps to what was already there");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_saved_upload_that_youtube_refuses_is_started_again_but_a_finished_one_is_not() {
        for (status, answer, posts) in [(400, "{}", 1), (200, "{}", 0)] {
            let received = Arc::new(AtomicU64::new(0));
            let base = Arc::new(Mutex::new(String::new()));
            let shared = base.clone();
            let server = serve(move |request: &Request| {
                if request.method == "POST" {
                    return Response::new(200, "").header("Location", &format!("{}/session/new", shared.lock().unwrap()));
                }
                if request.target.contains("/session/earlier") {
                    return Response::new(status, answer);
                }
                resumable_put(&received, request)
            });
            *base.lock().unwrap() = server.url.clone();
            let (_folder, file) = video(10);
            let saved = format!("{}/session/earlier", server.url);
            let result = uploader(&server, 4).upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), Some(saved), |_| {}, |_, _| {}).await;
            assert_eq!(result.is_ok(), posts == 1, "{status}");
            assert_eq!(server.logged().iter().filter(|request| request.method == "POST").count(), posts, "{status}: a video YouTube already has is never sent again");
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_saved_upload_that_expired_is_started_again_from_the_beginning() {
        let received = Arc::new(AtomicU64::new(0));
        let base = Arc::new(Mutex::new(String::new()));
        let shared = base.clone();
        let server = serve(move |request: &Request| {
            if request.method == "POST" {
                return Response::new(200, "").header("Location", &format!("{}/session/new", shared.lock().unwrap()));
            }
            if request.target.contains("/session/earlier") {
                return Response::new(404, "");
            }
            resumable_put(&received, request)
        });
        *base.lock().unwrap() = server.url.clone();
        let (_folder, file) = video(10);
        let remembered = Mutex::new(Vec::new());
        let saved = format!("{}/session/earlier", server.url);
        let uploaded = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), Some(saved), |address| remembered.lock().unwrap().push(address.to_owned()), |_, _| {})
            .await
            .unwrap();
        assert_eq!(uploaded.video_id, "vid123");
        let targets: Vec<_> = server.logged().iter().map(|request| format!("{} {}", request.method, request.target.split('?').next().unwrap())).collect();
        assert_eq!(targets[0], "PUT /session/earlier", "it tried the old upload first");
        assert_eq!(targets[1], "POST /upload", "then began a new one");
        assert!(targets[2..].iter().all(|target| target == "PUT /session/new"));
        assert_eq!(*remembered.lock().unwrap(), [format!("{}/session/new", server.url)], "the new address is passed on to be kept");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_saved_address_that_does_not_point_at_google_is_never_contacted_or_trusted() {
        let server = youtube(None);
        let (_folder, file) = video(10);
        let uploaded = uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), Some("https://evil.example/steal".into()), |_| {}, |_, _| {})
            .await
            .unwrap();
        assert_eq!(uploaded.video_id, "vid123");
        assert_eq!(server.logged()[0].method, "POST", "a fresh upload was started instead");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_new_upload_announces_its_address_so_it_can_be_resumed_later() {
        let server = youtube(None);
        let (_folder, file) = video(10);
        let remembered = Mutex::new(Vec::new());
        uploader(&server, 4)
            .upload(&Fixed, &file, &metadata(), &AtomicBool::new(false), None, |address| remembered.lock().unwrap().push(address.to_owned()), |_, _| {})
            .await
            .unwrap();
        assert_eq!(*remembered.lock().unwrap(), [format!("{}/session/abc", server.url)]);
    }

    /// Answers a resumable PUT whose total size may still be unknown (`*`).
    fn streaming_put(received: &AtomicU64, request: &Request) -> Response {
        let range = request.header("content-range");
        let (span, total) = range.trim_start_matches("bytes ").split_once('/').unwrap();
        let total: Option<u64> = total.parse().ok();
        let have = received.load(Ordering::SeqCst);
        if span == "*" {
            return if total.is_some_and(|total| total == have) {
                Response::new(200, r#"{"id":"vid123"}"#)
            } else if have == 0 {
                Response::new(308, "")
            } else {
                Response::new(308, "").header("Range", &format!("bytes=0-{}", have - 1))
            };
        }
        let (from, to) = span.split_once('-').unwrap();
        let (from, to): (u64, u64) = (from.parse().unwrap(), to.parse().unwrap());
        assert_eq!(from, have, "chunks must follow on from what YouTube has");
        received.store(to + 1, Ordering::SeqCst);
        if total.is_some_and(|total| to + 1 == total) {
            Response::new(200, r#"{"id":"vid123"}"#)
        } else {
            Response::new(308, "").header("Range", &format!("bytes=0-{to}"))
        }
    }

    fn streaming_server() -> Server {
        let received = Arc::new(AtomicU64::new(0));
        let base = Arc::new(Mutex::new(String::new()));
        let shared = base.clone();
        let server = serve(move |request: &Request| {
            if request.method == "POST" {
                return Response::new(200, "").header("Location", &format!("{}/session/abc", shared.lock().unwrap()));
            }
            streaming_put(&received, request)
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    /// Waits until the fake YouTube has been sent a request with this content range.
    async fn until_sent(server: &Server, range: &str) {
        for _ in 0..1000 {
            if server.logged().iter().any(|request| request.header("content-range") == range) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("YouTube was never sent {range}");
    }

    fn append(path: &Path, bytes: &[u8]) {
        use std::io::Write;
        std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap().write_all(bytes).unwrap();
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_clip_is_uploaded_while_it_is_still_being_made_and_finished_with_its_real_size() {
        let server = streaming_server();
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("making.mp4");
        let growth = Growth::new(&path);
        let file = VideoFile::growing(growth.clone()).unwrap();
        let encoder = async {
            append(&path, &[1, 2, 3, 4]);
            until_sent(&server, "bytes 0-3/*").await;
            append(&path, &[5, 6, 7, 8]);
            until_sent(&server, "bytes 4-7/*").await;
            append(&path, &[9, 10]);
            growth.finish(10);
        };
        let (up, cancel, details) = (uploader(&server, 4), AtomicBool::new(false), metadata());
        let upload = up.upload(&Fixed, &file, &details, &cancel, None, |_| {}, |_, _| {});
        let (uploaded, ()) = tokio::join!(upload, encoder);
        assert_eq!(uploaded.unwrap().video_id, "vid123");
        let requests = server.logged();
        assert_eq!(requests[0].method, "POST");
        assert_eq!(requests[0].header("x-upload-content-length"), "", "the size is not known when the upload starts");
        assert_eq!(requests[0].header("x-upload-content-type"), "video/mp4");
        let ranges: Vec<_> = requests.iter().skip(1).map(|request| request.header("content-range").to_owned()).collect();
        assert_eq!(ranges, ["bytes 0-3/*", "bytes 4-7/*", "bytes 8-9/10"], "full chunks while it grows, then the end with the real size");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_lost_final_answer_does_not_post_a_clip_twice() {
        // YouTube takes the whole clip, but from then on nothing it says gets through.
        let (silent, posted) = (Arc::new(AtomicBool::new(true)), Arc::new(AtomicU32::new(0)));
        let base = Arc::new(Mutex::new(String::new()));
        let server = {
            let (silent, posted, base) = (silent.clone(), posted.clone(), base.clone());
            serve(move |request: &Request| {
                if request.method == "POST" {
                    posted.fetch_add(1, Ordering::SeqCst);
                    let location = format!("{}/session/abc", base.lock().unwrap());
                    return Response::new(200, "").header("Location", &location);
                }
                match request.header("content-range") {
                    "bytes 0-3/*" => Response::new(308, "").header("Range", "bytes=0-3"),
                    _ if silent.load(Ordering::SeqCst) => Response::new(503, ""),
                    _ => Response::new(200, r#"{"id":"vid123"}"#),
                }
            })
        };
        *base.lock().unwrap() = server.url.clone();
        let folder = tempfile::tempdir().unwrap();
        let (making, done) = (folder.path().join("making.mp4"), folder.path().join("Clip.mp4"));
        let growth = Growth::new(&making);
        let file = VideoFile::growing(growth.clone()).unwrap();
        let noted = Mutex::new(Vec::new());
        let encoder = async {
            append(&making, &[1, 2, 3, 4]);
            until_sent(&server, "bytes 0-3/*").await;
            append(&making, &[5, 6]);
            std::fs::rename(&making, &done).unwrap();
            growth.finish_as(6, &done);
        };
        let (up, cancel, details) = (uploader(&server, 4), AtomicBool::new(false), metadata());
        let upload = up.upload(&Fixed, &file, &details, &cancel, None, |address| noted.lock().unwrap().push((address.to_owned(), growth.saved())), |_, _| {});
        let (lost, ()) = tokio::join!(upload, encoder);
        assert_eq!(lost, Err(Failure::Failed(LOST.into())));
        let (address, saved) = noted.lock().unwrap().last().unwrap().clone();
        assert_eq!(saved.as_deref(), Some(done.as_path()), "the address is kept once the finished file has its name");
        // Trying again sends the finished file, and only asks.
        silent.store(false, Ordering::SeqCst);
        let finished = VideoFile::open(&done).unwrap();
        let again = up.upload(&Fixed, &finished, &details, &cancel, Some(address), |_| {}, |_, _| {}).await;
        assert_eq!(again.unwrap().video_id, "vid123");
        assert_eq!(posted.load(Ordering::SeqCst), 1, "no second video was started");
        assert_eq!(server.logged().last().unwrap().header("content-range"), "bytes */6");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_clip_that_ends_exactly_on_a_chunk_boundary_is_closed_with_an_empty_final_request() {
        let server = streaming_server();
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("making.mp4");
        let growth = Growth::new(&path);
        let file = VideoFile::growing(growth.clone()).unwrap();
        let encoder = async {
            append(&path, &[0; 4]);
            until_sent(&server, "bytes 0-3/*").await;
            append(&path, &[0; 4]);
            until_sent(&server, "bytes 4-7/*").await;
            growth.finish(8);
        };
        let (up, cancel, details) = (uploader(&server, 4), AtomicBool::new(false), metadata());
        let upload = up.upload(&Fixed, &file, &details, &cancel, None, |_| {}, |_, _| {});
        let (uploaded, ()) = tokio::join!(upload, encoder);
        assert_eq!(uploaded.unwrap().video_id, "vid123");
        let ranges: Vec<_> = server.logged().iter().skip(1).map(|request| request.header("content-range").to_owned()).collect();
        assert_eq!(ranges, ["bytes 0-3/*", "bytes 4-7/*", "bytes */8"]);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_upload_never_gets_ahead_of_the_file_and_reports_a_rising_estimate() {
        let server = streaming_server();
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("making.mp4");
        let growth = Growth::new(&path);
        let file = VideoFile::growing(growth.clone()).unwrap();
        let seen = Mutex::new(Vec::new());
        let encoder = async {
            append(&path, &[0; 6]);
            growth.set_fraction(0.5);
            // Only 6 bytes exist, which is less than a chunk of 8: nothing may be sent yet.
            tokio::time::sleep(Duration::from_millis(120)).await;
            assert!(server.logged().iter().all(|request| request.method == "POST"), "no partial chunk is sent");
            append(&path, &[0; 6]);
            until_sent(&server, "bytes 0-7/*").await;
            growth.set_fraction(1.0);
            append(&path, &[0; 4]);
            growth.finish(16);
        };
        let (up, cancel, details) = (uploader(&server, 8), AtomicBool::new(false), metadata());
        let upload = up.upload(&Fixed, &file, &details, &cancel, None, |_| {}, |sent, total| seen.lock().unwrap().push((sent, total)));
        let (uploaded, ()) = tokio::join!(upload, encoder);
        assert_eq!(uploaded.unwrap().video_id, "vid123");
        let seen = seen.lock().unwrap();
        assert!(seen.iter().all(|(sent, total)| total >= sent), "the shown total is never below what was sent");
        assert_eq!(*seen.last().unwrap(), (16, 16), "it ends on the real size");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_clip_whose_export_fails_or_starts_over_cannot_be_uploaded_as_it_grows() {
        for ending in ["fail", "restart"] {
            let server = streaming_server();
            let folder = tempfile::tempdir().unwrap();
            let path = folder.path().join("making.mp4");
            let growth = Growth::new(&path);
            let file = VideoFile::growing(growth.clone()).unwrap();
            let encoder = async {
                append(&path, &[0; 4]);
                until_sent(&server, "bytes 0-3/*").await;
                if ending == "fail" { growth.fail() } else { growth.restart() }
            };
            let (up, cancel, details) = (uploader(&server, 4), AtomicBool::new(false), metadata());
            let upload = up.upload(&Fixed, &file, &details, &cancel, None, |_| {}, |_, _| {});
            let (result, ()) = tokio::join!(upload, encoder);
            assert_eq!(result, Err(Failure::StreamLost), "{ending}");
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn canceling_a_clip_that_is_being_made_stops_its_upload() {
        let server = streaming_server();
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("making.mp4");
        let growth = Growth::new(&path);
        let file = VideoFile::growing(growth.clone()).unwrap();
        let encoder = async {
            append(&path, &[0; 4]);
            until_sent(&server, "bytes 0-3/*").await;
            growth.cancel();
        };
        let (up, cancel, details) = (uploader(&server, 4), AtomicBool::new(false), metadata());
        let upload = up.upload(&Fixed, &file, &details, &cancel, None, |_| {}, |_, _| {});
        let (result, ()) = tokio::join!(upload, encoder);
        assert_eq!(result, Err(Failure::Canceled));
    }

    #[test]
    fn a_growing_file_reports_what_is_known_about_its_size() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("making.mp4");
        let growth = Growth::new(&path);
        let file = VideoFile::growing(growth.clone()).unwrap();
        assert_eq!((file.total(), file.available()), (None, 0));
        append(&path, &[0; 100]);
        growth.set_fraction(0.5);
        assert_eq!((file.total(), file.available(), file.progress_total()), (None, 100, 200), "100 bytes at half way suggests about 200");
        growth.set_fraction(0.01);
        assert_eq!(file.progress_total(), 100, "too early for a useful estimate");
        growth.finish(210);
        assert_eq!((file.total(), file.available(), file.progress_total()), (Some(210), 210, 210));
        assert!(VideoFile::growing(Growth::new("relative.mp4")).is_err());
    }

    #[test]
    fn sessions_may_live_on_the_upload_host_or_googles_own_hosts_only() {
        let endpoint = Url::parse("https://www.googleapis.com/upload/youtube/v3/videos").unwrap();
        let ok = |address: &str| session_allowed(&Url::parse(address).unwrap(), &endpoint);
        assert!(ok("https://www.googleapis.com/upload/youtube/v3/videos?upload_id=1"));
        assert!(ok("https://upload.video.google.com/x"));
        assert!(!ok("http://www.googleapis.com/x"));
        assert!(!ok("https://googleapis.com.evil.test/x"));
        assert!(!ok("https://evil.test/x"));
    }

    #[test]
    fn the_received_range_is_read_from_youtubes_answer() {
        assert_eq!(received_bytes(None), Some(0));
        assert_eq!(received_bytes(Some("bytes=0-8388607")), Some(8_388_608));
        assert_eq!(received_bytes(Some("bytes=0-0")), Some(1));
        assert_eq!(received_bytes(Some("garbage")), None);
        assert_eq!(received_bytes(Some("bytes=0-x")), None);
    }

    #[test]
    fn content_ranges_follow_the_resumable_protocol() {
        assert_eq!(content_range(0, 4, Some(10)), "bytes 0-3/10");
        assert_eq!(content_range(8, 10, Some(10)), "bytes 8-9/10");
        assert_eq!(content_range(4, 4, Some(10)), "bytes */10");
        // A clip still being made has no known size yet.
        assert_eq!(content_range(0, 4, None), "bytes 0-3/*");
        assert_eq!(content_range(8, 8, None), "bytes */*");
        assert_eq!(CHUNK % (256 * 1024), 0);
    }

    #[test]
    fn video_details_are_checked_against_youtubes_limits() {
        let bad = |change: fn(&mut Metadata)| {
            let mut details = metadata();
            change(&mut details);
            details.validate().unwrap_err()
        };
        assert!(metadata().validate().is_ok());
        assert!(bad(|m| m.title = "   ".into()).contains("title"));
        assert!(bad(|m| m.title = "x".repeat(101)).contains("100"));
        assert!(bad(|m| m.title = "two\nlines".into()).contains("line breaks"));
        assert!(bad(|m| m.title = "a <b>".into()).contains('<'));
        assert!(bad(|m| m.description = "x".repeat(5001)).contains("5,000"));
        assert!(bad(|m| m.tags = vec!["fine".into(), " ".into()]).contains("empty"));
        assert!(bad(|m| m.tags = vec!["t".repeat(300), "u".repeat(300)]).contains("500"));
        let mut emoji = metadata();
        emoji.title = "🌙".repeat(100);
        assert!(emoji.validate().is_ok(), "limits count characters, not bytes");
    }

    #[test]
    fn utc_times_are_read_exactly_and_nothing_else_is_accepted() {
        assert_eq!(parse_utc("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_utc("1970-01-02T00:00:01Z"), Some(86_401));
        assert_eq!(parse_utc("2000-03-01T00:00:00Z"), Some(951_868_800));
        assert_eq!(parse_utc("2026-12-01T17:00:00.000Z"), Some(1_796_144_400));
        assert_eq!(parse_utc("2026-12-01T17:00:00Z"), parse_utc("2026-12-01T17:00:00.999Z"));
        assert_eq!(parse_utc("2024-02-29T12:00:00Z").is_some(), true, "leap day");
        for bad in [
            "2026-12-01T17:00:00", "2026-12-01 17:00:00Z", "2026-12-01T17:00Z", "2026-13-01T17:00:00Z", "2026-02-30T17:00:00Z",
            "2025-02-29T12:00:00Z", "2026-12-01T24:00:00Z", "2026-12-01T17:60:00Z", "2026-12-01T17:00:00+01:00", "2026-12-01T17:00:00.Z",
            "26-12-01T17:00:00Z", "", "tomorrow",
        ] {
            assert_eq!(parse_utc(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_scheduled_video_goes_up_private_with_its_publish_time_and_must_be_in_the_future() {
        let mut details = metadata();
        details.privacy = Privacy::Public;
        details.publish_at = Some("2026-12-01T17:00:00.000Z".into());
        let body = details.body();
        assert_eq!(body["status"]["privacyStatus"], "private", "YouTube needs private until the time comes");
        assert_eq!(body["status"]["publishAt"], "2026-12-01T17:00:00.000Z");
        let before = parse_utc("2026-12-01T16:00:00Z").unwrap();
        let after = parse_utc("2026-12-01T17:00:01Z").unwrap();
        assert!(details.validate_at(before).is_ok());
        assert!(details.validate_at(after).unwrap_err().contains("already passed"));
        details.publish_at = Some("next week".into());
        assert!(details.validate_at(before).unwrap_err().contains("isn’t valid"));
        let plain = metadata().body();
        assert!(plain["status"].get("publishAt").is_none(), "unscheduled videos carry no publish time");
        assert_eq!(plain["status"]["privacyStatus"], "unlisted");
    }

    #[test]
    fn only_video_files_that_exist_can_be_picked() {
        let folder = tempfile::tempdir().unwrap();
        let write = |name: &str, bytes: &[u8]| {
            let path = folder.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        };
        assert_eq!(VideoFile::open(&write("a.MP4", b"x")).unwrap().mime, "video/mp4");
        assert_eq!(VideoFile::open(&write("a.mov", b"x")).unwrap().mime, "video/quicktime");
        assert!(VideoFile::open(&write("a.txt", b"x")).is_err());
        assert!(VideoFile::open(&write("empty.mp4", b"")).is_err());
        assert!(VideoFile::open(&folder.path().join("missing.mp4")).is_err());
        assert!(VideoFile::open(Path::new("relative.mp4")).is_err());
    }
}
