//! Fast downloads of one large file from a server that allows byte ranges (YouTube's media servers).
//!
//! A single plain request to those servers is slowed down after the first few megabytes, so
//! downloading with one connection reaches only a small part of the available bandwidth. This
//! module asks for the file in 10 MB pieces over several connections at once, like the official
//! yt-dlp downloader does, and writes the pieces to disk in order. A tiny loopback server then
//! lets FFmpeg read the growing file as if it were the original address, so the editor can still
//! open ready footage while the rest arrives.

use bytes::Bytes;
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, CONTENT_RANGE, RANGE},
    redirect::Policy,
    Client, StatusCode,
};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{mpsc, Semaphore},
    task::{JoinHandle, JoinSet},
};

/// The piece size the media servers hand out at full speed.
const PIECE: u64 = 10 * 1024 * 1024;
const ATTEMPTS: u32 = 5;

/// One file being downloaded. `done` is the number of bytes at the start of the file that are
/// on disk and complete.
pub struct Fetch {
    pub path: PathBuf,
    pub total: u64,
    pub done: Arc<AtomicU64>,
    pub failed: Arc<AtomicBool>,
    pub task: JoinHandle<Result<(), String>>,
}

impl Fetch {
    pub fn finished(&self) -> bool {
        self.done.load(Ordering::Acquire) >= self.total
    }
}

fn host_allowed(host: &str) -> bool {
    host == "googlevideo.com" || host.ends_with(".googlevideo.com")
}

/// A client that opens a connection per request and follows redirects only inside the media
/// servers' own domain.
pub fn client() -> Result<Client, String> {
    Client::builder()
        .no_proxy()
        .http1_only()
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 4 && attempt.url().host_str().is_some_and(host_allowed) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(20))
        .pool_max_idle_per_host(16)
        .build()
        .map_err(|_| "Could not prepare the video download.".to_string())
}

/// Reads the `Key: value\r\n` lines the video resolver produced.
pub fn header_map(lines: &str) -> HeaderMap {
    let mut map = HeaderMap::new();
    for line in lines.lines() {
        if let Some((key, value)) = line.split_once(": ") {
            if let (Ok(key), Ok(value)) = (
                HeaderName::from_bytes(key.trim().as_bytes()),
                HeaderValue::from_str(value.trim()),
            ) {
                map.insert(key, value);
            }
        }
    }
    map
}

async fn piece(
    client: &Client,
    url: &str,
    headers: &HeaderMap,
    index: u64,
    total: Option<u64>,
) -> Result<(Bytes, u64), String> {
    let start = index * PIECE;
    let end = match total {
        Some(total) => (start + PIECE - 1).min(total - 1),
        None => start + PIECE - 1,
    };
    let mut last = "The download was interrupted. Try again.".to_string();
    for attempt in 0..ATTEMPTS {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(500 * u64::from(attempt))).await;
        }
        let response = client
            .get(url)
            .headers(headers.clone())
            .header(RANGE, format!("bytes={start}-{end}"))
            .send()
            .await;
        let response = match response {
            Ok(response) => response,
            Err(_) => continue,
        };
        match response.status() {
            StatusCode::PARTIAL_CONTENT => {}
            StatusCode::FORBIDDEN | StatusCode::NOT_FOUND | StatusCode::GONE => {
                return Err("This link expired or the video is unavailable. Ask for a new link.".into())
            }
            _ => {
                last = "The video could not be downloaded. Try again or paste a different link.".into();
                continue;
            }
        }
        let size = response
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit('/').next())
            .and_then(|value| value.parse::<u64>().ok());
        let Some(size) = size.filter(|size| total.is_none_or(|known| known == *size)) else {
            continue;
        };
        let wanted = (start + PIECE).min(size) - start;
        match response.bytes().await {
            Ok(body) if body.len() as u64 == wanted => return Ok((body, size)),
            _ => continue,
        }
    }
    Err(last)
}

/// Starts downloading `url` into `path`. Returns once the first piece has arrived, so the size
/// is known.
pub async fn start(
    client: Client,
    url: String,
    headers: HeaderMap,
    path: PathBuf,
    workers: usize,
) -> Result<Fetch, String> {
    let (first, total) = piece(&client, &url, &headers, 0, None).await?;
    let done = Arc::new(AtomicU64::new(0));
    let failed = Arc::new(AtomicBool::new(false));
    let task = tokio::spawn({
        let (path, done, failed) = (path.clone(), done.clone(), failed.clone());
        async move {
            let result = download(client, url, headers, path, total, first, workers.max(1), done).await;
            if result.is_err() {
                failed.store(true, Ordering::Release);
            }
            result
        }
    });
    Ok(Fetch {
        path,
        total,
        done,
        failed,
        task,
    })
}

#[allow(clippy::too_many_arguments)]
async fn download(
    client: Client,
    url: String,
    headers: HeaderMap,
    path: PathBuf,
    total: u64,
    first: Bytes,
    workers: usize,
    done: Arc<AtomicU64>,
) -> Result<(), String> {
    const WRITE: &str = "Could not write the video. Check your disk space and try again.";
    let pieces = total.div_ceil(PIECE);
    let mut file = tokio::fs::File::create(&path).await.map_err(|_| WRITE)?;
    file.write_all(&first).await.map_err(|_| WRITE)?;
    file.flush().await.map_err(|_| WRITE)?;
    done.store(first.len() as u64, Ordering::Release);
    drop(first);

    // Workers may run a little ahead of the piece being written, never far enough to fill memory.
    let window = Arc::new(Semaphore::new(workers + 2));
    let next = Arc::new(AtomicU64::new(1));
    let (sender, mut receiver) = mpsc::channel::<Result<(u64, Bytes), String>>(workers + 2);
    let mut tasks = JoinSet::new();
    for _ in 0..workers {
        let (client, url, headers) = (client.clone(), url.clone(), headers.clone());
        let (window, next, sender) = (window.clone(), next.clone(), sender.clone());
        tasks.spawn(async move {
            loop {
                let Ok(permit) = window.acquire().await else { return };
                let index = next.fetch_add(1, Ordering::Relaxed);
                if index >= pieces {
                    return;
                }
                permit.forget();
                let result = piece(&client, &url, &headers, index, Some(total))
                    .await
                    .map(|(body, _)| (index, body));
                let failed = result.is_err();
                if sender.send(result).await.is_err() || failed {
                    return;
                }
            }
        });
    }
    drop(sender);

    let mut waiting: BTreeMap<u64, Bytes> = BTreeMap::new();
    let mut expected = 1;
    while let Some(result) = receiver.recv().await {
        let (index, body) = result?;
        waiting.insert(index, body);
        while let Some(body) = waiting.remove(&expected) {
            file.write_all(&body).await.map_err(|_| WRITE)?;
            file.flush().await.map_err(|_| WRITE)?;
            done.fetch_add(body.len() as u64, Ordering::Release);
            window.add_permits(1);
            expected += 1;
        }
    }
    if expected < pieces || done.load(Ordering::Acquire) != total {
        return Err("The download was interrupted. Try again.".into());
    }
    Ok(())
}

/// One downloaded file offered to FFmpeg on the loopback address.
pub struct Offer {
    pub path: PathBuf,
    pub total: u64,
    pub done: Arc<AtomicU64>,
    pub failed: Arc<AtomicBool>,
}

impl Offer {
    pub fn from(fetch: &Fetch) -> Self {
        Self {
            path: fetch.path.clone(),
            total: fetch.total,
            done: fetch.done.clone(),
            failed: fetch.failed.clone(),
        }
    }
}

/// Serves the offered files at `http://127.0.0.1:{port}/{token}/{index}` with byte-range
/// support. A request for bytes that have not arrived yet waits for them.
pub async fn serve(token: String, offers: Vec<Offer>) -> Result<(u16, JoinHandle<()>), String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Could not start the video download.")?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not start the video download.")?
        .port();
    let offers = Arc::new(offers);
    let token = Arc::new(token);
    let task = tokio::spawn(async move {
        let mut connections = JoinSet::new();
        loop {
            let Ok((stream, _)) = listener.accept().await else { break };
            let (offers, token) = (offers.clone(), token.clone());
            connections.spawn(async move {
                let _ = answer(stream, &token, &offers).await;
            });
            while connections.try_join_next().is_some() {}
        }
    });
    Ok((port, task))
}

async fn answer(mut stream: TcpStream, token: &str, offers: &[Offer]) -> std::io::Result<()> {
    let mut request = Vec::new();
    let mut buffer = [0u8; 2048];
    while !request.windows(4).any(|window| window == b"\r\n\r\n") {
        let read = stream.read(&mut buffer).await?;
        if read == 0 || request.len() > 16 * 1024 {
            return Ok(());
        }
        request.extend_from_slice(&buffer[..read]);
    }
    let text = String::from_utf8_lossy(&request);
    let mut lines = text.lines();
    let mut first = lines.next().unwrap_or_default().split_whitespace();
    let (method, target) = (first.next().unwrap_or_default(), first.next().unwrap_or_default());
    let offer = target
        .strip_prefix('/')
        .and_then(|rest| rest.strip_prefix(token))
        .and_then(|rest| rest.strip_prefix('/'))
        .and_then(|index| index.parse::<usize>().ok())
        .and_then(|index| offers.get(index));
    let (Some(offer), "GET" | "HEAD") = (offer, method) else {
        stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(());
    };
    let range = lines.find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("range")
            .then(|| value.trim().strip_prefix("bytes=").map(str::to_owned))
            .flatten()
    });
    let (start, end) = match range.as_deref().and_then(|value| value.split_once('-')) {
        Some((start, end)) => (
            start.parse::<u64>().unwrap_or(0),
            end.parse::<u64>().unwrap_or(offer.total - 1).min(offer.total - 1),
        ),
        None => (0, offer.total - 1),
    };
    if start > end {
        stream
            .write_all(b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await?;
        return Ok(());
    }
    let length = end - start + 1;
    let head = if range.is_some() {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n",
            offer.total
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
        )
    };
    stream.write_all(head.as_bytes()).await?;
    if method == "HEAD" {
        return Ok(());
    }
    send_body(&mut stream, offer, start, end + 1).await
}

async fn send_body(
    stream: &mut TcpStream,
    offer: &Offer,
    mut position: u64,
    end: u64,
) -> std::io::Result<()> {
    // The file may not exist for a moment after the download task starts.
    let mut file = loop {
        match tokio::fs::File::open(&offer.path).await {
            Ok(file) => break file,
            Err(_) if !offer.failed.load(Ordering::Acquire) => {
                tokio::time::sleep(Duration::from_millis(50)).await
            }
            Err(error) => return Err(error),
        }
    };
    file.seek(std::io::SeekFrom::Start(position)).await?;
    let mut chunk = vec![0u8; 256 * 1024];
    while position < end {
        let available = offer.done.load(Ordering::Acquire).min(end);
        if available <= position {
            if offer.failed.load(Ordering::Acquire) {
                // Closing early tells FFmpeg the data is incomplete.
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
            continue;
        }
        let wanted = ((available - position) as usize).min(chunk.len());
        file.read_exact(&mut chunk[..wanted]).await?;
        stream.write_all(&chunk[..wanted]).await?;
        position += wanted as u64;
    }
    stream.flush().await
}

/// A path for one downloaded stream inside `directory`.
pub fn part_path(directory: &Path, index: usize) -> PathBuf {
    directory.join(format!("Source {index}.part"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_resolver_header_lines() {
        let map = header_map("User-Agent: Test/1.0\r\nAccept-Language: en-us,en;q=0.5\r\nbad line\r\n");
        assert_eq!(map.get("user-agent").unwrap(), "Test/1.0");
        assert_eq!(map.len(), 2);
    }

    #[test]
    fn only_media_servers_may_redirect() {
        assert!(host_allowed("rr1---sn-abc.googlevideo.com"));
        assert!(!host_allowed("evilgooglevideo.com"));
        assert!(!host_allowed("127.0.0.1"));
    }

    #[tokio::test]
    async fn serves_ranges_of_a_growing_file_and_waits_for_the_rest() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("source.part");
        let data: Vec<u8> = (0..1_000_000u32).map(|n| (n % 251) as u8).collect();
        std::fs::write(&path, &data[..300_000]).unwrap();
        let done = Arc::new(AtomicU64::new(300_000));
        let failed = Arc::new(AtomicBool::new(false));
        let offer = Offer {
            path: path.clone(),
            total: data.len() as u64,
            done: done.clone(),
            failed: failed.clone(),
        };
        let (port, server) = serve("t0k3n".into(), vec![offer]).await.unwrap();
        // The rest of the file arrives while the request is waiting.
        let rest = data.clone();
        let writer = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            std::fs::write(&path, &rest).unwrap();
            done.store(rest.len() as u64, Ordering::Release);
        });
        let client = Client::builder().no_proxy().build().unwrap();
        let response = client
            .get(format!("http://127.0.0.1:{port}/t0k3n/0"))
            .header(RANGE, "bytes=250000-")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            response.headers().get(CONTENT_RANGE).unwrap(),
            "bytes 250000-999999/1000000"
        );
        assert_eq!(response.bytes().await.unwrap().as_ref(), &data[250_000..]);
        writer.await.unwrap();
        let wrong = client
            .get(format!("http://127.0.0.1:{port}/other/0"))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong.status(), StatusCode::NOT_FOUND);
        server.abort();
    }
}
