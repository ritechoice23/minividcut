//! Going live: the places a stream is sent to, and the one stream that goes to all of them.
//!
//! A destination is a single pasted link: `rtmp://` or `rtmps://` with the stream key at the
//! end, or `srt://` or `rist://` with the port and any passphrase or stream id in its query. The link is a secret, because anyone holding it can broadcast to that channel, so it
//! lives in the system keyring and nowhere else. The list beside it holds only what the panel
//! shows: a name, the host, and a masked hint of the key.
use super::{
    feed::lock,
    stream::{Health, Link, Stream},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{atomic::Ordering::Relaxed, Arc, Mutex, OnceLock},
    time::Instant,
};

/// The longest link accepted. Real ones are well under 300 characters.
const LONGEST: usize = 2048;
/// More destinations than this is more upload than a home connection has.
const MOST: usize = 8;

/// A pasted link taken apart. `key` is the secret part and is never shown.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Parsed {
    pub link: String,
    pub host: String,
    pub key: String,
    /// `rtmp` (which includes rtmps), `srt` or `rist`.
    pub protocol: &'static str,
}

/// The container FFmpeg sends a link in: FLV for RTMP, MPEG-TS for SRT and RIST.
pub(super) fn container(link: &str) -> &'static str {
    let lower = link.to_ascii_lowercase();
    if lower.starts_with("srt://") || lower.starts_with("rist://") { "mpegts" } else { "flv" }
}

/// SRT and RIST links have no stream key. What follows `?` (a passphrase, a stream id) is the
/// secret, and the host and port are all that is checked and shown.
fn parse_transport(link: &str, rest: &str, protocol: &'static str) -> Result<Parsed, String> {
    let (authority, query) = rest.split_once('?').unwrap_or((rest, ""));
    let authority = authority.trim_end_matches('/');
    if authority.contains('/') {
        return Err("A link of this kind is the server and port only, such as srt://host:9000, with any extras after a ?.".into());
    }
    if authority.contains('@') {
        return Err("Links with a user name in them are not supported. Paste the link the service gives you.".into());
    }
    let Some((host, port)) = authority.rsplit_once(':') else {
        return Err("That link has no port. Add it after the server name, such as :9000.".into());
    };
    if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) || !port.parse::<u16>().is_ok_and(|port| port > 0) {
        return Err("The port in that link is not a number.".into());
    }
    let valid_host = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '[' | ']' | ':'));
    if !valid_host {
        return Err("That link has no server name in it.".into());
    }
    if !query.chars().all(|c| c.is_ascii_graphic()) {
        return Err("The link has characters a link never has. Copy it again from the service.".into());
    }
    Ok(Parsed { link: link.to_string(), host: host.to_ascii_lowercase(), key: query.to_string(), protocol })
}

/// Checks a pasted link and says in words what is wrong with it.
pub(super) fn parse(text: &str) -> Result<Parsed, String> {
    let link = text.trim();
    if link.is_empty() {
        return Err("Paste a streaming link first.".into());
    }
    if link.len() > LONGEST {
        return Err("That link is too long to be a streaming link.".into());
    }
    if link.chars().any(char::is_whitespace) {
        return Err("A streaming link has no spaces in it. Copy it again from the service.".into());
    }
    let lower = link.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("rtmps://") {
        &link[link.len() - rest.len()..]
    } else if let Some(rest) = lower.strip_prefix("rtmp://") {
        &link[link.len() - rest.len()..]
    } else if lower.starts_with("http://") || lower.starts_with("https://") {
        return Err("That is a web page. Paste the streaming link from the service’s stream settings: it starts with rtmp:// or rtmps://.".into());
    } else if let Some(rest) = lower.strip_prefix("srt://") {
        return parse_transport(link, &link[link.len() - rest.len()..], "srt");
    } else if let Some(rest) = lower.strip_prefix("rist://") {
        return parse_transport(link, &link[link.len() - rest.len()..], "rist");
    } else {
        return Err("Paste a link that starts with rtmp://, rtmps://, srt:// or rist://.".into());
    };
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if authority.contains('@') {
        return Err("Links with a user name in them are not supported. Paste the link the service gives you.".into());
    }
    let host = match authority.rsplit_once(':') {
        Some((host, port)) if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) && port.parse::<u16>().is_ok_and(|port| port > 0) => host,
        Some(_) if !authority.starts_with('[') => return Err("The port in that link is not a number.".into()),
        _ => authority,
    };
    let valid_host = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '[' | ']' | ':'));
    if !valid_host {
        return Err("That link has no server name in it.".into());
    }
    // The key is everything after the last slash, query and all: some services put part of it there.
    let path = path.trim_end_matches('/');
    let Some((app, key)) = path.rsplit_once('/') else {
        return Err(if path.is_empty() {
            "That link has no stream key. Copy the whole link, or add the key after the last /.".into()
        } else {
            "That link has no stream key. Add the key after the last /.".into()
        });
    };
    if app.is_empty() || key.is_empty() || key.starts_with('?') {
        return Err("That link has no stream key. Add the key after the last /.".into());
    }
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("The stream key has characters a key never has. Copy it again from the service.".into());
    }
    Ok(Parsed { link: link.to_string(), host: host.to_ascii_lowercase(), key: key.to_string(), protocol: "rtmp" })
}

/// What the destination is called until it is renamed: the service, or else its host.
pub(super) fn platform(host: &str, key: &str) -> String {
    let ends = |suffix: &str| host == suffix || host.ends_with(&format!(".{suffix}"));
    let name = if ends("youtube.com") || host.contains("youtube") {
        "YouTube"
    } else if ends("twitch.tv") || (ends("live-video.net") && key.starts_with("live_")) {
        "Twitch"
    } else if ends("kick.com") || (ends("live-video.net") && key.starts_with("sk_")) {
        "Kick"
    } else if ends("facebook.com") || ends("fbcdn.net") {
        "Facebook"
    } else if host.contains("tiktok") {
        "TikTok"
    } else if ends("x.com") || ends("twitter.com") || ends("pscp.tv") || ends("periscope.tv") {
        "X"
    } else if ends("instagram.com") {
        "Instagram"
    } else if ends("linkedin.com") {
        "LinkedIn"
    } else {
        return host.to_string();
    };
    name.to_string()
}

/// Shows that a key is there without showing it.
pub(super) fn mask(parsed: &Parsed) -> String {
    if parsed.protocol != "rtmp" {
        let label = parsed.protocol.to_ascii_uppercase();
        return if parsed.key.is_empty() { format!("{} · {label}", parsed.host) } else { format!("{} · {label} · protected", parsed.host) };
    }
    let key: Vec<char> = parsed.key.split('?').next().unwrap_or_default().chars().collect();
    // The last four of a long key tell two keys apart and are no use to anyone else.
    let tail: String = if key.len() >= 16 { key[key.len() - 4..].iter().collect() } else { String::new() };
    format!("{} · key ••••{tail}", parsed.host)
}

/// Takes every link out of text that is about to be shown or written down, so that a key
/// cannot leak through an error message from FFmpeg or anything else.
pub(crate) fn scrub(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = ["rtmp://", "rtmps://", "rtmpt://", "rtmpe://", "rtmpts://", "rtmpte://", "srt://", "rist://"].iter().filter_map(|scheme| lower.find(scheme)).min() else {
            out.push_str(rest);
            return out;
        };
        out.push_str(&rest[..start]);
        let end = rest[start..].find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>')).map_or(rest.len(), |at| start + at);
        let scheme_end = rest[start..].find("://").map_or(start, |at| start + at + 3);
        let host = rest[scheme_end..end].split(['/', ':', '?']).next().unwrap_or_default();
        out.push_str(&rest[start..scheme_end]);
        out.push_str(host);
        out.push_str("/…");
        rest = &rest[end..];
    }
}

/// Where the links are kept. The real one is the system keyring; tests use memory.
pub(crate) trait Vault: Send + Sync {
    fn load(&self, id: &str) -> Result<Option<String>, String>;
    fn save(&self, id: &str, link: &str) -> Result<(), String>;
    fn remove(&self, id: &str) -> Result<(), String>;
}

#[cfg_attr(test, allow(dead_code))]
const SERVICE: &str = "MiniVidCut Live";

#[cfg_attr(test, allow(dead_code))]
fn valid_id(id: &str) -> bool {
    id.len() == 16 && id.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg_attr(test, allow(dead_code))]
pub(crate) struct KeyringVault;

#[cfg_attr(test, allow(dead_code))]
impl KeyringVault {
    fn entry(id: &str) -> Result<keyring_core::Entry, String> {
        use crate::youtube::store::{ensure_store, entry_modifiers, vault_unavailable};
        ensure_store()?;
        if !valid_id(id) {
            return Err("That destination is not in the list.".into());
        }
        keyring_core::Entry::new_with_modifiers(SERVICE, id, &entry_modifiers()).map_err(|_| vault_unavailable())
    }
}

impl Vault for KeyringVault {
    fn load(&self, id: &str) -> Result<Option<String>, String> {
        match Self::entry(id)?.get_password() {
            Ok(link) => Ok(Some(link)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read the saved streaming link.".into()),
        }
    }
    fn save(&self, id: &str, link: &str) -> Result<(), String> {
        Self::entry(id)?.set_password(link).map_err(|_| "Could not save the streaming link securely.".into())
    }
    fn remove(&self, id: &str) -> Result<(), String> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove the saved streaming link.".into()),
        }
    }
}

/// Links kept in memory, for tests.
#[cfg(test)]
#[derive(Default)]
pub(crate) struct MemoryVault(Mutex<std::collections::HashMap<String, String>>);

#[cfg(test)]
impl Vault for MemoryVault {
    fn load(&self, id: &str) -> Result<Option<String>, String> {
        Ok(lock(&self.0).get(id).cloned())
    }
    fn save(&self, id: &str, link: &str) -> Result<(), String> {
        lock(&self.0).insert(id.into(), link.into());
        Ok(())
    }
    fn remove(&self, id: &str) -> Result<(), String> {
        lock(&self.0).remove(id);
        Ok(())
    }
}

/// Who may watch a broadcast.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Privacy {
    Public,
    Unlisted,
    Private,
}

impl Privacy {
    pub fn name(self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::Unlisted => "unlisted",
            Self::Private => "private",
        }
    }
}

/// What viewers see of a broadcast made on a connected channel.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Details {
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub privacy: Privacy,
    #[serde(default)]
    pub made_for_kids: bool,
}

impl Details {
    /// The same details, tidied, or what is wrong with them.
    fn checked(self) -> Result<Self, String> {
        let (title, description) = (self.title.trim().to_string(), self.description.trim().to_string());
        if title.is_empty() {
            return Err("Give the stream a title.".into());
        }
        if title.chars().count() > 100 {
            return Err("The title can have at most 100 characters.".into());
        }
        if description.chars().count() > 5000 {
            return Err("The description can have at most 5,000 characters.".into());
        }
        if title.contains(['<', '>']) || description.contains(['<', '>']) {
            return Err("YouTube does not allow < or > in a title or description.".into());
        }
        Ok(Self { title, description, ..self })
    }

    fn summary(&self) -> String {
        let who = match self.privacy {
            Privacy::Public => "Public",
            Privacy::Unlisted => "Unlisted",
            Privacy::Private => "Private",
        };
        format!("{who} · {}", self.title)
    }
}

/// A broadcast that is open: where to send the video, and where to watch it.
#[derive(Clone)]
pub(crate) struct Opened {
    pub link: String,
    pub broadcast: String,
    pub watch: String,
}

/// Opens and closes broadcasts on connected channels.
pub(crate) trait Broadcaster: Send + Sync {
    /// Asks the service for a broadcast. Takes a few seconds, so never while a lock is held.
    fn open(&self, channel: &str, details: &Details) -> Result<Opened, String>;
    /// Ends a broadcast without making anyone wait for it.
    fn close(self: Arc<Self>, channel: String, broadcast: String);
}

/// The channel a destination goes live on, in place of a pasted link.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct OnChannel {
    channel: String,
    details: Details,
}

/// One destination as it is saved. No part of the key beyond the masked hint.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    id: String,
    name: String,
    host: String,
    masked: String,
    /// Part of the broadcast: Go live sends to it, and while live it is being sent to.
    on: bool,
    /// Set for a connected YouTube channel, which has no link of its own: each stream gets a new one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    youtube: Option<OnChannel>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Quality {
    /// 1080p at 30 frames a second, about 6 Mbps. Accepted by every common service.
    #[default]
    Full,
    /// 720p at 30 frames a second, about 3 Mbps, for a weak upload.
    Light,
}

impl Quality {
    /// Pixels of the long and short side, and the video rate in kilobits a second.
    pub fn shape(self) -> (usize, usize, u32) {
        match self {
            Self::Full => (1920, 1080, 6000),
            Self::Light => (1280, 720, 3000),
        }
    }
}

/// What goes up for each destination: the video and 160 kb/s of sound, in kilobits a second.
pub(super) const AUDIO_KILOBITS: u32 = 160;
pub(super) const FPS: u32 = 30;

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(default)]
    quality: Quality,
    #[serde(default)]
    destinations: Vec<Saved>,
}

/// One destination as the panel shows it.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DestinationView {
    id: String,
    name: String,
    masked: String,
    on: bool,
    /// off, connecting, live, retrying or failed.
    state: &'static str,
    /// Seconds live, while live.
    seconds: f64,
    /// Seconds until the next try, while retrying.
    retry_in: f64,
    /// What went wrong, in words, while retrying or after failing.
    message: Option<String>,
    /// Kilobits a second actually leaving for this destination.
    kilobits: u64,
    /// Frames this destination missed because it could not keep up.
    dropped: u64,
    /// The connected channel this goes live on, and what viewers see there.
    channel: Option<String>,
    details: Option<Details>,
    /// Where to watch it, while it is being sent to.
    watch: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LiveView {
    /// True while the stream is being encoded, whether or not any destination has connected yet.
    pub on: bool,
    quality: Quality,
    destinations: Vec<DestinationView>,
    /// Seconds since Go live.
    seconds: f64,
    /// Upload the destinations that are on will need, in kilobits a second.
    needed: u64,
    /// What is leaving right now, in kilobits a second.
    sending: u64,
    /// Frames the stream encoder could not take, because the computer was short of time.
    dropped: u64,
    encoder: Option<&'static str>,
    /// Why the stream ended by itself.
    problem: Option<String>,
}

struct Running {
    stream: Arc<Stream>,
    started: Instant,
    /// One for every destination being sent to.
    health: Vec<(String, Arc<Health>)>,
}

struct Inner {
    settings: Settings,
    running: Option<Running>,
    /// How the last attempt ended, for each destination that stopped by itself, so it stays on screen.
    ended: HashMap<String, String>,
    /// The broadcast open for each destination on a connected channel, with its channel.
    broadcasts: HashMap<String, (String, Opened)>,
    /// Destinations whose broadcast is being asked for.
    opening: HashSet<String>,
    problem: Option<String>,
    /// The encoder is opening. Destinations switched meanwhile are read again once it is open.
    starting: bool,
    /// End was pressed while the encoder was opening.
    cancelled: bool,
}

pub(crate) struct Live {
    inner: Mutex<Inner>,
    /// The encoder the frame loop feeds, kept apart so the frame loop never waits on the keyring
    /// or a disk that the list's changes may be waiting on.
    current: Mutex<Option<Arc<Stream>>>,
    /// The last view, shown when the list is busy saving, so a snapshot never waits on it.
    shown: Mutex<LiveView>,
    file: PathBuf,
    vault: Box<dyn Vault>,
    /// Connected channels. Set once the app is running.
    youtube: OnceLock<Arc<dyn Broadcaster>>,
}

impl Live {
    pub fn new(file: PathBuf, vault: Box<dyn Vault>) -> Self {
        let settings = std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok()).unwrap_or_default();
        let inner = Inner { settings, running: None, ended: Default::default(), broadcasts: Default::default(), opening: Default::default(), problem: None, starting: false, cancelled: false };
        Self { inner: Mutex::new(inner), current: Mutex::new(None), shown: Mutex::default(), file, vault, youtube: OnceLock::new() }
    }

    pub fn attach_youtube(&self, youtube: Arc<dyn Broadcaster>) {
        let _ = self.youtube.set(youtube);
    }

    fn open_broadcast(&self, on: &OnChannel) -> Result<Opened, String> {
        self.youtube.get().ok_or("Going live on a channel is not available in this copy of MiniVidCut.")?.open(&on.channel, &on.details)
    }

    fn close_broadcast(&self, channel: String, opened: Opened) {
        if let Some(youtube) = self.youtube.get() {
            youtube.clone().close(channel, opened.broadcast);
        }
    }

    /// True while a connected channel is being sent to, or is about to be.
    pub fn uses_channel(&self, channel: &str) -> bool {
        let inner = lock(&self.inner);
        inner.broadcasts.values().any(|(used, _)| used == channel)
            || inner.settings.destinations.iter().any(|saved| inner.opening.contains(&saved.id) && saved.youtube.as_ref().is_some_and(|on| on.channel == channel))
    }

    /// Adds connected channels to the list, on, all with the same details.
    pub fn add_channels(&self, channels: &[(String, String)], details: Details) -> Result<(), String> {
        let details = details.checked()?;
        if channels.is_empty() {
            return Err("Choose at least one channel.".into());
        }
        let mut inner = lock(&self.inner);
        let before = inner.settings.destinations.len();
        if before + channels.len() > MOST {
            return Err(format!("At most {MOST} destinations can be added."));
        }
        // While live, a channel that joins is switched on by hand, so nothing goes out by surprise.
        let on = inner.running.is_none() && !inner.starting;
        for (channel, title) in channels {
            if inner.settings.destinations.iter().any(|saved| saved.youtube.as_ref().is_some_and(|known| known.channel == *channel)) {
                inner.settings.destinations.truncate(before);
                return Err(format!("{title} is already in the list."));
            }
            let id = format!("{:016x}", getrandom::u64().map_err(|error| error.to_string())?);
            let name: String = title.chars().filter(|c| !c.is_control()).take(40).collect();
            let youtube = Some(OnChannel { channel: channel.clone(), details: details.clone() });
            inner.settings.destinations.push(Saved { id, name, host: "YouTube".into(), masked: details.summary(), on, youtube });
        }
        self.save(&inner.settings).inspect_err(|_| inner.settings.destinations.truncate(before))
    }

    /// Changes what viewers see of the next broadcast on a channel.
    pub fn set_details(&self, id: &str, details: Details) -> Result<(), String> {
        let details = details.checked()?;
        let mut inner = lock(&self.inner);
        if inner.opening.contains(id) || inner.broadcasts.contains_key(id) {
            return Err("Change the details after this stream ends, or in YouTube Studio now.".into());
        }
        let saved = inner.settings.destinations.iter_mut().find(|saved| saved.id == id).ok_or("That destination is not in the list.")?;
        let on = saved.youtube.as_mut().ok_or("That destination is a pasted link.")?;
        saved.masked = details.summary();
        on.details = details;
        inner.ended.remove(id);
        self.save(&inner.settings)
    }

    fn save(&self, settings: &Settings) -> Result<(), String> {
        if let Some(folder) = self.file.parent() {
            std::fs::create_dir_all(folder).map_err(|_| "Could not save the destinations.")?;
        }
        let text = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
        super::writer::replace(&self.file, &text).map_err(|_| "Could not save the destinations.".into())
    }

    /// Adds a pasted link to the list, off. The link goes to the keyring before the list is saved.
    pub fn add(&self, text: &str) -> Result<(), String> {
        let parsed = parse(text)?;
        let mut inner = lock(&self.inner);
        if inner.settings.destinations.len() >= MOST {
            return Err(format!("At most {MOST} destinations can be added."));
        }
        for saved in &inner.settings.destinations {
            if self.vault.load(&saved.id)?.as_deref() == Some(parsed.link.as_str()) {
                return Err(format!("That link is already in the list as {}.", saved.name));
            }
        }
        let base = platform(&parsed.host, &parsed.key);
        let taken = |name: &str| inner.settings.destinations.iter().any(|saved| saved.name == name);
        let name = (1..).map(|n| if n == 1 { base.clone() } else { format!("{base} {n}") }).find(|name| !taken(name)).unwrap_or(base);
        let id = format!("{:016x}", getrandom::u64().map_err(|error| error.to_string())?);
        self.vault.save(&id, &parsed.link)?;
        let saved = Saved { id: id.clone(), name, host: parsed.host.clone(), masked: mask(&parsed), on: false, youtube: None };
        inner.settings.destinations.push(saved);
        if let Err(error) = self.save(&inner.settings) {
            inner.settings.destinations.retain(|saved| saved.id != id);
            let _ = self.vault.remove(&id);
            return Err(error);
        }
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut inner = lock(&self.inner);
        if inner.running.as_ref().is_some_and(|running| running.health.iter().any(|(sending, _)| sending == id)) || inner.opening.contains(id) {
            return Err("Turn this destination off before removing it.".into());
        }
        let before = inner.settings.destinations.len();
        inner.settings.destinations.retain(|saved| saved.id != id);
        if inner.settings.destinations.len() == before {
            return Err("That destination is not in the list.".into());
        }
        inner.ended.remove(id);
        self.save(&inner.settings)?;
        self.vault.remove(id)
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<(), String> {
        let name: String = name.trim().chars().filter(|c| !c.is_control()).take(40).collect();
        if name.is_empty() {
            return Err("Give the destination a name.".into());
        }
        let mut inner = lock(&self.inner);
        let saved = inner.settings.destinations.iter_mut().find(|saved| saved.id == id).ok_or("That destination is not in the list.")?;
        saved.name = name;
        self.save(&inner.settings)
    }

    pub fn set_quality(&self, quality: Quality) -> Result<(), String> {
        let mut inner = lock(&self.inner);
        if inner.running.is_some() {
            return Err("The stream size can be changed once the stream has ended.".into());
        }
        inner.settings.quality = quality;
        self.save(&inner.settings)
    }

    /// Includes a destination in the broadcast or leaves it out. While live it starts or stops
    /// at once, and nothing else is touched: not the other destinations, not the take.
    pub fn toggle(&self, id: &str, on: bool) -> Result<(), String> {
        let mut inner = lock(&self.inner);
        let index = inner.settings.destinations.iter().position(|saved| saved.id == id).ok_or("That destination is not in the list.")?;
        if inner.settings.destinations[index].youtube.is_some() {
            return self.toggle_channel(inner, index, on);
        }
        // The link is read before anything changes, so a link that is gone leaves the row as it was.
        let link = match (on, inner.running.is_some()) {
            (true, true) => Some(self.vault.load(id)?.ok_or("The link for this destination is gone. Remove it and paste it again.")?),
            _ => None,
        };
        inner.settings.destinations[index].on = on;
        inner.ended.remove(id);
        self.save(&inner.settings)?;
        let host = inner.settings.destinations[index].host.clone();
        let Some(running) = inner.running.as_mut() else { return Ok(()) };
        if let Some(link) = link {
            // One that gave up is started again; one that is still trying is left to it.
            let failed = running.health.iter().any(|(sending, health)| sending == id && matches!(*lock(&health.link), Link::Failed(_)));
            if failed {
                running.health.retain(|(sending, _)| sending != id);
            }
            if !running.health.iter().any(|(sending, _)| sending == id) {
                let health = running.stream.send(id, link, host);
                running.health.push((id.to_string(), health));
            }
        } else {
            self.unsend(&mut inner, id);
        }
        Ok(())
    }

    /// Stops sending to one destination, and ends the stream when nothing else is being sent to.
    fn unsend(&self, inner: &mut Inner, id: &str) {
        let Some(running) = inner.running.as_mut() else { return };
        running.stream.unsend(id);
        running.health.retain(|(sending, _)| sending != id);
        let last = running.health.is_empty() && inner.opening.is_empty();
        if let Some((channel, opened)) = inner.broadcasts.remove(id) {
            self.close_broadcast(channel, opened);
        }
        if last {
            self.end_locked(inner);
        }
    }

    /// `toggle` for a connected channel. Each time it is turned on while live it gets a new
    /// broadcast, which is asked for with nothing locked.
    fn toggle_channel(&self, mut inner: std::sync::MutexGuard<'_, Inner>, index: usize, on: bool) -> Result<(), String> {
        inner.settings.destinations[index].on = on;
        let saved = inner.settings.destinations[index].clone();
        inner.ended.remove(&saved.id);
        self.save(&inner.settings)?;
        let (Some(target), Some(running)) = (saved.youtube.clone(), inner.running.as_mut()) else { return Ok(()) };
        if !on {
            self.unsend(&mut inner, &saved.id);
            return Ok(());
        }
        running.health.retain(|(sending, health)| *sending != saved.id || !matches!(*lock(&health.link), Link::Failed(_)));
        if running.health.iter().any(|(sending, _)| *sending == saved.id) {
            return Ok(());
        }
        let stream = running.stream.clone();
        if let Some((channel, opened)) = inner.broadcasts.remove(&saved.id) {
            self.close_broadcast(channel, opened);
        }
        if !inner.opening.insert(saved.id.clone()) {
            return Ok(());
        }
        drop(inner);
        let opened = self.open_broadcast(&target);
        let mut inner = lock(&self.inner);
        inner.opening.remove(&saved.id);
        let opened = match opened {
            Ok(opened) => opened,
            Err(error) => {
                inner.ended.insert(saved.id, error);
                return Ok(());
            }
        };
        let wanted = inner.settings.destinations.iter().any(|now| now.id == saved.id && now.on);
        match inner.running.as_mut().filter(|running| wanted && Arc::ptr_eq(&running.stream, &stream)) {
            Some(running) => {
                running.health.push((saved.id.clone(), running.stream.send(&saved.id, opened.link.clone(), saved.host)));
                inner.broadcasts.insert(saved.id, (target.channel, opened));
            }
            // Turned off, or the stream ended, while YouTube was being asked.
            None => self.close_broadcast(target.channel, opened),
        }
        Ok(())
    }

    /// Asks for a broadcast for every channel that is on and has none, until there are none left:
    /// one can be turned on while another is being asked for. Returns with the list locked.
    fn open_channels(&self, ready: &mut HashMap<String, (String, Result<Opened, String>)>) -> std::sync::MutexGuard<'_, Inner> {
        loop {
            let mut inner = lock(&self.inner);
            let waiting: Vec<(String, OnChannel)> = inner.settings.destinations.iter()
                .filter(|saved| saved.on && !ready.contains_key(&saved.id))
                .filter_map(|saved| Some((saved.id.clone(), saved.youtube.clone()?)))
                .collect();
            if waiting.is_empty() || inner.cancelled {
                inner.opening.clear();
                return inner;
            }
            inner.opening.extend(waiting.iter().map(|(id, _)| id.clone()));
            drop(inner);
            std::thread::scope(|scope| {
                let asked: Vec<_> = waiting.into_iter().map(|(id, on)| (id, on.channel.clone(), scope.spawn(move || self.open_broadcast(&on)))).collect();
                for (id, channel, answer) in asked {
                    let answer = answer.join().unwrap_or_else(|_| Err("Could not start the stream on YouTube.".into()));
                    ready.insert(id, (channel, answer));
                }
            });
        }
    }

    /// Starts the stream encoder and sends to every destination that is on.
    /// `portrait` follows the recording's shape, so the stream shows the same scene.
    pub fn start(&self, portrait: bool) -> Result<(), String> {
        let quality = {
            let mut inner = lock(&self.inner);
            if inner.running.is_some() || inner.starting {
                return Ok(());
            }
            if !inner.settings.destinations.iter().any(|saved| saved.on) {
                return Err("Turn on at least one destination first.".into());
            }
            inner.problem = None;
            inner.ended.clear();
            (inner.starting, inner.cancelled) = (true, false);
            inner.settings.quality
        };
        // Opening the encoder can take a few seconds. The list stays usable meanwhile, and what
        // is on once it is open is what gets sent to.
        let (long, short, kilobits) = quality.shape();
        let (width, height) = if portrait { (short, long) } else { (long, short) };
        let opened = Stream::start(width, height, FPS, kilobits);
        let stream = match opened {
            Ok(stream) => stream,
            Err(error) => {
                lock(&self.inner).starting = false;
                return Err(error);
            }
        };
        let mut ready = HashMap::new();
        let mut inner = self.open_channels(&mut ready);
        inner.starting = false;
        let chosen: Vec<_> = inner.settings.destinations.iter().filter(|saved| saved.on).cloned().collect();
        if std::mem::take(&mut inner.cancelled) || chosen.is_empty() {
            stream.stop();
            self.close_unused(ready);
            return Ok(());
        }
        let mut health = Vec::new();
        let mut refused = None;
        for saved in chosen {
            if saved.youtube.is_some() {
                match ready.remove(&saved.id) {
                    Some((channel, Ok(opened))) => {
                        health.push((saved.id.clone(), stream.send(&saved.id, opened.link.clone(), saved.host)));
                        inner.broadcasts.insert(saved.id, (channel, opened));
                    }
                    Some((_, Err(error))) => {
                        refused.get_or_insert_with(|| error.clone());
                        inner.ended.insert(saved.id, error);
                    }
                    None => {}
                }
                continue;
            }
            match self.vault.load(&saved.id) {
                Ok(Some(link)) => health.push((saved.id.clone(), stream.send(&saved.id, link, saved.host))),
                Ok(None) => {
                    inner.ended.insert(saved.id, "The link for this destination is gone. Remove it and paste it again.".into());
                }
                Err(error) => {
                    inner.ended.insert(saved.id, error);
                }
            }
        }
        self.close_unused(ready);
        if health.is_empty() {
            stream.stop();
            return Err(refused.unwrap_or_else(|| "None of the links could be read from the system keyring.".into()));
        }
        *lock(&self.current) = Some(stream.clone());
        inner.running = Some(Running { stream, started: Instant::now(), health });
        Ok(())
    }

    /// Broadcasts that were asked for and turned out not to be wanted.
    fn close_unused(&self, ready: HashMap<String, (String, Result<Opened, String>)>) {
        for (channel, opened) in ready.into_values() {
            if let Ok(opened) = opened {
                self.close_broadcast(channel, opened);
            }
        }
    }

    /// Ends the stream to every destination. The take, if there is one, goes on.
    pub fn end(&self) {
        let mut inner = lock(&self.inner);
        inner.cancelled = inner.starting;
        self.end_locked(&mut inner);
    }

    fn end_locked(&self, inner: &mut Inner) {
        if let Some(running) = inner.running.take() {
            *lock(&self.current) = None;
            running.stream.stop();
        }
        for (channel, opened) in std::mem::take(&mut inner.broadcasts).into_values() {
            self.close_broadcast(channel, opened);
        }
    }

    /// The encoder the frame loop feeds, while live. Never waits on the list.
    pub fn stream(&self) -> Option<Arc<Stream>> {
        lock(&self.current).clone()
    }

    pub fn busy(&self) -> bool {
        lock(&self.current).is_some()
    }

    /// Ends a stream whose encoder died or whose every destination has given up, and keeps
    /// what each one last said so the panel can still show it.
    pub fn check(&self) {
        let mut inner = lock(&self.inner);
        let inner = &mut *inner;
        let Some(running) = &inner.running else { return };
        // A channel that gave up gets a new broadcast if it is turned on again, so this one ends.
        for (id, health) in &running.health {
            if matches!(*lock(&health.link), Link::Failed(_)) {
                if let Some((channel, opened)) = inner.broadcasts.remove(id) {
                    self.close_broadcast(channel, opened);
                }
            }
        }
        let failure = running.stream.failure();
        let given_up = running.health.iter().all(|(_, health)| matches!(*lock(&health.link), Link::Failed(_)));
        if failure.is_none() && !(given_up && inner.opening.is_empty()) {
            return;
        }
        let ended: Vec<_> = running.health.iter().filter_map(|(id, health)| match &*lock(&health.link) {
            Link::Failed(message) => Some((id.clone(), message.clone())),
            _ => None,
        }).collect();
        inner.ended.extend(ended);
        inner.problem = failure.map(|error| scrub(&error)).or_else(|| Some("Every destination stopped, so the stream ended.".into()));
        self.end_locked(inner);
    }

    pub fn view(&self) -> LiveView {
        let inner = match self.inner.try_lock() {
            Ok(inner) => inner,
            Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return lock(&self.shown).clone(),
        };
        let (long, short, kilobits) = inner.settings.quality.shape();
        let _ = (long, short);
        let per = u64::from(kilobits + AUDIO_KILOBITS);
        let running = inner.running.as_ref();
        let destinations: Vec<DestinationView> = inner.settings.destinations.iter().map(|saved| {
            let mut view = DestinationView { id: saved.id.clone(), name: saved.name.clone(), masked: saved.masked.clone(), on: saved.on, state: "off", ..Default::default() };
            if let Some(on) = &saved.youtube {
                view.channel = Some(on.channel.clone());
                view.details = Some(on.details.clone());
                view.watch = inner.broadcasts.get(&saved.id).map(|(_, opened)| opened.watch.clone());
            }
            let health = running.and_then(|running| running.health.iter().find(|(id, _)| *id == saved.id)).map(|(_, health)| health);
            if let Some(health) = health {
                view.kilobits = health.kilobits.load(Relaxed);
                view.dropped = health.dropped.load(Relaxed);
                match &*lock(&health.link) {
                    Link::Connecting => view.state = "connecting",
                    Link::Live(since) => {
                        view.state = "live";
                        view.seconds = since.elapsed().as_secs_f64();
                    }
                    Link::Retrying { at, reason } => {
                        view.state = "retrying";
                        view.retry_in = at.saturating_duration_since(Instant::now()).as_secs_f64();
                        view.message = Some(reason.clone());
                    }
                    Link::Failed(message) => {
                        view.state = "failed";
                        view.message = Some(message.clone());
                    }
                }
            } else if inner.opening.contains(&saved.id) {
                view.state = "connecting";
            } else if let Some(message) = inner.ended.get(&saved.id) {
                view.state = "failed";
                view.message = Some(message.clone());
            }
            view
        }).collect();
        let needed = destinations.iter().filter(|view| view.on).count() as u64 * per;
        let view = LiveView {
            on: running.is_some(),
            quality: inner.settings.quality,
            seconds: running.map_or(0.0, |running| running.started.elapsed().as_secs_f64()),
            needed,
            sending: destinations.iter().map(|view| view.kilobits).sum(),
            dropped: running.map_or(0, |running| running.stream.dropped()),
            encoder: running.map(|running| running.stream.encoder()),
            problem: inner.problem.clone(),
            destinations,
        };
        *lock(&self.shown) = view.clone();
        view
    }
}

#[cfg(test)]
impl LiveView {
    pub fn destinations(&self) -> &[DestinationView] {
        &self.destinations
    }
    pub fn encoder_name(&self) -> Option<&'static str> {
        self.encoder
    }
    pub fn dropped_frames(&self) -> u64 {
        self.dropped
    }
}

#[cfg(test)]
impl DestinationView {
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn state(&self) -> &'static str {
        self.state
    }
}

#[cfg(test)]
#[path = "live_tests.rs"]
pub(crate) mod tests;
