//! Sends a video to a channel once, whatever happened to earlier tries at the same file.
//!
//! An upload can arrive while its answer is lost: the connection drops on the last piece, or the
//! app is closed. So before a file that was sent before goes again, YouTube is asked: first at the
//! earlier upload's own address, and when that no longer works, by looking for the video on the
//! channel. If neither can be asked, nothing is sent.

use super::{
    api::{uploads_suffix, Broker, Failure},
    sessions::Attempt,
    upload::{parse_utc, AccessTokens, Asked, Metadata, Uploaded, Uploader, VideoFile},
};
use serde_json::Value;
use std::sync::atomic::AtomicBool;

/// Clocks differ, so a video may seem to have arrived a little before it was sent.
const SLACK: i64 = 10 * 60;
/// A video that has just arrived can take a moment to be listed.
const LOOKS: u32 = 3;
/// How many pages of 50 are read, newest first, before giving up on finding it.
const PAGES: usize = 10;
pub(super) const PARTS: &str = "snippet,status,fileDetails";

/// The size of the file a video was made from. Only its owner is told.
pub(super) fn size_of(video: &Value) -> Option<u64> {
    let size = &video["fileDetails"]["fileSize"];
    size.as_u64().or_else(|| size.as_str()?.parse().ok())
}

/// When it was uploaded, or went public if that was later.
pub(super) fn uploaded_at(video: &Value) -> Option<i64> {
    parse_utc(video["snippet"]["publishedAt"].as_str()?)
}

pub struct Job<'a> {
    pub broker: &'a Broker,
    pub channel: &'a str,
    /// Videos of this channel known to be other clips, which may share a title with this one.
    pub known: &'a [String],
    pub uploader: &'a Uploader,
}

impl Job<'_> {
    #[allow(clippy::too_many_arguments)]
    pub async fn send(
        &self,
        tokens: &impl AccessTokens,
        file: &VideoFile,
        metadata: &Metadata,
        cancel: &AtomicBool,
        earlier: Option<Attempt>,
        remember: impl Fn(&str) + Send + Sync,
        progress: impl Fn(u64, u64) + Send + Sync,
    ) -> Result<Uploaded, Failure> {
        let mut begun = super::unix_now() as i64;
        let mut saved = None;
        if let Some(earlier) = earlier {
            if let Some(video_id) = earlier.video {
                return Ok(Uploaded { video_id });
            }
            begun = earlier.begun as i64;
            let answer = if earlier.fresh { self.uploader.ask(tokens, &earlier.session, file, cancel).await? } else { Asked::Gone };
            match answer {
                Asked::Arrived(video) => return Ok(video),
                // It goes on with the details it began with, so only when they are still wanted.
                // One that has every byte will become a video whatever is done now.
                Asked::Waiting(have) if earlier.details == metadata.fingerprint() || have >= file.len => saved = Some(earlier.session),
                // Without the rest of its bytes the earlier one never becomes a video.
                Asked::Waiting(_) => {}
                Asked::Gone => {
                    if let Some(video) = self.look(tokens, file, metadata, begun).await? {
                        return Ok(video);
                    }
                }
            }
        }
        match self.uploader.upload(tokens, file, metadata, cancel, saved, &remember, &progress).await {
            Err(Failure::Gone) => {}
            settled => return settled,
        }
        if let Some(video) = self.look(tokens, file, metadata, begun).await? {
            return Ok(video);
        }
        self.uploader.upload(tokens, file, metadata, cancel, None, &remember, &progress).await
    }

    /// Looks for this file on the channel. An error means nobody could tell.
    async fn look(&self, tokens: &impl AccessTokens, file: &VideoFile, metadata: &Metadata, begun: i64) -> Result<Option<Uploaded>, Failure> {
        for round in 0..LOOKS {
            if round > 0 {
                self.uploader.pause(round - 1).await;
            }
            if let Some(video_id) = self.find(&tokens.token().await?, file.total(), metadata.title.trim(), begun - SLACK).await? {
                return Ok(Some(Uploaded { video_id }));
            }
        }
        Ok(None)
    }

    async fn find(&self, access: &str, size: Option<u64>, title: &str, since: i64) -> Result<Option<String>, Failure> {
        let Some(rest) = uploads_suffix(self.channel) else { return Ok(None) };
        let mut page = String::new();
        for _ in 0..PAGES {
            let (ids, next) = self.broker.upload_ids(access, rest, &page).await?;
            if ids.is_empty() {
                return Ok(None);
            }
            let videos = match self.broker.videos(access, PARTS, &ids).await {
                // Sizes are an extra. Without them the title and the time decide.
                Err(Failure::Failed(_) | Failure::Reconnect) => self.broker.videos(access, "snippet,status", &ids).await?,
                read => read?,
            };
            let recent = |video: &&Value| uploaded_at(video).is_some_and(|at| at >= since);
            let ours = videos.iter().filter(recent).find(|video| {
                let refused = matches!(video["status"]["uploadStatus"].as_str(), Some("deleted" | "failed" | "rejected"));
                let known = video["id"].as_str().is_none_or(|id| self.known.iter().any(|known| known == id));
                let size = size_of(video).zip(size).is_none_or(|(theirs, ours)| theirs == ours);
                !refused && !known && size && video["snippet"]["title"].as_str().is_some_and(|theirs| theirs.trim() == title)
            });
            if let Some(id) = ours.and_then(|video| video["id"].as_str()) {
                return Ok(Some(id.into()));
            }
            match next {
                // Newest first: once a whole page is too old, so is the rest.
                Some(next) if videos.iter().any(|video| recent(&video)) => page = next,
                _ => return Ok(None),
            }
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::youtube::{
        api::{api_client, upload_client, Endpoints},
        store::MemoryVault,
        testing::{serve, Request, Response, Server},
        unix_now,
        upload::Privacy,
    };
    use std::{
        sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex},
        time::Duration,
    };

    struct Fixed;
    impl AccessTokens for Fixed {
        async fn token(&self) -> Result<String, Failure> {
            Ok("tok".into())
        }
    }

    fn details(title: &str, publish_at: Option<&str>) -> Metadata {
        Metadata { title: title.into(), description: String::new(), tags: vec![], privacy: Privacy::Private, made_for_kids: false, publish_at: publish_at.map(Into::into) }
    }

    /// A YouTube whose earlier address answers with `earlier`, and whose channel holds `videos`.
    fn youtube(earlier: (u16, &'static str, &'static str), videos: String, listing: u16) -> Server {
        let base = Arc::new(Mutex::new(String::new()));
        let (shared, received) = (base.clone(), AtomicU64::new(0));
        let server = serve(move |request: &Request| {
            if request.method == "POST" {
                return Response::new(200, "").header("Location", &format!("{}/session/new", shared.lock().unwrap()));
            }
            if request.target.contains("/session/earlier") {
                let (status, body, range) = earlier;
                let answer = Response::new(status, body);
                return if range.is_empty() { answer } else { answer.header("Range", range) };
            }
            if request.target.contains("/playlistItems") {
                return Response::new(listing, r#"{"items":[{"contentDetails":{"videoId":"a"}}]}"#);
            }
            if request.target.contains("/videos?") {
                return Response::new(200, &videos);
            }
            received.fetch_add(request.body.len() as u64, Ordering::SeqCst);
            if received.load(Ordering::SeqCst) >= 10 { Response::new(200, r#"{"id":"again"}"#) } else { Response::new(308, "") }
        });
        *base.lock().unwrap() = server.url.clone();
        server
    }

    fn on_channel(id: &str, title: &str, size: &str, at: &str) -> String {
        format!(r#"{{"items":[{{"id":"{id}","snippet":{{"title":"{title}","publishedAt":"{at}"}},"fileDetails":{{{size}}},"status":{{"uploadStatus":"uploaded"}}}}]}}"#)
    }

    /// Sends a 10-byte file that was sent before, and says what happened and how often a new upload began.
    async fn second_try(server: &Server, fresh: bool, before: &Metadata, now: &Metadata, known: &[String]) -> (Result<String, Failure>, usize) {
        let broker = Broker::new(
            api_client(false).unwrap(),
            upload_client(false).unwrap(),
            Endpoints { token: String::new(), revoke: String::new(), api: server.url.clone(), upload: String::new() },
            None,
            Arc::new(MemoryVault::default()),
        );
        let mut uploader = Uploader::new(upload_client(false).unwrap(), format!("{}/upload", server.url));
        (uploader.backoff, uploader.retries) = (Duration::ZERO, 2);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("clip.mp4");
        std::fs::write(&path, [7; 10]).unwrap();
        let earlier = Attempt { session: format!("{}/session/earlier", server.url), details: before.fingerprint(), begun: unix_now() - 3600, fresh, video: None };
        let job = Job { broker: &broker, channel: "UCabc123", known, uploader: &uploader };
        let sent = job.send(&Fixed, &VideoFile::open(&path).unwrap(), now, &AtomicBool::new(false), Some(earlier), |_| {}, |_, _| {}).await;
        (sent.map(|video| video.video_id), server.logged().iter().filter(|request| request.method == "POST").count())
    }

    const TIME: &str = "2099-01-01T00:00:00Z";
    const ARRIVED: (u16, &str, &str) = (200, r#"{"id":"first"}"#, "");
    const EXPIRED: (u16, &str, &str) = (404, "", "");

    #[tokio::test(flavor = "current_thread")]
    async fn a_video_that_arrived_is_not_sent_again_after_its_schedule_or_title_changed() {
        let server = youtube(ARRIVED, String::new(), 200);
        let moved = second_try(&server, true, &details("Clip", Some("2030-01-01T09:00:00Z")), &details("Clip", Some("2030-01-02T09:00:00Z")), &[]).await;
        assert_eq!(moved, (Ok("first".into()), 0));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_video_that_arrived_is_found_on_the_channel_when_its_upload_address_is_gone() {
        for fresh in [true, false] {
            // With its size, and with a YouTube that does not tell it.
            for size in [r#""fileSize":"10""#, ""] {
                let server = youtube(EXPIRED, on_channel("first", "Clip", size, TIME), 200);
                assert_eq!(second_try(&server, fresh, &details("Clip", None), &details(" Clip ", None), &[]).await, (Ok("first".into()), 0));
            }
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_video_that_never_arrived_is_sent_even_when_the_channel_has_ones_like_it() {
        let others = [
            (on_channel("first", "Another clip", r#""fileSize":"10""#, TIME), vec![]),
            (on_channel("first", "Clip", r#""fileSize":"11""#, TIME), vec![]),
            (on_channel("first", "Clip", r#""fileSize":"10""#, "2020-01-01T00:00:00Z"), vec![]),
            // Another clip of the same name, which this computer remembers sending.
            (on_channel("first", "Clip", "", TIME), vec!["first".to_owned()]),
        ];
        for (videos, known) in others {
            let server = youtube(EXPIRED, videos, 200);
            assert_eq!(second_try(&server, true, &details("Clip", None), &details("Clip", None), &known).await, (Ok("again".into()), 1));
        }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn nothing_is_sent_while_nobody_can_tell_whether_it_arrived() {
        let hidden = youtube(EXPIRED, String::new(), 500);
        let (outcome, posts) = second_try(&hidden, true, &details("Clip", None), &details("Clip", None), &[]).await;
        assert!(outcome.is_err() && posts == 0, "{outcome:?}");
        let silent = youtube((503, "", ""), String::new(), 200);
        let (outcome, posts) = second_try(&silent, true, &details("Clip", None), &details("Clip", None), &[]).await;
        assert!(matches!(outcome, Err(Failure::Offline(_))) && posts == 0, "{outcome:?}");
        // YouTube has it but does not name it.
        let unnamed = youtube((200, "{}", ""), String::new(), 200);
        let (outcome, posts) = second_try(&unnamed, true, &details("Clip", None), &details("Clip", None), &[]).await;
        assert!(outcome.is_err() && posts == 0, "{outcome:?}");
    }

    #[tokio::test(flavor = "current_thread")]
    async fn half_an_upload_starts_over_with_new_details_and_a_refused_one_starts_over_too() {
        let half = youtube((308, "", "bytes=0-4"), String::new(), 200);
        assert_eq!(second_try(&half, true, &details("Old", None), &details("New", None), &[]).await, (Ok("again".into()), 1));
        assert!(!half.logged().iter().any(|request| request.target.contains("/session/earlier") && !request.body.is_empty()));
        let refused = youtube((400, "{}", ""), r#"{"items":[]}"#.into(), 200);
        assert_eq!(second_try(&refused, true, &details("Clip", None), &details("Clip", None), &[]).await, (Ok("again".into()), 1));
    }
}
