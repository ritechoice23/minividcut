use reqwest::{header, redirect::Policy, Client, Response, StatusCode};
use serde::Serialize;
use std::{
    fs::File,
    io::Write,
    net::{IpAddr, SocketAddr, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use url::{Host, Url};

type Result<T> = std::result::Result<T, String>;
const CANCELED: &str = "Import canceled.";

pub(crate) fn storage_root(app: &AppHandle) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|root| root.join("linked-videos"))
        .map_err(|_| "Could not find the video storage folder.".into())
}

#[derive(Default)]
pub struct LinkImports(Mutex<Option<Arc<AtomicBool>>>);

struct ImportJob<'a>(&'a LinkImports);

impl Drop for ImportJob<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0 .0.lock() {
            *active = None;
        }
    }
}

#[derive(Clone, Serialize)]
pub struct LinkProgress {
    received: u64,
    total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    preview: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration: Option<f64>,
}

fn checked_url(raw: &str) -> Result<Url> {
    let mut url = Url::parse(raw.trim()).map_err(|_| "Paste a valid video link.")?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !matches!(url.host(), Some(Host::Domain(host)) if host.contains('.') && !host.ends_with('.'))
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Paste a public HTTPS link to a video.".into());
    }
    url.set_fragment(None);
    Ok(url)
}

fn download_url(raw: &str) -> Result<Url> {
    let mut url = checked_url(raw)?;
    match url.host_str() {
        Some("drive.google.com") if url.path().starts_with("/file/d/") => {
            let id = url.path().split('/').nth(3).unwrap_or_default();
            if id.is_empty()
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            {
                return Err("Paste the share link for a single video.".into());
            }
            let resource_key = url
                .query_pairs()
                .find(|(key, _)| key == "resourcekey")
                .map(|(_, value)| value.into_owned());
            let mut download = Url::parse("https://drive.google.com/uc").unwrap();
            let mut query = download.query_pairs_mut();
            query
                .append_pair("export", "download")
                .append_pair("id", id);
            if let Some(key) = resource_key {
                query.append_pair("resourcekey", &key);
            }
            drop(query);
            url = download;
        }
        Some("1drv.ms" | "onedrive.live.com") => {
            // Personal OneDrive shares download from the public shares API without sign-in.
            use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
            let token = URL_SAFE_NO_PAD.encode(url.as_str());
            url = Url::parse(&format!(
                "https://api.onedrive.com/v1.0/shares/u!{token}/root/content"
            ))
            .map_err(|_| "Paste the share link for a single video.")?;
        }
        Some("www.dropbox.com" | "dropbox.com")
            if url.path().starts_with("/s/") || url.path().starts_with("/scl/fi/") =>
        {
            let query: Vec<_> = url
                .query_pairs()
                .into_owned()
                .filter(|(key, _)| key != "dl" && key != "raw")
                .collect();
            url.query_pairs_mut()
                .clear()
                .extend_pairs(query)
                .append_pair("dl", "1");
        }
        _ => {}
    }
    Ok(url)
}

fn public_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || a == 0
                || (a == 100 && (64..=127).contains(&b))
                || (a == 192 && b == 0 && c == 0)
                || (a == 198 && (b == 18 || b == 19))
                || a >= 224)
        }
        IpAddr::V6(ip) => {
            let [first, second, ..] = ip.segments();
            (0x2000..=0x3fff).contains(&first)
                && first != 0x2002
                && first != 0x3fff
                && !(first == 0x2001 && (second < 0x0200 || second == 0x0db8))
        }
    }
}

fn check_canceled(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(CANCELED.into())
    } else {
        Ok(())
    }
}

async fn response(url: Url, cancel: &AtomicBool) -> Result<Response> {
    request_media(url, cancel, None).await
}

async fn request_media(
    mut url: Url,
    cancel: &AtomicBool,
    range: Option<(u64, &header::HeaderValue)>,
) -> Result<Response> {
    for _ in 0..8 {
        check_canceled(cancel)?;
        let host = url.host_str().unwrap().to_owned();
        let dns_host = host.clone();
        let addresses: Vec<SocketAddr> = crate::video::background(move || {
            (dns_host.as_str(), 443)
                .to_socket_addrs()
                .map(|resolved| {
                    resolved
                        .filter(|address| public_address(address.ip()))
                        .collect()
                })
                .map_err(|_| "Could not reach this link. Check the address and try again.".into())
        })
        .await?;
        if addresses.is_empty() {
            return Err("Paste a link to a publicly accessible video.".into());
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .resolve_to_addrs(&host, &addresses)
            .connect_timeout(Duration::from_secs(8))
            .read_timeout(Duration::from_secs(8))
            .build()
            .map_err(|_| "Could not prepare the video download.")?;
        let mut request = client.get(url.clone());
        if let Some((offset, validator)) = range {
            request = request
                .header(header::RANGE, format!("bytes={offset}-"))
                .header(header::IF_RANGE, validator.clone());
        }
        let result = request.send().await;
        check_canceled(cancel)?;
        let response = result
            .map_err(|_| "Could not download the video. Check your connection and try again.")?;
        if response.status().is_redirection() {
            let target = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .and_then(|target| url.join(target).ok())
                .ok_or("Could not open the redirected video link.")?;
            url = checked_url(target.as_str())?;
            continue;
        }
        return match response.status() {
            StatusCode::OK if range.is_none() => Ok(response),
            StatusCode::PARTIAL_CONTENT if range.is_some() => Ok(response),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(
                "This link needs permission. Ask the owner for a link anyone can download.".into(),
            ),
            StatusCode::NOT_FOUND | StatusCode::GONE => {
                Err("This link expired or the video is unavailable. Ask for a new link.".into())
            }
            _ => Err(
                "The video could not be downloaded. Try again or paste a different link.".into(),
            ),
        };
    }
    Err("This link redirects too many times. Paste a direct link to the video.".into())
}

async fn tail_index(
    url: Url,
    total: Option<u64>,
    validator: Option<(header::HeaderName, header::HeaderValue)>,
    data_start: u64,
    data_end: u64,
    cancel: &AtomicBool,
) -> Option<Vec<u8>> {
    const MAX_INDEX: u64 = 8 * 1024 * 1024;
    let total = total?;
    let size = total.checked_sub(data_end)?;
    if size == 0 || size > MAX_INDEX {
        return None;
    }
    let (name, validator) = validator?;
    let mut tail = request_media(url, cancel, Some((data_end, &validator)))
        .await
        .ok()?;
    let expected = format!("bytes {data_end}-{}/{total}", total - 1);
    if tail.headers().get(name) != Some(&validator)
        || tail.headers().get(header::CONTENT_RANGE)?.to_str().ok()? != expected
    {
        return None;
    }
    let mut bytes = Vec::with_capacity(size as usize);
    while let Some(chunk) = tail.chunk().await.ok()? {
        check_canceled(cancel).ok()?;
        if chunk.len() > size as usize - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() as u64 != size {
        return None;
    }
    crate::progressive_video::relocate_mp4_index(&bytes, data_start, data_end)
}

fn drive_size_confirmation(page: &str, original: &Url) -> Option<Url> {
    if !page.contains("<title>Google Drive - Virus scan warning</title>")
        || !page.contains("too large for Google to scan for viruses")
        || !page.contains(
            r#"id="download-form" action="https://drive.usercontent.google.com/download""#,
        )
    {
        return None;
    }
    let field = |key: &str| {
        let marker = format!(r#"name="{key}" value=""#);
        let (_, value) = page.split_once(&marker)?;
        let (value, _) = value.split_once('"')?;
        (!value.is_empty()
            && value.len() <= 200
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')))
        .then_some(value)
    };
    let id = original.query_pairs().find(|(key, _)| key == "id")?.1;
    if field("id")? != id || field("confirm")? != "t" {
        return None;
    }
    let mut download = Url::parse("https://drive.usercontent.google.com/download").ok()?;
    {
        let mut query = download.query_pairs_mut();
        query
            .append_pair("id", &id)
            .append_pair("export", "download")
            .append_pair("confirm", "t")
            .append_pair("uuid", field("uuid")?);
        if let Some((_, key)) = original.query_pairs().find(|(key, _)| key == "resourcekey") {
            query.append_pair("resourcekey", &key);
        }
    }
    Some(download)
}

async fn open_download(url: Url, cancel: &AtomicBool) -> Result<Response> {
    let initial = response(url.clone(), cancel).await?;
    let is_drive_size_page = url.host_str() == Some("drive.google.com")
        && url.path() == "/uc"
        && initial.url().host_str() == Some("drive.usercontent.google.com")
        && initial
            .headers()
            .get(header::CONTENT_TYPE)
            .is_some_and(|mime| mime.as_bytes().starts_with(b"text/html"));
    if !is_drive_size_page {
        return Ok(initial);
    }
    const MAX_PAGE: usize = 64 * 1024;
    let mut body = initial;
    let mut data = Vec::new();
    while let Some(chunk) = body
        .chunk()
        .await
        .map_err(|_| "Could not read the download page.")?
    {
        check_canceled(cancel)?;
        if chunk.len() > MAX_PAGE - data.len() {
            return Err("Could not read the download page.".into());
        }
        data.extend_from_slice(&chunk);
    }
    let page = std::str::from_utf8(&data).map_err(|_| "Could not read the download page.")?;
    let confirmation = drive_size_confirmation(page, &url).ok_or(
        "This link needs permission or opens a web page. Paste a downloadable link to one video.",
    )?;
    response(confirmation, cancel).await
}

fn video_extension(response: &Response) -> Result<&'static str> {
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .unwrap_or("");
    match content_type {
        "video/quicktime" => Ok("mov"),
        "video/webm" => Ok("webm"),
        "video/x-msvideo" => Ok("avi"),
        "video/x-matroska" => Ok("mkv"),
        "video/mpeg" => Ok("mpeg"),
        "video/mp4" | "video/x-m4v" => Ok("mp4"),
        "text/html" | "application/xhtml+xml" => Err(
            "This link opens a web page. Paste a link anyone can use to download a single video."
                .into(),
        ),
        _ => {
            let path = response.url().path().to_ascii_lowercase();
            Ok(["mp4", "mov", "webm", "mkv", "avi", "m4v", "mpeg"]
                .into_iter()
                .find(|extension| path.rsplit('.').next() == Some(extension))
                .unwrap_or("mp4"))
        }
    }
}

#[tauri::command]
pub async fn download_link_video(
    app: AppHandle,
    url: String,
    progress: Channel<LinkProgress>,
) -> Result<PathBuf> {
    let checked = checked_url(&url)?;
    let youtube = is_youtube(&checked);
    let url = if youtube {
        youtube_video_url(&checked)?
    } else {
        download_url(&url)?
    };
    let imports = app.state::<LinkImports>();
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = imports
            .0
            .lock()
            .map_err(|_| "Could not start the video import.")?;
        if active.is_some() {
            return Err("Another video link is already opening.".into());
        }
        *active = Some(cancel.clone());
    }
    let _job = ImportJob(&imports);
    let root = storage_root(&app)?;
    if youtube {
        return stage_youtube(url, root, cancel, move |state| {
            let _ = progress.send(state);
        })
        .await;
    }
    let url = resolve_archive(url, &cancel).await?;
    stage_video(url, &root, &cancel, |state| {
        let _ = progress.send(state);
    })
    .await
}

/// An Internet Archive item page lists several files, so its video file is looked up first.
async fn resolve_archive(url: Url, cancel: &AtomicBool) -> Result<Url> {
    let identifier = match (
        url.host_str(),
        url.path_segments().map(|parts| parts.collect::<Vec<_>>()),
    ) {
        (Some("archive.org" | "www.archive.org"), Some(parts))
            if parts.len() >= 2 && parts[0] == "details" =>
        {
            parts[1].to_owned()
        }
        _ => return Ok(url),
    };
    if identifier.is_empty()
        || !identifier
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
    {
        return Err("Paste the link to a single video.".into());
    }
    let metadata = Url::parse(&format!("https://archive.org/metadata/{identifier}"))
        .map_err(|_| "Paste the link to a single video.")?;
    let mut body = response(metadata, cancel).await?;
    const MAX_LISTING_BYTES: usize = 4 * 1024 * 1024;
    if body
        .content_length()
        .is_some_and(|length| length > MAX_LISTING_BYTES as u64)
    {
        return Err("This page lists too many files. Paste a link to one video file.".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = body
        .chunk()
        .await
        .map_err(|_| "Could not read this video page.")?
    {
        check_canceled(cancel)?;
        if chunk.len() > MAX_LISTING_BYTES - bytes.len() {
            return Err("This page lists too many files. Paste a link to one video file.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let listing: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "Could not read this video page.")?;
    let name = archive_video(&listing)?;
    let mut download = Url::parse("https://archive.org/download/").unwrap();
    download
        .path_segments_mut()
        .map_err(|_| "Paste the link to a single video.")?
        .pop_if_empty()
        .push(&identifier)
        .extend(name.split('/'));
    Ok(download)
}

fn archive_video(listing: &serde_json::Value) -> Result<&str> {
    let files = listing["files"]
        .as_array()
        .ok_or("No downloadable video was found at this link.")?;
    let mut candidates = files.iter().filter_map(|file| {
        let name = file["name"].as_str()?;
        if !name.to_ascii_lowercase().ends_with(".mp4")
            || file["private"].as_bool() == Some(true)
            || file["private"].as_str() == Some("true")
            || name
                .split('/')
                .any(|part| matches!(part, "" | "." | "..") || part.contains('\\'))
        {
            return None;
        }
        let original = file["original"].as_str().unwrap_or(name);
        let size = file["size"]
            .as_str()
            .and_then(|size| size.parse::<u64>().ok())
            .unwrap_or(0);
        Some((name, original, size))
    });
    let mut best = candidates
        .next()
        .ok_or("No downloadable video was found at this link.")?;
    for candidate in candidates {
        if candidate.1 != best.1 {
            return Err(
                "This page contains multiple videos. Paste the download link for one video.".into(),
            );
        }
        if candidate.2 > best.2 {
            best = candidate;
        }
    }
    Ok(best.0)
}

fn is_youtube(url: &Url) -> bool {
    matches!(
        url.host_str(),
        Some(
            "youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com" | "youtu.be"
        )
    )
}

fn youtube_video_url(url: &Url) -> Result<Url> {
    let id = match (url.host_str(), url.path()) {
        (Some("youtu.be"), path) => Some(path.trim_start_matches('/').to_owned()),
        (_, "/watch") => url
            .query_pairs()
            .find(|(key, _)| key == "v")
            .map(|(_, id)| id.into_owned()),
        (_, path) => path
            .strip_prefix("/shorts/")
            .or_else(|| path.strip_prefix("/live/"))
            .or_else(|| path.strip_prefix("/embed/"))
            .map(str::to_owned),
    };
    let id = id
        .filter(|id| {
            id.len() == 11
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        })
        .ok_or("Paste a link to a single YouTube video.")?;
    let mut watch = Url::parse("https://www.youtube.com/watch").unwrap();
    watch.query_pairs_mut().append_pair("v", &id);
    Ok(watch)
}

fn youtube_command() -> std::process::Command {
    let mut command = crate::video::command("yt-dlp");
    let deno = Path::new(command.get_program()).with_file_name(format!("deno{}", std::env::consts::EXE_SUFFIX));
    command
        .args([
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-playlist",
            "--no-js-runtimes",
            "--js-runtimes",
        ])
        .arg(format!("deno:{}", deno.display()))
        .args(["--match-filters", "!is_live & !is_upcoming"]);
    command
}

fn youtube_error(log: &str) -> String {
    let log = log.to_ascii_lowercase();
    let message = if log.contains("private video")
        || log.contains("members-only")
        || log.contains("sign in")
        || log.contains("confirm your age")
    {
        "This video needs permission. Paste a link to a public video that anyone can watch."
    } else if log.contains("unavailable")
        || log.contains("removed")
        || log.contains("not available")
    {
        "This video is unavailable. Check the link or try another one."
    } else if log.contains("live event") || log.contains("is live") {
        "Live streams can be imported after they finish."
    } else if log.contains("unsupported url") {
        "Paste a link to a single YouTube video."
    } else if log.contains("unable to download")
        || log.contains("timed out")
        || log.contains("urlopen")
    {
        "Could not reach YouTube. Check your connection and try again."
    } else {
        "The video could not be downloaded. Try again or paste a different link."
    };
    message.into()
}

const YOUTUBE_FORMAT: &str = "bv*[height<=1080][vcodec^=avc1][ext=mp4][protocol^=http]+ba[ext=m4a][protocol^=http]/bv*[height<=1080][protocol^=http]+ba[protocol^=http]/b[height<=1080][protocol^=http]";

struct StreamSource {
    url: String,
    headers: String,
}

struct YoutubeMedia {
    sources: Vec<StreamSource>,
    duration: Option<f64>,
}

/// Largest transfer that still gets ready-footage snapshots while it downloads.
const READY_FOOTAGE_LIMIT: u64 = 192 * 1024 * 1024;

struct ReadyPreviews {
    next_check: u64,
    last_bytes: u64,
    group: String,
}

impl ReadyPreviews {
    fn new(directory: &Path) -> Self {
        Self {
            next_check: 64 * 1024,
            last_bytes: 0,
            group: directory
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
        }
    }

    async fn update(&mut self, input: &Path, root: &Path) -> Result<Option<PathBuf>> {
        let written = std::fs::metadata(input).map(|file| file.len()).unwrap_or(0);
        // Every snapshot copies all the footage so far and the editor then reads it again, so
        // snapshots of a huge download would saturate the disk and freeze the computer.
        if written < self.next_check || written > READY_FOOTAGE_LIMIT {
            return Ok(None);
        }
        self.next_check = written.saturating_add(128 * 1024);
        let (input, root, last) = (input.to_owned(), root.to_owned(), self.last_bytes);
        let group = self.group.clone();
        let ready = crate::video::background(move || {
            Ok(make_preview(&input, &root, written, last, &group))
        })
        .await?;
        if let Some((path, bytes)) = ready {
            self.last_bytes = bytes;
            // Bound the amount of copied video across the whole import. Each
            // emitted snapshot stays immutable for playback, drafts and exports.
            self.next_check = self.next_check.max(bytes.saturating_mul(2));
            Ok(Some(path))
        } else {
            Ok(None)
        }
    }
}

/// Asks yt-dlp (limited to YouTube) for the direct media addresses of one video.
async fn resolve_youtube(url: &Url, cancel: &AtomicBool) -> Result<YoutubeMedia> {
    use futures_util::future::{select, Either};
    use std::process::Stdio;

    let mut command = tokio::process::Command::from(youtube_command());
    command
        .args([
            "--no-warnings",
            "--no-cache-dir",
            "--use-extractors",
            "youtube",
            "--socket-timeout",
            "15",
            "-f",
            YOUTUBE_FORMAT,
            "-J",
            "--",
        ])
        .arg(url.as_str())
        .kill_on_drop(true)
        .stdin(Stdio::null());
    let stop = async {
        while !cancel.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    let attempt = tokio::time::timeout(Duration::from_secs(50), command.output());
    let output = match select(Box::pin(attempt), Box::pin(stop)).await {
        Either::Left((Ok(Ok(output)), _)) => output,
        Either::Left((Ok(Err(_)), _)) => {
            return Err(
                "The video downloader is missing. Reinstall MiniVidCut and try again.".into(),
            )
        }
        Either::Left((Err(_), _)) => {
            return Err("Could not reach YouTube. Check your connection and try again.".into())
        }
        Either::Right(_) => return Err(CANCELED.into()),
    };
    if !output.status.success() {
        return Err(youtube_error(&String::from_utf8_lossy(&output.stderr)));
    }
    let info: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "The video could not be downloaded. Try again or paste a different link.")?;
    let formats = info["requested_formats"]
        .as_array()
        .cloned()
        .unwrap_or_else(|| vec![info.clone()]);
    let sources: Vec<StreamSource> = formats
        .iter()
        .filter_map(|format| {
            let address = Url::parse(format["url"].as_str()?).ok()?;
            let host = address.host_str()?;
            if checked_url(address.as_str()).is_err()
                || !(host == "googlevideo.com" || host.ends_with(".googlevideo.com"))
            {
                return None;
            }
            let headers = format["http_headers"]
                .as_object()?
                .iter()
                .filter_map(|(key, value)| {
                    let value = value.as_str()?;
                    (matches!(
                        key.to_ascii_lowercase().as_str(),
                        "user-agent" | "accept" | "accept-language" | "origin" | "referer"
                    ) && !value.contains(['\r', '\n']))
                    .then(|| format!("{key}: {value}\r\n"))
                })
                .collect();
            Some(StreamSource {
                url: address.into(),
                headers,
            })
        })
        .collect();
    if sources.is_empty() || sources.len() != formats.len() || sources.len() > 2 {
        return Err(
            "The video could not be downloaded. Try again or paste a different link.".into(),
        );
    }
    let duration = info["duration"]
        .as_f64()
        .filter(|time| time.is_finite() && *time > 0.0);
    Ok(YoutubeMedia { sources, duration })
}

/// Downloads one public YouTube video. FFmpeg copies the streams into a fragmented MP4 as they
/// arrive, so the editor can open ready footage early. The bundled yt-dlp downloads the whole
/// file instead when that stream cannot be read.
async fn stage_youtube(
    url: Url,
    root: PathBuf,
    cancel: Arc<AtomicBool>,
    progress: impl Fn(LinkProgress) + Send + Sync + 'static,
) -> Result<PathBuf> {
    check_canceled(&cancel)?;
    let progress = Arc::new(progress);
    let media = resolve_youtube(&url, &cancel).await?;
    check_canceled(&cancel)?;
    let mut published_preview = false;
    let stream_progress = |mut state: LinkProgress| {
        state.duration = media.duration;
        progress(state);
    };
    match stream_youtube(
        &media.sources,
        media.duration,
        &root,
        &cancel,
        &stream_progress,
        &mut published_preview,
    )
    .await
    {
        Err(error) if error == CANCELED => return Err(error),
        Err(error) if published_preview => return Err(error),
        Ok(path) => return Ok(path),
        Err(_) => {}
    }
    check_canceled(&cancel)?;
    let finished = {
        let (cancel, progress) = (cancel.clone(), progress.clone());
        crate::video::background(move || run_youtube(url, &root, &cancel, &*progress)).await?
    };
    check_canceled(&cancel)?;
    let inspected = finished.clone();
    crate::video::background(move || crate::video::probe_downloaded_video(inspected).map(|_| ()))
        .await
        .map_err(|_| "This link did not download a readable video.")?;
    check_canceled(&cancel)?;
    Ok(finished)
}

async fn stream_youtube(
    sources: &[StreamSource],
    expected_duration: Option<f64>,
    root: &Path,
    cancel: &AtomicBool,
    progress: &(impl Fn(LinkProgress) + ?Sized),
    published_preview: &mut bool,
) -> Result<PathBuf> {
    use std::process::Stdio;

    std::fs::create_dir_all(root).map_err(|_| "Could not create the video storage folder.")?;
    let directory = tempfile::Builder::new()
        .prefix("video-")
        .tempdir_in(root)
        .map_err(|_| "Could not prepare space for the downloaded video.")?;
    let transfer = directory.path().join("Transfer.mp4");
    let mut previews = ReadyPreviews::new(directory.path());
    // The media servers slow a single plain request down, so the streams are fetched in pieces
    // over several connections and FFmpeg reads them from a loopback address.
    let client = crate::range_fetch::client()?;
    let mut fetches = Vec::new();
    for (index, source) in sources.iter().enumerate() {
        let workers = match (sources.len(), index) {
            (1, _) => 8,
            (_, 0) => 6,
            _ => 3,
        };
        let fetch = crate::range_fetch::start(
            client.clone(),
            source.url.clone(),
            crate::range_fetch::header_map(&source.headers),
            crate::range_fetch::part_path(directory.path(), index),
            workers,
        )
        .await;
        match fetch {
            Ok(fetch) => fetches.push(fetch),
            Err(error) => {
                for started in &fetches {
                    started.task.abort();
                }
                return Err(error);
            }
        }
    }
    let token: String = {
        use std::hash::{BuildHasher, Hasher};
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or_default(),
        );
        format!("{:016x}", hasher.finish())
    };
    let (port, server) = crate::range_fetch::serve(
        token.clone(),
        fetches.iter().map(crate::range_fetch::Offer::from).collect(),
    )
    .await?;
    let stop_all = |fetches: &[crate::range_fetch::Fetch], server: &tokio::task::JoinHandle<()>| {
        for fetch in fetches {
            fetch.task.abort();
        }
        server.abort();
    };
    let mut command = tokio::process::Command::from(crate::video::ffmpeg());
    command.arg("-xerror");
    for index in 0..sources.len() {
        command
            .args([
                "-protocol_whitelist",
                "http,tcp",
                "-rw_timeout",
                "60000000",
                "-i",
            ])
            .arg(format!("http://127.0.0.1:{port}/{token}/{index}"));
    }
    command.args(["-map", "0:v:0"]);
    if sources.len() == 2 {
        command.args(["-map", "1:a:0"]);
    } else {
        command.args(["-map", "0:a:0?"]);
    }
    command
        .args([
            "-c",
            "copy",
            "-movflags",
            "frag_keyframe+empty_moov+default_base_moof",
        ])
        .arg(&transfer)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => {
            stop_all(&fetches, &server);
            return Err("Could not start the video download.".into());
        }
    };
    let total = Some(fetches.iter().map(|fetch| fetch.total).sum::<u64>());
    let downloaded = |fetches: &[crate::range_fetch::Fetch]| {
        fetches
            .iter()
            .map(|fetch| fetch.done.load(Ordering::Acquire))
            .sum::<u64>()
    };
    progress(LinkProgress {
        received: downloaded(&fetches),
        total,
        preview: None,
        duration: None,
    });
    let succeeded = loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill().await;
            stop_all(&fetches, &server);
            return Err(CANCELED.into());
        }
        if fetches.iter().any(|fetch| fetch.failed.load(Ordering::Acquire)) {
            let _ = child.kill().await;
            stop_all(&fetches, &server);
            break false;
        }
        let status = child
            .try_wait()
            .map_err(|_| "The download was interrupted. Try again.")?;
        let mut preview = None;
        if status.is_none() {
            preview = previews.update(&transfer, root).await?;
        }
        *published_preview |= preview.is_some();
        check_canceled(cancel)?;
        progress(LinkProgress {
            received: downloaded(&fetches),
            total,
            preview,
            duration: None,
        });
        if let Some(status) = status {
            break status.success() && fetches.iter().all(crate::range_fetch::Fetch::finished);
        }
    };
    stop_all(&fetches, &server);
    for fetch in &fetches {
        let _ = std::fs::remove_file(&fetch.path);
    }
    if !succeeded && previews.last_bytes != 0 {
        return Err("The download was interrupted. Your ready footage is still available.".into());
    }
    if !succeeded {
        return Err("The download was interrupted. Try again.".into());
    }
    // A regular MP4 with its index first seeks faster in the editor than a fragmented one.
    let finished = directory.path().join("Imported video.mp4");
    let (from, to) = (transfer.clone(), finished.clone());
    crate::video::background(move || {
        let mut remux = crate::video::ffmpeg();
        crate::video::input(&mut remux, &from)
            .args(["-map", "0", "-c", "copy", "-movflags", "+faststart"])
            .arg(&to);
        let status = remux.status().map_err(|_| "Could not finish the video.")?;
        if !status.success() {
            return Err("Could not finish the video.".to_string());
        }
        let info = crate::video::probe_downloaded_video(to)?;
        if expected_duration.is_some_and(|duration| info.duration + 1.0 < duration) {
            return Err("The download ended before all the footage arrived. Try the link again.".into());
        }
        Ok(())
    })
    .await?;
    check_canceled(cancel)?;
    let _ = std::fs::remove_file(&transfer);
    Ok(directory.keep().join("Imported video.mp4"))
}

fn run_youtube(
    url: Url,
    root: &Path,
    cancel: &Arc<AtomicBool>,
    progress: &(impl Fn(LinkProgress) + ?Sized),
) -> Result<PathBuf> {
    use std::io::{BufRead, BufReader, Read};
    use std::process::Stdio;

    std::fs::create_dir_all(root).map_err(|_| "Could not create the video storage folder.")?;
    let directory = tempfile::Builder::new()
        .prefix("video-")
        .tempdir_in(root)
        .map_err(|_| "Could not prepare space for the downloaded video.")?;
    let mut command = youtube_command();
    let tools = Path::new(command.get_program())
        .parent()
        .map(Path::to_owned)
        .ok_or("Could not find the video tools.")?;
    command
        .args([
            "--no-warnings",
            "--no-part",
            "--no-mtime",
            "--no-cache-dir",
            "--newline",
            "--use-extractors",
            "youtube",
            "--socket-timeout",
            "15",
            "--retries",
            "3",
            "--merge-output-format",
            "mp4",
            "-f",
            "bv*[height<=1080][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b",
            "--progress-template",
            "download:MVC %(progress.downloaded_bytes)s",
            "--ffmpeg-location",
        ])
        .arg(&tools)
        .arg("-P")
        .arg(directory.path())
        .args(["-o", "Imported video.%(ext)s", "--"])
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|_| "The video downloader is missing. Reinstall MiniVidCut and try again.")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not start the video download.")?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or("Could not start the video download.")?;
    let child = Arc::new(Mutex::new(child));
    let done = Arc::new(AtomicBool::new(false));
    let watcher = {
        let (child, done, cancel) = (child.clone(), done.clone(), cancel.clone());
        std::thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                if cancel.load(Ordering::Relaxed) {
                    if let Ok(mut child) = child.lock() {
                        let _ = child.kill();
                    }
                    return;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        })
    };
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    progress(LinkProgress {
        received: 0,
        total: None,
        preview: None,
        duration: None,
    });
    // yt-dlp fetches video and audio one after the other, so its counter restarts for each stream.
    let (mut earlier, mut last, mut reported_at) = (0u64, 0u64, Instant::now());
    for line in BufReader::new(stdout)
        .lines()
        .map_while(std::result::Result::ok)
    {
        let Some(received) = line
            .strip_prefix("MVC ")
            .and_then(|value| value.trim().parse::<u64>().ok())
        else {
            continue;
        };
        if received < last {
            earlier += last;
        }
        last = received;
        if reported_at.elapsed() >= Duration::from_millis(150) {
            reported_at = Instant::now();
            progress(LinkProgress {
                received: earlier + received,
                total: None,
                preview: None,
                duration: None,
            });
        }
    }
    let status = child
        .lock()
        .map_err(|_| "Could not finish the video download.")?
        .wait();
    done.store(true, Ordering::Relaxed);
    let _ = watcher.join();
    let log = errors.join().unwrap_or_default();
    check_canceled(cancel)?;
    if !status.map(|status| status.success()).unwrap_or(false) {
        return Err(youtube_error(&log));
    }
    let filename = "Imported video.mp4";
    if !directory.path().join(filename).is_file() {
        return Err(
            "The video could not be downloaded. Try again or paste a different link.".into(),
        );
    }
    Ok(directory.keep().join(filename))
}

async fn stage_video(
    url: Url,
    root: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(LinkProgress),
) -> Result<PathBuf> {
    let mut response = open_download(url, cancel).await?;
    let extension = video_extension(&response)?;
    let total = response.content_length();
    let endpoint = response.url().clone();
    let validator = response
        .headers()
        .get(header::ETAG)
        .filter(|tag| tag.to_str().is_ok_and(|tag| tag.starts_with('"')))
        .map(|tag| (header::ETAG, tag.clone()))
        .or_else(|| {
            response
                .headers()
                .get(header::LAST_MODIFIED)
                .map(|date| (header::LAST_MODIFIED, date.clone()))
        });
    std::fs::create_dir_all(root).map_err(|_| "Could not create the video storage folder.")?;
    let directory = tempfile::Builder::new()
        .prefix("video-")
        .tempdir_in(root)
        .map_err(|_| "Could not prepare space for the downloaded video.")?;
    let filename = format!("Imported video.{extension}");
    let path = directory.path().join(format!("Transfer.{extension}"));
    let preview_path = directory.path().join("Preview transfer.mp4");
    let mut fragment_writer = matches!(extension, "mp4" | "m4v" | "mov")
        .then(|| crate::progressive_video::FragmentWriter::start(&preview_path))
        .flatten();
    let mut header_bytes = fragment_writer.as_ref().map(|_| Vec::new());
    let mut media_end = u64::MAX;
    let mut known_duration = None;
    let mut file = File::create(&path).map_err(|_| "Could not write the downloaded video.")?;
    let mut received = 0;
    let mut reported_at = Instant::now();
    let mut previews = ReadyPreviews::new(directory.path());
    progress(LinkProgress {
        received,
        total,
        preview: None,
        duration: None,
    });
    loop {
        let next = response.chunk().await;
        check_canceled(cancel)?;
        let Some(chunk) = next.map_err(|_| "The download was interrupted. Try again.")? else {
            break;
        };
        file.write_all(&chunk)
            .map_err(|_| "Could not write the video. Check your disk space and try again.")?;
        let previous_received = received;
        received += chunk.len() as u64;
        if let Some(writer) = fragment_writer.as_mut() {
            use crate::progressive_video::{mp4_layout, Mp4Layout};
            let supplied = if let Some(mut initial) = header_bytes.take() {
                initial.extend_from_slice(&chunk);
                match mp4_layout(&initial) {
                    Some(Mp4Layout::IndexFirst) => writer.write(&initial).await,
                    Some(Mp4Layout::IndexLast {
                        header,
                        data_start,
                        data_end,
                    }) => {
                        media_end = data_end;
                        match tail_index(
                            endpoint.clone(),
                            total,
                            validator.clone(),
                            data_start,
                            data_end,
                            cancel,
                        )
                        .await
                        {
                            Some(index) => {
                                known_duration = crate::progressive_video::index_duration(&index);
                                let body = (data_end.min(received)) as usize;
                                writer.write(&initial[..header]).await
                                    && writer.write(&index).await
                                    && writer.write(&initial[header..body]).await
                            }
                            None => false,
                        }
                    }
                    None if initial.len() < 64 * 1024 => {
                        header_bytes = Some(initial);
                        true
                    }
                    None => false,
                }
            } else {
                let available = media_end
                    .saturating_sub(previous_received)
                    .min(chunk.len() as u64) as usize;
                available == 0 || writer.write(&chunk[..available]).await
            };
            if !supplied {
                if let Some(writer) = fragment_writer.take() {
                    writer.stop().await;
                }
            }
            if total.is_none_or(|length| received < length) {
                if let Some(preview) = previews.update(&preview_path, root).await? {
                    check_canceled(cancel)?;
                    let original = path.clone();
                    // A front-loaded index exposes the source duration. Some
                    // files only report the ready duration until they end.
                    if known_duration.is_none() {
                        known_duration = crate::video::background(move || {
                            Ok(crate::video::probe_downloaded_video(original)
                                .ok()
                                .map(|info| info.duration))
                        })
                        .await?;
                    }
                    progress(LinkProgress {
                        received,
                        total,
                        preview: Some(preview),
                        duration: known_duration,
                    });
                }
            }
        }
        if reported_at.elapsed() >= Duration::from_millis(150) {
            progress(LinkProgress {
                received,
                total,
                preview: None,
                duration: None,
            });
            reported_at = Instant::now();
        }
    }
    drop(file);
    if let Some(writer) = fragment_writer {
        writer.stop().await;
    }
    let _ = std::fs::remove_file(&preview_path);
    if received == 0 || total.is_some_and(|length| length != received) {
        return Err("The download was incomplete. Try again.".into());
    }
    let inspected = path.clone();
    crate::video::background(move || crate::video::probe_downloaded_video(inspected).map(|_| ()))
        .await
        .map_err(|_| "This link did not download a readable video.")?;
    check_canceled(cancel)?;
    std::fs::rename(&path, directory.path().join(&filename))
        .map_err(|_| "Could not finish saving the downloaded video.")?;
    Ok(directory.keep().join(filename))
}

fn make_preview(
    source: &Path,
    root: &Path,
    received: u64,
    previous: u64,
    group: &str,
) -> Option<(PathBuf, u64)> {
    use crate::progressive_video::complete_fragment_prefix;
    let directory = tempfile::Builder::new()
        .prefix(&format!("ready-{group}--"))
        .tempdir_in(root)
        .ok()?;
    let filename = "Ready footage.mp4";
    let path = directory.path().join(filename);
    let mut input = File::open(source).ok()?;
    let size = complete_fragment_prefix(&mut input, received).ok()??;
    if size <= previous {
        return None;
    }
    let mut output = File::create(&path).ok()?;
    crate::progressive_video::copy_fragment_prefix(input, size, &mut output).ok()??;
    drop(output);
    crate::video::probe_ready_video(path.clone()).ok()?;
    Some((directory.keep().join(filename), size))
}

/// Removes imported videos that no saved draft needs. Folders newer than an hour stay, so an
/// import in progress or just finished is never touched.
fn prune_folders(root: &Path, keep: &[PathBuf], minimum_age: Duration) -> usize {
    let keep: Vec<PathBuf> = keep.iter().filter_map(|path| path.canonicalize().ok()).collect();
    let completed_groups: Vec<String> = keep
        .iter()
        .filter_map(|path| {
            (path.file_name()? == "Ready footage.mp4")
                .then(|| crate::video::linked_import_group(path))
                .flatten()
                .map(str::to_string)
        })
        .collect();
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !path.is_dir() || !(name.starts_with("video-") || name.starts_with("ready-")) {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age >= minimum_age);
        let needed = completed_groups.iter().any(|group| group == name.as_ref())
            || path
                .canonicalize()
                .ok()
                .is_some_and(|path| keep.iter().any(|keep| keep.starts_with(&path)));
        if old && !needed && std::fs::remove_dir_all(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[tauri::command]
pub fn prune_link_videos(
    app: AppHandle,
    imports: State<'_, LinkImports>,
    keep: Vec<PathBuf>,
) -> Result<usize> {
    if imports
        .0
        .lock()
        .map_err(|_| "Could not check imports.")?
        .is_some()
    {
        return Ok(0);
    }
    Ok(prune_folders(
        &storage_root(&app)?,
        &keep,
        Duration::from_secs(3600),
    ))
}

#[tauri::command]
pub fn cancel_link_video(imports: State<'_, LinkImports>) {
    if let Ok(active) = imports.0.lock() {
        if let Some(cancel) = active.as_ref() {
            cancel.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn ordinary_fast_start_mp4_exposes_successive_snapshots_before_eof() {
        use crate::progressive_video::{mp4_layout, FragmentWriter, Mp4Layout};

        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source.mp4");
        let preview = root.path().join("progress.mp4");
        crate::video::output(
            crate::video::ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=320x180:rate=24",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000",
                    "-t",
                    "24",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-g",
                    "24",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-movflags",
                    "+faststart",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not create a fast-start fixture",
        )
        .unwrap();
        let bytes = std::fs::read(source).unwrap();
        assert_eq!(mp4_layout(&bytes[..128]), Some(Mp4Layout::IndexFirst));
        let mut writer = FragmentWriter::start(&preview).unwrap();
        let mut snapshots = ReadyPreviews::new(Path::new("video-test"));
        let first_end = bytes.len() / 3;
        let second_end = bytes.len() * 9 / 10;
        let mut received = 0;
        let mut durations = Vec::new();
        for end in [first_end, second_end] {
            assert!(writer.write(&bytes[received..end]).await);
            received = end;
            let ready = tokio::time::timeout(Duration::from_secs(8), async {
                loop {
                    if let Some(path) = snapshots.update(&preview, root.path()).await.unwrap() {
                        break path;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            })
            .await
            .expect("no validated snapshot from the available footage");
            durations.push(
                crate::video::probe_downloaded_video(ready)
                    .unwrap()
                    .duration,
            );
        }
        assert!(durations[0] >= 1.0 && durations[0] < durations[1] && durations[1] < 24.0);
        writer.stop().await;
    }

    #[tokio::test]
    #[ignore = "checks the media response for a published large Drive demo"]
    async fn opens_a_large_drive_video_after_its_size_interstitial() {
        let url =
            download_url("https://drive.google.com/file/d/1kOf4z5t4Ds_di1-z3ooOTh_qXgQh4wyo/view")
                .unwrap();
        let response = open_download(url, &AtomicBool::new(false)).await.unwrap();
        assert_eq!(video_extension(&response).unwrap(), "mp4");
        assert!(response
            .content_length()
            .is_some_and(|total| total > 100_000_000));
    }

    #[test]
    fn only_confirms_a_size_warning_for_the_original_google_drive_file() {
        let original =
            download_url("https://drive.google.com/file/d/Ab-c_1/view?resourcekey=example")
                .unwrap();
        let page = r#"<title>Google Drive - Virus scan warning</title>
            <form id="download-form" action="https://drive.usercontent.google.com/download">
            <p>This file is too large for Google to scan for viruses.</p>
            <input name="id" value="Ab-c_1"><input name="confirm" value="t">
            <input name="uuid" value="1234-5678"></form>"#;
        let result = drive_size_confirmation(page, &original).unwrap();
        assert_eq!(result.as_str(), "https://drive.usercontent.google.com/download?id=Ab-c_1&export=download&confirm=t&uuid=1234-5678&resourcekey=example");
        assert!(drive_size_confirmation(&page.replace("Ab-c_1", "other"), &original).is_none());
        assert!(
            drive_size_confirmation(&page.replace("too large", "flagged"), &original).is_none()
        );
        assert!(drive_size_confirmation(
            &page.replace("drive.usercontent.google.com", "example.com"),
            &original
        )
        .is_none());
    }

    #[tokio::test]
    #[ignore = "downloads a public Google Drive research demo (10 MB)"]
    async fn downloads_and_verifies_a_public_drive_video() {
        let root = tempfile::tempdir().unwrap();
        let url =
            download_url("https://drive.google.com/file/d/1deo4Ct_CKQuNQfgBsX7ljLMEyHa6qkM9/view")
                .unwrap();
        let mut ready = Vec::new();
        let path = stage_video(url, root.path(), &AtomicBool::new(false), |progress| {
            if let Some(path) = progress.preview {
                assert!(progress
                    .total
                    .is_some_and(|total| progress.received < total));
                ready.push(path);
            }
        })
        .await
        .unwrap();
        let duration = crate::video::probe_downloaded_video(path).unwrap().duration;
        assert!(duration > 5.0);
        let first = ready
            .first()
            .expect("readable footage from the range-fetched index before EOF");
        assert!(
            crate::video::probe_downloaded_video(first.to_owned())
                .unwrap()
                .duration
                < duration
        );
    }

    #[test]
    fn an_archive_page_with_distinct_videos_requires_a_file_link() {
        let listing = serde_json::json!({"files": [
            {"name": "public-a.mp4", "source": "original"},
            {"name": "public-b.mp4", "source": "original"},
            {"name": "private.mp4", "private": true},
        ]});
        assert!(archive_video(&listing)
            .unwrap_err()
            .contains("multiple videos"));
        let listing = serde_json::json!({"files": [
            {"name": "a.mp4", "source": "original", "size": "100"},
            {"name": "a-small.mp4", "original": "a.mp4", "size": "50"},
            {"name": "private.mp4", "private": true},
        ]});
        assert_eq!(archive_video(&listing).unwrap(), "a.mp4");
    }

    #[tokio::test]
    #[ignore = "fetches MDN's small public CC0 video fixture"]
    async fn downloads_and_verifies_a_public_video() {
        let destination = tempfile::tempdir().unwrap();
        let url = download_url(
            "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
        )
        .unwrap();
        let mut started = false;
        let path = stage_video(url, destination.path(), &AtomicBool::new(false), |_| {
            started = true
        })
        .await
        .unwrap();
        assert!(started && path.starts_with(destination.path()) && path.is_file());
        assert!(crate::video::probe_downloaded_video(path).unwrap().duration > 0.0);
    }

    #[test]
    fn a_file_indexed_at_its_end_offers_no_early_footage_until_complete() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("end-indexed.mp4");
        crate::video::output(
            crate::video::ffmpeg()
                .args([
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=160x90:rate=24",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000",
                    "-t",
                    "6",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let length = std::fs::metadata(&source).unwrap().len();
        // Half of the transfer: the index at the end has not arrived, so nothing can play yet.
        assert!(make_preview(&source, folder.path(), length / 2, 0, "video-test").is_none());
        // Every prefix stays unavailable, including a truncated one that ends mid-box.
        assert!(make_preview(&source, folder.path(), length - 1, 0, "video-test").is_none());
        assert!(
            crate::video::probe_downloaded_video(source)
                .unwrap()
                .duration
                > 5.0
        );
    }

    #[test]
    fn maps_onedrive_personal_shares_to_the_public_download_api() {
        let link = download_url("https://1drv.ms/v/s!AbC").unwrap();
        assert!(link
            .as_str()
            .starts_with("https://api.onedrive.com/v1.0/shares/u!"));
        assert!(link.as_str().ends_with("/root/content"));
    }

    #[tokio::test]
    #[ignore = "looks up a public Internet Archive item"]
    async fn finds_the_video_file_on_an_internet_archive_page() {
        let url = download_url("https://archive.org/details/BigBuckBunny_124").unwrap();
        let file = resolve_archive(url, &AtomicBool::new(false)).await.unwrap();
        assert_eq!(file.as_str(), "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4");
    }

    #[test]
    fn pruning_keeps_the_draft_source_and_recent_imports() {
        let root = tempfile::tempdir().unwrap();
        for name in ["video-a", "video-b", "ready-c", "other"] {
            std::fs::create_dir(root.path().join(name)).unwrap();
            std::fs::write(root.path().join(name).join("f.mp4"), b"x").unwrap();
        }
        let keep = root.path().join("video-a").join("f.mp4");
        assert_eq!(
            prune_folders(root.path(), std::slice::from_ref(&keep), Duration::from_secs(3600)),
            0
        );
        assert_eq!(prune_folders(root.path(), std::slice::from_ref(&keep), Duration::ZERO), 2);
        assert!(root.path().join("video-a").exists() && root.path().join("other").exists());
        assert!(!root.path().join("video-b").exists() && !root.path().join("ready-c").exists());
    }

    #[test]
    fn recognizes_youtube_links_and_explains_failures() {
        for link in [
            "https://www.youtube.com/watch?v=jNQXAC9IVRw",
            "https://youtu.be/jNQXAC9IVRw",
            "https://m.youtube.com/shorts/jNQXAC9IVRw",
        ] {
            assert!(is_youtube(&checked_url(link).unwrap()), "{link}");
        }
        assert!(!is_youtube(
            &checked_url("https://video.example/watch").unwrap()
        ));
        assert!(youtube_error("ERROR: Private video. Sign in").contains("permission"));
        assert!(youtube_error("ERROR: Video unavailable").contains("unavailable"));
    }

    #[tokio::test]
    #[ignore = "downloads a public YouTube video with the bundled yt-dlp"]
    async fn downloads_a_public_youtube_video() {
        let root = tempfile::tempdir().unwrap();
        let url = checked_url("https://www.youtube.com/watch?v=jNQXAC9IVRw").unwrap();
        let path = stage_youtube(
            url,
            root.path().to_owned(),
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .await
        .unwrap();
        assert!(crate::video::probe_downloaded_video(path).unwrap().duration > 5.0);
    }

    #[tokio::test]
    #[ignore = "downloads about 310 MB from YouTube and prints the speed"]
    async fn downloads_a_large_youtube_video_over_parallel_connections() {
        let root = tempfile::tempdir().unwrap();
        let url = checked_url("https://www.youtube.com/watch?v=aqz-KE-bpKQ").unwrap();
        let started = Instant::now();
        let path = stage_youtube(
            url,
            root.path().to_owned(),
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .await
        .unwrap();
        let seconds = started.elapsed().as_secs_f64();
        let megabytes = std::fs::metadata(&path).unwrap().len() as f64 / 1e6;
        println!("{megabytes:.0} MB in {seconds:.0}s = {:.1} MB/s", megabytes / seconds);
        assert!(crate::video::probe_downloaded_video(path).unwrap().duration > 500.0);
    }

    #[tokio::test]
    #[ignore = "streams a long public YouTube video and cancels after ready footage appears"]
    async fn a_long_youtube_video_offers_ready_footage_before_it_finishes() {
        let root = tempfile::tempdir().unwrap();
        let url = checked_url("https://www.youtube.com/watch?v=aqz-KE-bpKQ").unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let ready = Arc::new(Mutex::new(None::<(PathBuf, u64, Option<u64>)>));
        let (flag, seen) = (cancel.clone(), ready.clone());
        let result = stage_youtube(url, root.path().to_owned(), cancel, move |state| {
            if let Some(path) = state.preview {
                *seen.lock().unwrap() = Some((path, state.received, state.total));
                flag.store(true, Ordering::Relaxed);
            }
        })
        .await;
        assert_eq!(result.unwrap_err(), CANCELED);
        let (path, received, total) = ready
            .lock()
            .unwrap()
            .clone()
            .expect("ready footage before the end");
        assert!(received < total.unwrap(), "the transfer was still running");
        let info = crate::video::probe_downloaded_video(path).unwrap();
        assert!(info.duration >= 1.0 && info.duration < 635.0);
    }

    #[test]
    fn resolves_public_file_shares_and_preserves_signed_queries() {
        let drive =
            download_url("https://drive.google.com/file/d/Ab_c-1/view?resourcekey=key").unwrap();
        assert_eq!(
            drive.as_str(),
            "https://drive.google.com/uc?export=download&id=Ab_c-1&resourcekey=key"
        );
        let dropbox =
            download_url("https://www.dropbox.com/scl/fi/user/sample.mp4?rlkey=value&dl=0")
                .unwrap();
        assert_eq!(
            dropbox.as_str(),
            "https://www.dropbox.com/scl/fi/user/sample.mp4?rlkey=value&dl=1"
        );
        let signed = "https://storage.example/video?X-Signed=abc%2F123";
        assert_eq!(download_url(signed).unwrap().as_str(), signed);
    }

    #[test]
    fn rejects_unsafe_schemes_hosts_and_resolved_addresses() {
        for url in [
            "file:///C:/video.mp4",
            "http://video.example/a",
            "https://localhost/a",
            "https://127.0.0.1/a",
            "https://[::ffff:127.0.0.1]/a",
            "https://name:pass@video.example/a",
            "https://video.example:8443/a",
        ] {
            assert!(checked_url(url).is_err(), "{url}");
        }
        for ip in [
            "127.0.0.1",
            "10.3.1.42",
            "100.64.0.1",
            "169.254.169.254",
            "198.18.0.1",
            "224.0.0.1",
            "::ffff:10.1.1.1",
            "fe80::1",
            "fc00::1",
        ] {
            assert!(!public_address(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_address("8.8.8.8".parse().unwrap()));
        assert!(public_address("2606:4700::1111".parse().unwrap()));
    }
}
