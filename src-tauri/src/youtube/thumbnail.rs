//! The picture shown for a video. It is kept in the app's own folder until the video has
//! arrived, because an upload can go on after a restart, and is deleted once YouTube has it.
//! A refusal never touches the video, which is already there.

use super::{
    api::{classify_error, Broker, Failure},
    data_dir, oauth, valid_channel_id, YouTubeState,
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, State};

type Result<T> = std::result::Result<T, String>;

const NETWORK: &str = "Could not reach YouTube. Check your connection and try again.";
const FOLDER: &str = "post-thumbnails";
const MOST_BYTES: usize = 2_000_000;
/// Pictures of posts that were given up.
const KEEP: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const GONE: &str = "The thumbnail is no longer there. Add it in YouTube Studio.";

fn picture_type(data: &[u8]) -> Option<(&'static str, &'static str)> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("png", "image/png"))
    } else if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(("jpg", "image/jpeg"))
    } else {
        None
    }
}

fn keep(folder: &Path, name: &str, data: &[u8]) -> Result<String> {
    let (ending, _) = picture_type(data).filter(|_| data.len() <= MOST_BYTES).ok_or("The thumbnail has to be a PNG or JPG under 2 MB.")?;
    fs::create_dir_all(folder).map_err(|_| "Could not keep the thumbnail.".to_string())?;
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let old = entry.metadata().ok().filter(fs::Metadata::is_file).and_then(|info| info.modified().ok());
        if old.and_then(|time| SystemTime::now().duration_since(time).ok()).is_some_and(|age| age >= KEEP) {
            let _ = fs::remove_file(entry.path());
        }
    }
    let file = format!("{name}.{ending}");
    fs::write(folder.join(&file), data).map_err(|_| "Could not keep the thumbnail.".to_string())?;
    Ok(file)
}

/// Only names made by `keep` lead to a file, so nothing else on the computer can be sent.
fn kept(folder: &Path, file: &str) -> Result<PathBuf> {
    let (name, ending) = file.split_once('.').ok_or(GONE)?;
    let plain = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let path = folder.join(file);
    (plain && matches!(ending, "png" | "jpg") && path.is_file()).then_some(path).ok_or_else(|| GONE.into())
}

pub(super) async fn send(broker: &Broker, channel: &str, video: &str, data: Vec<u8>) -> std::result::Result<(), Failure> {
    let (_, kind) = picture_type(&data).ok_or_else(|| Failure::Failed(GONE.into()))?;
    let address = format!("{}/thumbnails/set?videoId={video}&uploadType=media", broker.endpoints.upload.trim_end_matches("/videos"));
    let access = broker.access_token(channel).await?;
    let response = broker.upload_client.post(address).bearer_auth(access).header("Content-Type", kind).body(data).send().await.map_err(|_| Failure::Offline(NETWORK))?;
    let status = response.status().as_u16();
    if (200..300).contains(&status) {
        return Ok(());
    }
    let body = response.bytes().await.map_err(|_| Failure::Offline(NETWORK))?;
    Err(match (status, classify_error(status, &body)) {
        (401, _) => {
            broker.forget(channel);
            Failure::Reconnect
        }
        (429, _) => Failure::Failed("YouTube has had too many thumbnails from this channel for now. Try again later.".into()),
        (403, Failure::Quota) => Failure::Failed("YouTube’s daily limit for MiniVidCut has been reached. Try the thumbnail again tomorrow.".into()),
        (403, _) => Failure::Failed("YouTube did not accept the thumbnail. The channel may have to be verified by phone first, at youtube.com/verify.".into()),
        (404, _) => Failure::Failed("YouTube could not find the video for this thumbnail.".into()),
        (_, other) => other,
    })
}

#[tauri::command]
pub async fn youtube_keep_thumbnail(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("The thumbnail could not be read.".into());
    };
    let (folder, name, data) = (data_dir(&app)?.join(FOLDER), oauth::random_token(12)?, data.clone());
    super::background(move || keep(&folder, &name, &data)).await
}

/// Gives a video that was uploaded its thumbnail.
#[tauri::command]
pub async fn youtube_set_thumbnail(app: AppHandle, state: State<'_, YouTubeState>, channel_id: String, video_id: String, file: String) -> Result<()> {
    if !valid_channel_id(&channel_id) || video_id.is_empty() || video_id.len() > 20 || !video_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("That video isn’t on a connected channel.".into());
    }
    let path = kept(&data_dir(&app)?.join(FOLDER), &file)?;
    let data = fs::read(&path).map_err(|_| GONE.to_string())?;
    let broker = state.broker.clone();
    send(&broker, &channel_id, &video_id, data).await.map_err(Failure::upload_message)?;
    let _ = fs::remove_file(path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::{
        api::{api_client, upload_client, Endpoints},
        store::MemoryVault,
        testing::{serve, Response},
    };
    use std::sync::Arc;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    #[test]
    fn only_small_pictures_are_kept_and_only_they_can_be_sent() {
        let data = tempfile::tempdir().unwrap();
        let folder = data.path().join(FOLDER);
        let file = keep(&folder, "abc", PNG).unwrap();
        assert_eq!(file, "abc.png");
        assert!(kept(&folder, &file).is_ok());
        assert!(keep(&folder, "b", b"not a picture").is_err());
        assert!(keep(&folder, "c", &[PNG, &vec![0; MOST_BYTES]].concat()).is_err());
        fs::write(data.path().join("secret.png"), PNG).unwrap();
        for wanted in ["../secret.png", "..\\secret.png", "secret.png", "abc.txt", "", ".png"] {
            assert!(kept(&folder, wanted).is_err(), "{wanted}");
        }
    }

    fn answer(status: u16, body: &'static str) -> (std::result::Result<(), Failure>, Vec<crate::youtube::testing::Request>) {
        let server = serve(move |_| Response::new(status, body));
        let broker = Broker::new(
            api_client(false).unwrap(),
            upload_client(false).unwrap(),
            Endpoints { token: String::new(), revoke: String::new(), api: server.url.clone(), upload: format!("{}/upload/youtube/v3/videos", server.url) },
            None,
            Arc::new(MemoryVault::default()),
        );
        broker.remember("UCabc", "access", Duration::from_secs(3600));
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        (runtime.block_on(send(&broker, "UCabc", "video-1", PNG.to_vec())), server.logged())
    }

    #[test]
    fn the_picture_is_sent_whole_to_its_video() {
        let (sent, requests) = answer(200, "{}");
        assert_eq!(sent, Ok(()));
        assert_eq!(requests.len(), 1);
        assert_eq!((requests[0].method.as_str(), requests[0].target.as_str()), ("POST", "/upload/youtube/v3/thumbnails/set?videoId=video-1&uploadType=media"));
        assert_eq!((requests[0].header("authorization"), requests[0].header("content-type")), ("Bearer access", "image/png"));
        assert_eq!(requests[0].body, PNG);
    }

    #[test]
    fn a_refusal_says_what_to_do() {
        let text = |status, body| match answer(status, body).0 {
            Err(Failure::Failed(text)) => text,
            other => panic!("{other:?}"),
        };
        assert!(text(403, r#"{"error":{"errors":[{"reason":"forbidden"}],"message":"no"}}"#).contains("verified by phone"));
        assert!(text(403, r#"{"error":{"errors":[{"reason":"quotaExceeded"}]}}"#).contains("daily limit"));
        assert!(text(429, "{}").contains("too many thumbnails"));
        assert_eq!(answer(401, "{}").0, Err(Failure::Reconnect));
    }
}
