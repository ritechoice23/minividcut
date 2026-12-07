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
            url = Url::parse(&format!("https://api.onedrive.com/v1.0/shares/u!{token}/root/content"))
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

async fn response(mut url: Url, cancel: &AtomicBool) -> Result<Response> {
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
        let result = client.get(url.clone()).send().await;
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
            StatusCode::OK => Ok(response),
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
    let url = if youtube { checked } else { download_url(&url)? };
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
    let identifier = match (url.host_str(), url.path_segments().map(|parts| parts.collect::<Vec<_>>())) {
        (Some("archive.org" | "www.archive.org"), Some(parts)) if parts.len() >= 2 && parts[0] == "details" => parts[1].to_owned(),
        _ => return Ok(url),
    };
    if identifier.is_empty() || !identifier.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.')) {
        return Err("Paste the link to a single video.".into());
    }
    let metadata = Url::parse(&format!("https://archive.org/metadata/{identifier}")).map_err(|_| "Paste the link to a single video.")?;
    let body = response(metadata, cancel).await?;
    if body.content_length().is_some_and(|length| length > 4 * 1024 * 1024) {
        return Err("This page lists too many files. Paste a link to one video file.".into());
    }
    let listing: serde_json::Value = serde_json::from_slice(&body.bytes().await.map_err(|_| "Could not read this video page.")?)
        .map_err(|_| "Could not read this video page.")?;
    let file = listing["files"].as_array().and_then(|files| {
        files
            .iter()
            .filter(|file| file["name"].as_str().is_some_and(|name| name.to_ascii_lowercase().ends_with(".mp4")))
            .max_by_key(|file| file["size"].as_str().and_then(|size| size.parse::<u64>().ok()).unwrap_or(0))
    });
    let name = file.and_then(|file| file["name"].as_str()).ok_or("No downloadable video was found at this link.")?;
    let mut download = Url::parse("https://archive.org/download/").unwrap();
    download.path_segments_mut().map_err(|_| "Paste the link to a single video.")?.pop_if_empty().push(&identifier).extend(name.split('/'));
    Ok(download)
}

fn is_youtube(url: &Url) -> bool {
    matches!(
        url.host_str(),
        Some("youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com" | "youtu.be")
    )
}

fn youtube_error(log: &str) -> String {
    let log = log.to_ascii_lowercase();
    let message = if log.contains("private video")
        || log.contains("members-only")
        || log.contains("sign in")
        || log.contains("confirm your age")
    {
        "This video needs permission. Paste a link to a public video that anyone can watch."
    } else if log.contains("unavailable") || log.contains("removed") || log.contains("not available") {
        "This video is unavailable. Check the link or try another one."
    } else if log.contains("live event") || log.contains("is live") {
        "Live streams can be imported after they finish."
    } else if log.contains("unsupported url") {
        "Paste a link to a single YouTube video."
    } else if log.contains("unable to download") || log.contains("timed out") || log.contains("urlopen") {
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
    size: Option<u64>,
}

/// Asks yt-dlp (limited to YouTube) for the direct media addresses of one video.
fn resolve_youtube(url: &Url) -> Result<Vec<StreamSource>> {
    let mut command = crate::video::command("yt-dlp");
    command
        .args([
            "--ignore-config", "--no-playlist", "--no-warnings", "--no-cache-dir",
            "--use-extractors", "youtube", "--socket-timeout", "15", "-f", YOUTUBE_FORMAT, "-J", "--",
        ])
        .arg(url.as_str());
    let output = command
        .output()
        .map_err(|_| "The video downloader is missing. Reinstall MiniVidCut and try again.")?;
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
            if address.scheme() != "https" {
                return None;
            }
            let headers = format["http_headers"]
                .as_object()?
                .iter()
                .filter_map(|(key, value)| Some(format!("{key}: {}\r\n", value.as_str()?)))
                .collect();
            Some(StreamSource {
                url: address.into(),
                headers,
                size: format["filesize"]
                    .as_u64()
                    .or_else(|| format["filesize_approx"].as_f64().map(|size| size as u64)),
            })
        })
        .collect();
    if sources.is_empty() || sources.len() != formats.len() || sources.len() > 2 {
        return Err("The video could not be downloaded. Try again or paste a different link.".into());
    }
    Ok(sources)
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
    let resolving = url.clone();
    let sources = crate::video::background(move || resolve_youtube(&resolving)).await?;
    check_canceled(&cancel)?;
    match stream_youtube(&sources, &root, &cancel, &*progress).await {
        Err(error) if error == CANCELED => return Err(error),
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
    root: &Path,
    cancel: &AtomicBool,
    progress: &(impl Fn(LinkProgress) + ?Sized),
) -> Result<PathBuf> {
    use std::process::Stdio;

    std::fs::create_dir_all(root).map_err(|_| "Could not create the video storage folder.")?;
    let directory = tempfile::Builder::new()
        .prefix("video-")
        .tempdir_in(root)
        .map_err(|_| "Could not prepare space for the downloaded video.")?;
    let transfer = directory.path().join("Transfer.mp4");
    let mut command = crate::video::ffmpeg();
    command.args(["-protocol_whitelist", "https,tls,tcp,crypto,http"]);
    for source in sources {
        command.arg("-headers").arg(&source.headers).arg("-i").arg(&source.url);
    }
    command.args(["-map", "0:v:0"]);
    if sources.len() == 2 {
        command.args(["-map", "1:a:0"]);
    } else {
        command.args(["-map", "0:a:0?"]);
    }
    command
        .args(["-c", "copy", "-movflags", "frag_keyframe+empty_moov+default_base_moof"])
        .arg(&transfer)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = command.spawn().map_err(|_| "Could not start the video download.")?;
    let total = sources.iter().map(|source| source.size).sum::<Option<u64>>();
    let mut showed_preview = false;
    let mut next_preview_check = 256 * 1024;
    progress(LinkProgress { received: 0, total, preview: None });
    let succeeded = loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELED.into());
        }
        let received = std::fs::metadata(&transfer).map(|meta| meta.len()).unwrap_or(0);
        let status = child
            .try_wait()
            .map_err(|_| "The download was interrupted. Try again.")?;
        let mut preview = None;
        if status.is_none() && !showed_preview && received >= next_preview_check {
            next_preview_check = received + 512 * 1024;
            let (input, cache) = (transfer.clone(), root.to_owned());
            preview = crate::video::background(move || Ok(make_preview(&input, &cache, received))).await?;
            showed_preview = preview.is_some();
        }
        check_canceled(cancel)?;
        progress(LinkProgress { received, total, preview });
        if let Some(status) = status {
            break status.success();
        }
    };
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
        crate::video::probe_downloaded_video(to).map(|_| ())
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
    let mut command = crate::video::command("yt-dlp");
    let tools = Path::new(command.get_program())
        .parent()
        .map(Path::to_owned)
        .ok_or("Could not find the video tools.")?;
    command
        .args([
            "--ignore-config",
            "--no-playlist",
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
    let stdout = child.stdout.take().ok_or("Could not start the video download.")?;
    let mut stderr = child.stderr.take().ok_or("Could not start the video download.")?;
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
    progress(LinkProgress { received: 0, total: None, preview: None });
    // yt-dlp fetches video and audio one after the other, so its counter restarts for each stream.
    let (mut earlier, mut last, mut reported_at) = (0u64, 0u64, Instant::now());
    for line in BufReader::new(stdout).lines().map_while(std::result::Result::ok) {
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
            progress(LinkProgress { received: earlier + received, total: None, preview: None });
        }
    }
    let status = child.lock().map_err(|_| "Could not finish the video download.")?.wait();
    done.store(true, Ordering::Relaxed);
    let _ = watcher.join();
    let log = errors.join().unwrap_or_default();
    check_canceled(cancel)?;
    if !status.map(|status| status.success()).unwrap_or(false) {
        return Err(youtube_error(&log));
    }
    let filename = "Imported video.mp4";
    if !directory.path().join(filename).is_file() {
        return Err("The video could not be downloaded. Try again or paste a different link.".into());
    }
    Ok(directory.keep().join(filename))
}

async fn stage_video(
    url: Url,
    root: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(LinkProgress),
) -> Result<PathBuf> {
    let mut response = response(url, cancel).await?;
    let extension = video_extension(&response)?;
    let total = response.content_length();
    std::fs::create_dir_all(root).map_err(|_| "Could not create the video storage folder.")?;
    let directory = tempfile::Builder::new()
        .prefix("video-")
        .tempdir_in(root)
        .map_err(|_| "Could not prepare space for the downloaded video.")?;
    let filename = format!("Imported video.{extension}");
    let path = directory.path().join(&filename);
    let mut file = File::create(&path).map_err(|_| "Could not write the downloaded video.")?;
    let mut received = 0;
    let mut reported_at = Instant::now();
    let mut showed_preview = false;
    let mut next_preview_check = 256 * 1024;
    progress(LinkProgress {
        received,
        total,
        preview: None,
    });
    loop {
        let next = response.chunk().await;
        check_canceled(cancel)?;
        let Some(chunk) = next.map_err(|_| "The download was interrupted. Try again.")? else {
            break;
        };
        file.write_all(&chunk)
            .map_err(|_| "Could not write the video. Check your disk space and try again.")?;
        received += chunk.len() as u64;
        if extension == "mp4"
            && !showed_preview
            && received >= next_preview_check
            && total.is_none_or(|length| received < length)
        {
            next_preview_check = received + 512 * 1024;
            let input = path.clone();
            let cache = root.to_owned();
            let preview =
                crate::video::background(move || Ok(make_preview(&input, &cache, received)))
                    .await?;
            if let Some(preview) = preview {
                check_canceled(cancel)?;
                showed_preview = true;
                progress(LinkProgress {
                    received,
                    total,
                    preview: Some(preview),
                });
            }
        }
        if reported_at.elapsed() >= Duration::from_millis(150) {
            progress(LinkProgress {
                received,
                total,
                preview: None,
            });
            reported_at = Instant::now();
        }
    }
    drop(file);
    if received == 0 || total.is_some_and(|length| length != received) {
        return Err("The download was incomplete. Try again.".into());
    }
    let inspected = path.clone();
    crate::video::background(move || crate::video::probe_downloaded_video(inspected).map(|_| ()))
        .await
        .map_err(|_| "This link did not download a readable video.")?;
    check_canceled(cancel)?;
    Ok(directory.keep().join(filename))
}

fn make_preview(source: &Path, root: &Path, received: u64) -> Option<PathBuf> {
    let directory = tempfile::Builder::new()
        .prefix("ready-")
        .tempdir_in(root)
        .ok()?;
    let filename = "Ready footage.mp4";
    let path = directory.path().join(filename);
    let input = File::open(source).ok()?;
    let mut output = File::create(&path).ok()?;
    crate::progressive_video::copy_fragment_prefix(input, received, &mut output).ok()??;
    drop(output);
    let info = crate::video::probe_downloaded_video(path.clone()).ok()?;
    if info.duration < 1.0 || !crate::video::verified_preview_tracks(&path, info.duration) {
        return None;
    }
    Some(directory.keep().join(filename))
}

/// Removes imported videos that no saved draft needs. Folders newer than an hour stay, so an
/// import in progress or just finished is never touched.
fn prune_folders(root: &Path, keep: Option<&Path>, minimum_age: Duration) -> usize {
    let keep = keep.and_then(|path| path.canonicalize().ok());
    let Ok(entries) = std::fs::read_dir(root) else { return 0 };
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
        let needed = path.canonicalize().ok().zip(keep.as_ref()).is_some_and(|(path, keep)| keep.starts_with(path));
        if old && !needed && std::fs::remove_dir_all(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[tauri::command]
pub fn prune_link_videos(app: AppHandle, imports: State<'_, LinkImports>, keep: Option<PathBuf>) -> Result<usize> {
    if imports.0.lock().map_err(|_| "Could not check imports.")?.is_some() {
        return Ok(0);
    }
    Ok(prune_folders(&storage_root(&app)?, keep.as_deref(), Duration::from_secs(3600)))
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
                    "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24",
                    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                    "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                ])
                .arg(&source),
            "ffmpeg",
            "Could not make a test source",
        )
        .unwrap();
        let length = std::fs::metadata(&source).unwrap().len();
        // Half of the transfer: the index at the end has not arrived, so nothing can play yet.
        assert!(make_preview(&source, folder.path(), length / 2).is_none());
        // Every prefix stays unavailable, including a truncated one that ends mid-box.
        assert!(make_preview(&source, folder.path(), length - 1).is_none());
        assert!(crate::video::probe_downloaded_video(source).unwrap().duration > 5.0);
    }

    #[test]
    fn maps_onedrive_personal_shares_to_the_public_download_api() {
        let link = download_url("https://1drv.ms/v/s!AbC").unwrap();
        assert!(link.as_str().starts_with("https://api.onedrive.com/v1.0/shares/u!"));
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
        assert_eq!(prune_folders(root.path(), Some(&keep), Duration::from_secs(3600)), 0);
        assert_eq!(prune_folders(root.path(), Some(&keep), Duration::ZERO), 2);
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
        assert!(!is_youtube(&checked_url("https://video.example/watch").unwrap()));
        assert!(youtube_error("ERROR: Private video. Sign in").contains("permission"));
        assert!(youtube_error("ERROR: Video unavailable").contains("unavailable"));
    }

    #[tokio::test]
    #[ignore = "downloads a public YouTube video with the bundled yt-dlp"]
    async fn downloads_a_public_youtube_video() {
        let root = tempfile::tempdir().unwrap();
        let url = checked_url("https://www.youtube.com/watch?v=jNQXAC9IVRw").unwrap();
        let path = stage_youtube(url, root.path().to_owned(), Arc::new(AtomicBool::new(false)), |_| {})
            .await
            .unwrap();
        assert!(crate::video::probe_downloaded_video(path).unwrap().duration > 5.0);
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
        let (path, received, total) = ready.lock().unwrap().clone().expect("ready footage before the end");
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
