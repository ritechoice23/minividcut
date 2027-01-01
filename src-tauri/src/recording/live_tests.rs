//! Destinations, links and the stream itself. The stream tests send to FFmpeg listening on
//! this computer as an RTMP server, so nothing leaves the machine.
use super::super::stream::{judge, Health, Link, Reader, Relay, Stream, Tag, Verdict, FLV_HEADER};
use super::*;
use std::{
    process::{Child, Command, Stdio},
    sync::atomic::AtomicU64,
    time::Duration,
};

const KEY: &str = "live_123456789_AbCdEfGhIjKlMnOpQrStUvWxYz";

#[test]
fn a_pasted_link_is_taken_apart_or_explained() {
    let youtube = parse("  rtmps://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst \n").unwrap();
    assert_eq!((youtube.host.as_str(), youtube.key.as_str()), ("a.rtmp.youtube.com", "abcd-efgh-ijkl-mnop-qrst"));
    assert_eq!(youtube.link, "rtmps://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst");
    // Facebook puts a port in, and part of the key in a query.
    let facebook = parse("rtmps://live-api-s.facebook.com:443/rtmp/FB-123-0-Ab?s_bl=1&s_sc=2&s_sw=0").unwrap();
    assert_eq!((facebook.host.as_str(), facebook.key.as_str()), ("live-api-s.facebook.com", "FB-123-0-Ab?s_bl=1&s_sc=2&s_sw=0"));
    assert!(parse("RTMP://Live.Twitch.TV/app/live_1").is_ok());
    for (text, says) in [
        ("", "Paste a streaming link"),
        ("https://studio.youtube.com/channel/x/livestreaming", "web page"),
        ("srt://host?streamid=x", "no port"),
        ("srt://host:abc", "port"),
        ("srt://host:9000/path", "server and port only"),
        ("rist://u@host:9000", "user name"),
        ("live.twitch.tv/app/key", "rtmp://"),
        ("rtmp://live.twitch.tv/app/", "no stream key"),
        ("rtmp://live.twitch.tv/app", "no stream key"),
        ("rtmp://live.twitch.tv", "no stream key"),
        ("rtmp:///app/key", "no server name"),
        ("rtmp://host:port/app/key", "port"),
        ("rtmp://user:pw@host/app/key", "user name"),
        ("rtmp://host/app/my key", "no spaces"),
    ] {
        let error = parse(text).unwrap_err();
        assert!(error.contains(says), "{text:?} said {error:?}");
    }
}

#[test]
fn a_destination_is_named_after_its_service() {
    for (link, name) in [
        ("rtmp://a.rtmp.youtube.com/live2/k", "YouTube"),
        ("rtmp://live.twitch.tv/app/live_1", "Twitch"),
        ("rtmps://ingest.global-contribute.live-video.net/app/live_1_x", "Twitch"),
        ("rtmps://fa723fc1b171.global-contribute.live-video.net/app/sk_us-west_x", "Kick"),
        ("rtmps://live-api-s.facebook.com:443/rtmp/FB-1", "Facebook"),
        ("rtmp://push-rtmp-l11-va01.tiktokcdn.com/stage/stream-1", "TikTok"),
        ("rtmps://va.pscp.tv:443/x/key", "X"),
        ("rtmp://stream.example.org/live/key", "stream.example.org"),
    ] {
        let parsed = parse(link).unwrap();
        assert_eq!(platform(&parsed.host, &parsed.key), name, "{link}");
    }
}

#[test]
fn a_key_is_never_shown_and_never_leaks_through_a_message() {
    let parsed = parse(&format!("rtmp://live.twitch.tv/app/{KEY}")).unwrap();
    let masked = mask(&parsed);
    assert_eq!(masked, "live.twitch.tv · key ••••WxYz");
    assert!(!masked.contains(&KEY[..10]));
    assert_eq!(mask(&parse("rtmp://h/app/short").unwrap()), "h · key ••••");
    let message = format!("[out#0/flv] Error opening output rtmp://live.twitch.tv/app/{KEY}: I/O error\nrtmps://x.y:443/a/{KEY}?s=1 and 'rtmp://q/r/s'");
    let clean = scrub(&message);
    assert!(!clean.contains(KEY) && !clean.contains("live_123"), "{clean}");
    assert!(clean.contains("rtmp://live.twitch.tv/… I/O error") && clean.contains("rtmps://x.y/…") && clean.contains("'rtmp://q/…'"), "{clean}");
    assert_eq!(scrub("nothing to see"), "nothing to see");
}

#[test]
fn failures_are_said_once_or_tried_again() {
    let retry = |text: &str, live: bool| matches!(judge(text, live, "h"), Verdict::Retry(_));
    // A service that closes on a key it does not know: reached, then turned down before any byte.
    assert!(!retry("[out#0/flv] Error opening output rtmp://h/…: I/O error", false));
    // Nothing listening there.
    assert!(!retry("[rtmp] Cannot open connection tcp://h:1935\nError opening output rtmp://h/…: Error number -138 occurred", false));
    // A name that could not be looked up is usually the internet being down for now.
    assert!(retry("[rtmp] Cannot open connection tcp://h:1935\nError opening output rtmp://h/…: I/O error", false));
    assert!(!retry("TLS handshake failed", false));
    assert!(!retry("Server error: NetStream.Publish.BadName", true));
    // A working connection that went away, or stopped moving, is tried again.
    assert!(retry("av_interleaved_write_frame(): Broken pipe", true));
    assert!(retry("\nstalled", true));
    if let Verdict::GiveUp(message) = judge("Error opening output", false, "live.twitch.tv") {
        assert!(message.starts_with("live.twitch.tv turned the stream down"), "{message}");
    }
}

fn tag(kind: u8, time: u32, data: &[u8]) -> Tag {
    Tag { kind, time, data: data.to_vec() }
}

#[test]
fn flv_is_read_back_whole_however_it_arrives() {
    let tags = vec![
        tag(18, 0, b"\x02\x00\x0aonMetaData"),
        tag(9, 0, &[0x17, 0, 0, 0, 0, 1, 2]),
        tag(8, 0, &[0xaf, 0, 0x11, 0x90]),
        tag(9, 33, &[0x17, 1, 0, 0, 0, 9, 9, 9]),
        tag(8, 40, &[0xaf, 1, 5, 5]),
        tag(9, 0x0100_0010, &[0x27, 1, 0, 0, 0, 7]),
    ];
    let mut bytes = FLV_HEADER.to_vec();
    for tag in &tags {
        tag.write(tag.time, &mut bytes);
    }
    for chunk in [1, 3, 7, 64, bytes.len()] {
        let (mut reader, mut read) = (Reader::default(), Vec::new());
        for piece in bytes.chunks(chunk) {
            reader.feed(piece, |tag| read.push(tag));
        }
        assert_eq!(read, tags, "in pieces of {chunk}");
    }
    assert!(tags[3].keyframe() && !tags[5].keyframe() && !tags[1].keyframe());
}

fn health() -> Arc<Health> {
    Arc::new(Health { link: Mutex::new(Link::Connecting), kilobits: AtomicU64::new(0), dropped: AtomicU64::new(0) })
}

#[test]
fn a_destination_that_falls_behind_skips_ahead_and_the_others_never_notice() {
    let relay = Relay::default();
    relay.publish(tag(9, 0, &[0x17, 0, 1]));
    let (slow, quick) = (health(), health());
    let mut stuck = relay.join("stuck", slow.clone());
    let mut moving = relay.join("moving", quick.clone());
    let mut received = 0;
    for number in 0..1000u32 {
        // A keyframe every sixty pictures, as the encoder makes them.
        let first = if number % 60 == 0 { 0x17 } else { 0x27 };
        relay.publish(tag(9, number * 33, &[first, 1, 0]));
        while moving.try_recv().is_ok() {
            received += 1;
        }
    }
    assert_eq!(received, 1000, "the destination that kept up got everything");
    assert_eq!(quick.dropped.load(Relaxed), 0);
    let dropped = slow.dropped.load(Relaxed);
    assert!(dropped > 700, "{dropped}");
    // What it has waiting starts again on a keyframe after the gap, never mid-group.
    let waiting: Vec<_> = std::iter::from_fn(|| stuck.try_recv().ok()).collect();
    assert_eq!(waiting.len() as u64 + dropped, 1000);
    let gap = waiting.windows(2).position(|pair| pair[1].time - pair[0].time > 33);
    if let Some(at) = gap {
        assert!(waiting[at + 1].keyframe());
    }
    // The stream's description is kept apart for every new connection, not queued.
    assert_eq!(relay.headers().len(), 1);
    // A destination that went away is dropped from the relay without fuss.
    drop(stuck);
    relay.publish(tag(9, 99_999, &[0x17, 1, 0]));
    assert!(moving.try_recv().is_ok());
}

fn listing(folder: &tempfile::TempDir) -> Live {
    Live::new(folder.path().join("live.json"), Box::new(MemoryVault::default()))
}

#[test]
fn the_list_keeps_names_and_hints_and_the_keyring_keeps_the_links() {
    let folder = tempfile::tempdir().unwrap();
    let live = listing(&folder);
    live.add(&format!("rtmp://live.twitch.tv/app/{KEY}")).unwrap();
    live.add("rtmp://a.rtmp.youtube.com/live2/one-key-0000-1111").unwrap();
    live.add("rtmp://a.rtmp.youtube.com/live2/two-key-2222-3333").unwrap();
    assert!(live.add(&format!(" rtmp://live.twitch.tv/app/{KEY} ")).unwrap_err().contains("already in the list as Twitch"));
    let view = live.view();
    let names: Vec<_> = view.destinations.iter().map(|d| d.name.as_str()).collect();
    assert_eq!(names, ["Twitch", "YouTube", "YouTube 2"]);
    assert!(view.destinations.iter().all(|d| !d.on && d.state == "off"));
    let saved = std::fs::read_to_string(folder.path().join("live.json")).unwrap();
    for secret in [KEY, "one-key", "two-key", "live_123"] {
        assert!(!saved.contains(secret), "{secret} was written to the list");
    }
    assert!(!serde_json::to_string(&view).unwrap().contains(KEY));

    let id = view.destinations[1].id.clone();
    live.rename(&id, "  Main channel ").unwrap();
    assert!(live.rename(&id, "  ").is_err());
    live.toggle(&id, true).unwrap();
    // Read back as the app does after a restart.
    let again = Live::new(folder.path().join("live.json"), Box::new(MemoryVault::default()));
    let restored = &again.view().destinations[1];
    assert_eq!((restored.name.as_str(), restored.on), ("Main channel", true));
    live.remove(&id).unwrap();
    assert!(live.vault.load(&id).unwrap().is_none());
    assert_eq!(live.view().destinations.len(), 2);
    assert!(live.remove(&id).is_err());
}

#[test]
fn going_live_needs_a_destination_and_says_what_it_will_cost() {
    let folder = tempfile::tempdir().unwrap();
    let live = listing(&folder);
    assert!(live.start(false).unwrap_err().contains("at least one destination"));
    for n in 0..3 {
        live.add(&format!("rtmp://a.rtmp.youtube.com/live2/key-{n}")).unwrap();
    }
    for view in live.view().destinations {
        live.toggle(&view.id, true).unwrap();
    }
    // Three copies of a 6 Mbps stream and its sound: about 18 Mbps of upload.
    assert_eq!(live.view().needed, 3 * 6160);
    live.set_quality(Quality::Light).unwrap();
    assert_eq!(live.view().needed, 3 * 3160);
}

/// FFmpeg acting as an RTMP server on this computer, saving what it is sent.
pub(crate) struct Listener {
    child: Child,
    pub link: String,
    file: std::path::PathBuf,
}

impl Listener {
    pub fn open(folder: &std::path::Path, name: &str) -> Self {
        // A busy test machine can be slow to start FFmpeg, and a port picked here can be taken by
        // something else before FFmpeg binds it, so a server that exits is tried on a new port.
        for _ in 0..3 {
            let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let link = format!("rtmp://127.0.0.1:{port}/live/{name}-{KEY}");
            let file = folder.join(format!("{name}.flv"));
            let mut child = crate::video::command("ffmpeg")
                .args(["-nostdin", "-hide_banner", "-loglevel", "error", "-listen", "1", "-f", "flv", "-i", &link, "-c", "copy", "-y"])
                .arg(&file)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            // Wait until it holds the port. Connecting to find out would use up its one connection.
            let end = Instant::now() + Duration::from_secs(30);
            loop {
                if std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
                    return Self { child, link, file };
                }
                if child.try_wait().unwrap().is_some() || Instant::now() > end {
                    let _ = child.kill();
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        panic!("the test server did not start");
    }

    pub fn wait(mut self) -> std::path::PathBuf {
        let end = Instant::now() + Duration::from_secs(15);
        while self.child.try_wait().unwrap().is_none() {
            if Instant::now() > end {
                let _ = self.child.kill();
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        self.file.clone()
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

/// Seconds of video and whether there is sound, as FFprobe reads the file.
pub(crate) fn probe(file: &std::path::Path) -> (f64, bool) {
    let output = Command::new(crate::video::command("ffprobe").get_program())
        .args(["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "default=nw=1"])
        .arg(file)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&output.stdout);
    let duration = text.lines().find_map(|line| line.strip_prefix("duration=")?.parse().ok()).unwrap_or(0.0);
    (duration, text.contains("codec_type=audio") && text.contains("codec_type=video"))
}

/// Feeds a moving picture and a tone at real time for `seconds`, calling `during` each second.
fn feed(stream: &Stream, seconds: u32, mut during: impl FnMut(u32)) {
    let (width, height) = (stream.width, stream.height);
    let start = Instant::now();
    for number in 0..seconds * 30 {
        let mut frame = vec![128u8; width * height * 3 / 2];
        // Busy enough that the encoder has something to say, as a real scene does.
        let mut seed = u32::from(number as u16).wrapping_mul(2_654_435_761) | 1;
        frame[..width * height].iter_mut().for_each(|y| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            *y = (seed % 220 + 16) as u8;
        });
        let pcm: Vec<u8> = (0..1600).flat_map(|at| {
            let sample = ((f64::from(number * 1600 + at) * 440.0 * std::f64::consts::TAU / 48_000.0).sin() * 8000.0) as i16;
            [sample.to_le_bytes(), sample.to_le_bytes()].concat()
        }).collect();
        stream.push(Some(Arc::new(frame)), &pcm);
        if number % 30 == 29 {
            during(number / 30);
        }
        let due = start + Duration::from_millis(u64::from(number + 1) * 1000 / 30);
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
    }
}

fn link_of(health: &Health) -> Link {
    lock(&health.link).clone()
}

#[test]
fn a_stream_reaches_a_server_quickly_and_one_cut_destination_leaves_the_other_alone() {
    let folder = tempfile::tempdir().unwrap();
    let (kept, cut) = (Listener::open(folder.path(), "kept"), Listener::open(folder.path(), "cut"));
    let stream = Stream::start(640, 360, 30, 1000).unwrap();
    let started = Instant::now();
    let keep = stream.send("kept", kept.link.clone(), "127.0.0.1".into());
    let mut lose = Some(stream.send("cut", cut.link.clone(), "127.0.0.1".into()));
    let mut cut = Some(cut);
    let mut live_after = None;
    feed(&stream, 8, |second| {
        if live_after.is_none() && matches!(link_of(&keep), Link::Live(_)) {
            live_after = Some(started.elapsed());
        }
        if second == 3 {
            assert!(matches!(link_of(lose.as_ref().unwrap()), Link::Live(_)), "{:?}", link_of(lose.as_ref().unwrap()));
            // The server at the other end goes away mid-stream.
            drop(cut.take());
        }
    });
    let live_after = live_after.expect("the stream never went live");
    assert!(live_after < Duration::from_secs(5), "took {live_after:?} to go live");
    let lost = link_of(lose.take().as_ref().unwrap());
    // It worked before, so a server that is gone now is a connection to wait for, not a wrong link.
    assert!(matches!(lost, Link::Retrying { .. } | Link::Connecting), "{lost:?}");
    assert!(matches!(link_of(&keep), Link::Live(_)), "{:?}", link_of(&keep));
    assert_eq!(keep.dropped.load(Relaxed), 0);
    assert_eq!(stream.failure(), None);
    stream.unsend("kept");
    stream.stop();
    let file = kept.wait();
    let (seconds, both) = probe(&file);
    assert!(both, "the server did not get picture and sound");
    assert!(seconds > 6.0, "the destination that was not cut got only {seconds:.1} s of 8");
}

#[test]
fn a_destination_turned_off_and_on_again_starts_cleanly_on_a_keyframe() {
    let folder = tempfile::tempdir().unwrap();
    let first = Listener::open(folder.path(), "first");
    let stream = Stream::start(640, 360, 30, 1000).unwrap();
    // Joins half-way through a group of pictures, after the encoder has been going for a while.
    feed(&stream, 1, |_| {});
    let health = stream.send("one", first.link.clone(), "127.0.0.1".into());
    feed(&stream, 4, |_| {});
    assert!(matches!(link_of(&health), Link::Live(_)), "{:?}", link_of(&health));
    stream.unsend("one");
    let file = first.wait();
    let (seconds, both) = probe(&file);
    assert!(both && seconds > 1.5, "{seconds}");
    // A file that starts on a keyframe decodes from its very first picture without complaint.
    let output = Command::new(crate::video::command("ffmpeg").get_program())
        .args(["-v", "error", "-i"]).arg(&file).args(["-f", "null", "-"]).output().unwrap();
    assert!(String::from_utf8_lossy(&output.stderr).trim().is_empty(), "{}", String::from_utf8_lossy(&output.stderr));
    stream.stop();
}

#[test]
fn a_server_that_is_not_there_is_said_in_words_without_the_key() {
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let stream = Stream::start(640, 360, 30, 1000).unwrap();
    let health = stream.send("gone", format!("rtmp://127.0.0.1:{port}/live/{KEY}"), "127.0.0.1".into());
    let end = Instant::now() + Duration::from_secs(20);
    let mut seen = Link::Connecting;
    feed(&stream, 20, |_| {
        if Instant::now() < end && !matches!(seen, Link::Failed(_)) {
            seen = link_of(&health);
        }
    });
    let Link::Failed(message) = seen else { panic!("still {seen:?}") };
    assert!(message.contains("Could not connect to 127.0.0.1"), "{message}");
    assert!(!message.contains(KEY));
    stream.stop();
}

#[test]
fn a_server_that_takes_the_connection_but_never_answers_is_tried_again() {
    // Takes every connection and reads nothing, as a service that hangs does. Nobody accepts: the
    // system completes the connection by itself, and goes on doing so for as long as this is open.
    let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = silent.local_addr().unwrap().port();
    let stream = Stream::start(640, 360, 30, 1000).unwrap();
    let health = stream.send("hung", format!("rtmp://127.0.0.1:{port}/live/{KEY}"), "127.0.0.1".into());
    // The first wait before trying again lasts a second, so it is looked for far more often.
    let watch = std::thread::spawn(move || {
        let end = Instant::now() + Duration::from_secs(10);
        while Instant::now() < end && matches!(link_of(&health), Link::Connecting) {
            std::thread::sleep(Duration::from_millis(20));
        }
        link_of(&health)
    });
    feed(&stream, 10, |_| {});
    let seen = watch.join().unwrap();
    assert!(matches!(seen, Link::Retrying { .. }), "still {seen:?}");
    stream.unsend("hung");
    stream.stop();
    drop(silent);
}

#[test]
fn a_take_twice_the_size_is_shrunk_for_the_stream_instead_of_drawn_again() {
    use recording_picture::shrink::shrink;
    let (width, height) = (8, 4);
    // Luma rises along each row; colour pairs are (10, 200) on the left half and (50, 100) on the right.
    let mut big: Vec<u8> = (0..height).flat_map(|_| (0..width).map(|x| (x * 10) as u8)).collect();
    big.extend((0..height / 2).flat_map(|_| (0..width / 2).flat_map(|pair| if pair < 2 { [10, 200] } else { [50, 100] })));
    let mut small = vec![0; 4 * 2 * 3 / 2];
    assert!(shrink(&big, width, height, &mut small, 4, 2));
    assert_eq!(&small[..8], &[5, 25, 45, 65, 5, 25, 45, 65]);
    assert_eq!(&small[8..], &[10, 200, 50, 100]);
    // Not a whole multiple, or not the same shape: it says so and the stream draws its own.
    assert!(!shrink(&big, width, height, &mut small, 6, 3));
    assert!(!shrink(&big, width, height, &mut [0; 12], 4, 4));
    // Four times smaller, as 8K is of 1080p, by the general path, against the quick one done twice.
    let (width, height) = (32, 16);
    let mut seed = 7u32;
    let big: Vec<u8> = (0..width * height * 3 / 2).map(|_| { seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345); (seed >> 16) as u8 }).collect();
    let mut quarter = vec![0; 8 * 4 * 3 / 2];
    assert!(shrink(&big, width, height, &mut quarter, 8, 4));
    let mut half = vec![0; 16 * 8 * 3 / 2];
    assert!(shrink(&big, width, height, &mut half, 16, 8));
    let mut twice = vec![0; 8 * 4 * 3 / 2];
    assert!(shrink(&half, 16, 8, &mut twice, 8, 4));
    assert!(quarter.iter().zip(&twice).all(|(a, b)| a.abs_diff(*b) <= 1), "{quarter:?} {twice:?}");
}

#[test]
fn srt_and_rist_links_are_taken_in_and_sent_as_transport_streams() {
    let srt = parse("srt://Ingest.Example.com:9000?streamid=abc&passphrase=secretsecret").unwrap();
    assert_eq!((srt.host.as_str(), srt.protocol), ("ingest.example.com", "srt"));
    assert_eq!(srt.key, "streamid=abc&passphrase=secretsecret");
    assert_eq!(container(&srt.link), "mpegts");
    assert_eq!(mask(&srt), "ingest.example.com · SRT · protected");
    assert!(!mask(&srt).contains("secret"));
    let rist = parse("rist://10.0.0.5:8000").unwrap();
    assert_eq!(rist.protocol, "rist");
    assert_eq!(mask(&rist), "10.0.0.5 · RIST");
    assert_eq!(container("rtmps://a.b/live/key"), "flv");
    let scrubbed = scrub("failed to open srt://h.example:9000?passphrase=secretsecret now");
    assert!(!scrubbed.contains("secretsecret"), "{scrubbed}");
}

/// A YouTube that hands out a local server's link and remembers what it was asked.
#[derive(Default)]
struct Pretend {
    links: Mutex<Vec<String>>,
    refuse: Option<String>,
    slow: Duration,
    opened: Mutex<Vec<(String, String)>>,
    closed: Mutex<Vec<(String, String)>>,
}

impl Broadcaster for Pretend {
    fn open(&self, channel: &str, details: &Details) -> Result<Opened, String> {
        std::thread::sleep(self.slow);
        if let Some(reason) = &self.refuse {
            return Err(reason.clone());
        }
        let mut opened = lock(&self.opened);
        opened.push((channel.into(), details.title.clone()));
        let broadcast = format!("cast{}", opened.len());
        let link = lock(&self.links).pop().unwrap_or_else(|| "rtmp://127.0.0.1:9/live/none".into());
        Ok(Opened { link, watch: format!("https://youtu.be/{broadcast}"), broadcast })
    }
    fn close(self: Arc<Self>, channel: String, broadcast: String) {
        lock(&self.closed).push((channel, broadcast));
    }
}

fn service() -> Details {
    Details { title: " Sunday service ".into(), description: String::new(), privacy: Privacy::Unlisted, made_for_kids: false }
}

fn channel(number: u32) -> (String, String) {
    (format!("UC{number}"), format!("Channel {number}"))
}

#[test]
fn channels_are_listed_with_what_viewers_will_see_and_kept_without_a_link() {
    let folder = tempfile::tempdir().unwrap();
    let live = listing(&folder);
    for (title, says) in [("  ", "title"), ("a <b>", "< or >"), (&"x".repeat(101) as &str, "100 characters")] {
        assert!(live.add_channels(&[channel(1)], Details { title: title.into(), ..service() }).unwrap_err().contains(says));
    }
    assert!(live.add_channels(&[], service()).is_err());
    live.add_channels(&[channel(1), channel(2)], service()).unwrap();
    assert!(live.add_channels(&[channel(3), channel(1)], service()).unwrap_err().contains("Channel 1 is already"));
    let again = listing(&folder).view();
    assert_eq!(again.destinations.len(), 2, "a refused batch adds nothing");
    let first = &again.destinations[0];
    assert_eq!((first.name.as_str(), first.masked.as_str(), first.on), ("Channel 1", "Unlisted · Sunday service", true));
    assert_eq!(first.channel.as_deref(), Some("UC1"));
    live.set_details(&first.id, Details { title: "Evening".into(), privacy: Privacy::Private, ..service() }).unwrap();
    assert_eq!(live.view().destinations[0].masked, "Private · Evening");
    // A list saved before channels could be added still opens.
    std::fs::write(folder.path().join("live.json"), r#"{"quality":"full","destinations":[{"id":"0123456789abcdef","name":"Twitch","host":"h","masked":"h","on":true}]}"#).unwrap();
    let old = listing(&folder).view();
    assert!(old.destinations[0].channel.is_none() && old.destinations[0].on);
}

#[test]
fn a_channel_goes_live_on_a_fresh_broadcast_that_ends_with_the_stream() {
    let folder = tempfile::tempdir().unwrap();
    let server = Listener::open(folder.path(), "channel");
    let youtube = Arc::new(Pretend { links: Mutex::new(vec![server.link.clone()]), ..Default::default() });
    let live = listing(&folder);
    live.attach_youtube(youtube.clone());
    live.add_channels(&[channel(1)], service()).unwrap();
    live.set_quality(Quality::Light).unwrap();
    live.start(false).unwrap();
    feed(&live.stream().unwrap(), 4, |_| {});
    let view = live.view();
    let row = &view.destinations[0];
    assert_eq!((row.state, row.watch.as_deref()), ("live", Some("https://youtu.be/cast1")), "{:?}", row.message);
    assert!(live.uses_channel("UC1") && !live.uses_channel("UC2"));
    assert!(live.set_details(&row.id, service()).is_err(), "what is live is not changed here");
    assert!(!serde_json::to_string(&view).unwrap().contains(KEY));
    live.end();
    assert_eq!(*lock(&youtube.opened), [("UC1".to_string(), "Sunday service".to_string())]);
    assert_eq!(*lock(&youtube.closed), [("UC1".to_string(), "cast1".to_string())]);
    assert!(!live.uses_channel("UC1") && live.view().destinations[0].watch.is_none());
    assert!(probe(&server.wait()).1);
}

#[test]
fn a_channel_youtube_turns_down_says_why_and_the_others_still_go_live() {
    let folder = tempfile::tempdir().unwrap();
    let live = listing(&folder);
    live.attach_youtube(Arc::new(Pretend { refuse: Some("Live streaming is not turned on.".into()), ..Default::default() }));
    live.add_channels(&[channel(1)], service()).unwrap();
    assert_eq!(live.start(false).unwrap_err(), "Live streaming is not turned on.");
    assert!(!live.busy());
    assert_eq!(live.view().destinations[0].message.as_deref(), Some("Live streaming is not turned on."));

    let server = Listener::open(folder.path(), "other");
    live.add(&server.link).unwrap();
    let id = live.view().destinations[1].id.clone();
    live.toggle(&id, true).unwrap();
    live.start(false).unwrap();
    assert!(live.busy());
    let view = live.view();
    assert_eq!((view.destinations[0].state, view.destinations[1].state), ("failed", "connecting"));
    live.end();
}

#[test]
fn a_channel_can_join_leave_and_be_dropped_while_it_is_being_opened() {
    let folder = tempfile::tempdir().unwrap();
    let youtube = Arc::new(Pretend { slow: Duration::from_millis(400), ..Default::default() });
    let live = Arc::new(listing(&folder));
    live.attach_youtube(youtube.clone());
    let server = Listener::open(folder.path(), "base");
    live.add(&server.link).unwrap();
    let base = live.view().destinations[0].id.clone();
    live.toggle(&base, true).unwrap();
    live.start(false).unwrap();
    live.add_channels(&[channel(1)], service()).unwrap();
    let row = live.view().destinations[1].clone();
    assert!(!row.on, "a channel added while live waits to be switched on");

    live.toggle(&row.id, true).unwrap();
    assert!(live.view().destinations[1].watch.is_some());
    live.toggle(&row.id, false).unwrap();
    assert_eq!(lock(&youtube.closed).len(), 1);
    assert!(live.busy(), "the other destination goes on");

    // Everything ends while YouTube is still answering: the broadcast it hands over is closed.
    let (joining, id) = (live.clone(), row.id.clone());
    let asked = std::thread::spawn(move || joining.toggle(&id, true));
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(live.view().destinations[1].state, "connecting");
    assert!(live.remove(&row.id).is_err());
    live.end();
    asked.join().unwrap().unwrap();
    assert_eq!((lock(&youtube.opened).len(), lock(&youtube.closed).len()), (2, 2));
    assert!(!live.busy() && !live.uses_channel("UC1"));

    // End pressed while Go live is still opening the channel.
    live.toggle(&base, false).unwrap();
    let starting = live.clone();
    let asked = std::thread::spawn(move || starting.start(false));
    while lock(&live.inner).opening.is_empty() {
        std::thread::sleep(Duration::from_millis(5));
    }
    live.end();
    asked.join().unwrap().unwrap();
    assert!(!live.busy());
    assert_eq!((lock(&youtube.opened).len(), lock(&youtube.closed).len()), (3, 3), "nothing is left open");
}
