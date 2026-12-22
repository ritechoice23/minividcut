//! Sound effects from Freesound. The person's own API key lives in the system credential
//! store and is only ever sent to freesound.org. Only sounds that may be used freely
//! (CC0, or CC BY with credit) are offered, and the credit travels with the sound.

use crate::youtube::store::{ensure_store, entry_modifiers, vault_unavailable};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

const SERVICE: &str = "MiniVidCut Freesound";
const ACCOUNT: &str = "api-key";
const API: &str = "https://freesound.org/apiv2";
const MAX_SOUND_BYTES: usize = 12 * 1024 * 1024;
/// Effects, not songs: longer sounds are filtered out at the source.
const MAX_SECONDS: u32 = 30;
const PAGE_SIZE: u32 = 20;

fn entry() -> Result<keyring_core::Entry> {
    ensure_store()?;
    keyring_core::Entry::new_with_modifiers(SERVICE, ACCOUNT, &entry_modifiers()).map_err(|_| vault_unavailable())
}

fn load_key() -> Result<Option<String>> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring_core::Error::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the saved Freesound key.".into()),
    }
}

/// Freesound keys are 40 letters and digits. Anything else cannot be one.
pub(crate) fn valid_key(key: &str) -> bool {
    (20..=80).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The short name of a licence the app accepts, or None for anything else (non-commercial, sampling and so on).
pub(crate) fn license_label(url: &str) -> Option<&'static str> {
    if url.starts_with("https://creativecommons.org/publicdomain/zero/") || url.starts_with("http://creativecommons.org/publicdomain/zero/") {
        return Some("CC0");
    }
    for prefix in ["https://creativecommons.org/licenses/by/", "http://creativecommons.org/licenses/by/"] {
        if let Some(rest) = url.strip_prefix(prefix) {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '/') {
                return Some("CC BY");
            }
        }
    }
    None
}

/// A sound is only ever downloaded from Freesound's own hosts, over https.
pub(crate) fn trusted_sound_url(url: &str) -> bool {
    match url::Url::parse(url) {
        Ok(parsed) => {
            parsed.scheme() == "https"
                && parsed.port().is_none()
                && parsed.username().is_empty()
                && parsed.host_str().is_some_and(|host| host == "freesound.org" || host.ends_with(".freesound.org"))
        }
        Err(_) => false,
    }
}

pub(crate) fn credit_line(name: &str, username: &str, license: &str, url: &str) -> String {
    let clean = |text: &str| text.chars().filter(|c| !c.is_control()).take(120).collect::<String>();
    format!("“{}” by {} (Freesound, {}) {}", clean(name), clean(username), license, clean(url))
}

fn with_params(base: &str, params: &[(&str, &str)]) -> Result<url::Url> {
    let mut url = url::Url::parse(base).map_err(|_| "Could not build the request.".to_string())?;
    url.query_pairs_mut().extend_pairs(params);
    Ok(url)
}

fn clean_query(query: &str) -> Result<String> {
    let query: String = query.chars().filter(|c| !c.is_control()).collect();
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 100 {
        return Err("Type a sound to look for, such as “door slam”.".into());
    }
    Ok(query.to_string())
}

fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("MiniVidCut")
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 3 || !trusted_sound_url(attempt.url().as_str()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "Could not start a network connection.".to_string())
}

fn network(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "Freesound took too long to answer. Try again.".into()
    } else {
        "Could not reach Freesound. Check the connection.".into()
    }
}

async fn read(response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err("Freesound did not accept the key. Check it and save it again.".into());
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("Freesound is limiting requests right now. Wait a minute and try again.".into());
    }
    if !status.is_success() {
        return Err(format!("Freesound answered with an error ({}).", status.as_u16()));
    }
    let mut response = response;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > limit {
            return Err("Freesound sent more data than expected.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[derive(Deserialize)]
struct Previews {
    #[serde(rename = "preview-hq-mp3")]
    hq: Option<String>,
    #[serde(rename = "preview-lq-mp3")]
    lq: Option<String>,
}

#[derive(Deserialize)]
struct Sound {
    id: u64,
    name: String,
    username: String,
    duration: f64,
    license: String,
    url: Option<String>,
    previews: Option<Previews>,
}

#[derive(Deserialize)]
struct SearchBody {
    count: u64,
    next: Option<String>,
    results: Vec<Sound>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    id: u64,
    name: String,
    username: String,
    duration: f64,
    license: &'static str,
    url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    count: u64,
    has_next: bool,
    sounds: Vec<Found>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Taken {
    path: String,
    name: String,
    credit: String,
}

fn found(sound: &Sound) -> Option<Found> {
    let license = license_label(&sound.license)?;
    if !(sound.duration > 0.0 && sound.duration <= MAX_SECONDS as f64 + 1.0) {
        return None;
    }
    Some(Found {
        id: sound.id,
        name: sound.name.chars().filter(|c| !c.is_control()).take(120).collect(),
        username: sound.username.chars().filter(|c| !c.is_control()).take(60).collect(),
        duration: sound.duration,
        license,
        url: sound.url.clone().filter(|url| trusted_sound_url(url)).unwrap_or_else(|| format!("https://freesound.org/s/{}/", sound.id)),
    })
}

#[tauri::command]
pub fn freesound_has_key() -> Result<bool> {
    Ok(load_key()?.is_some())
}

#[tauri::command]
pub fn freesound_save_key(key: String) -> Result<()> {
    let key = key.trim();
    if !valid_key(key) {
        return Err("That does not look like a Freesound key. It is a string of letters and numbers.".into());
    }
    entry()?.set_password(key).map_err(|_| "Could not save the key securely.".to_string())
}

#[tauri::command]
pub fn freesound_remove_key() -> Result<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the saved key.".into()),
    }
}

#[tauri::command]
pub async fn freesound_search(query: String, page: u32) -> Result<Page> {
    let key = load_key()?.ok_or_else(|| "Add your Freesound key first.".to_string())?;
    let query = clean_query(&query)?;
    if !(1..=50).contains(&page) {
        return Err("That page does not exist.".into());
    }
    let filter = format!("duration:[* TO {MAX_SECONDS}] license:(\"Creative Commons 0\" OR \"Attribution\")");
    let url = with_params(
        &format!("{API}/search/text/"),
        &[
            ("query", query.as_str()),
            ("filter", filter.as_str()),
            ("fields", "id,name,username,duration,license,url"),
            ("page_size", &PAGE_SIZE.to_string()),
            ("page", &page.to_string()),
            ("sort", "score"),
        ],
    )?;
    let response = client()?.get(url).header("Authorization", format!("Token {key}")).send().await.map_err(network)?;
    let body: SearchBody = serde_json::from_slice(&read(response, 512 * 1024).await?).map_err(|_| "Freesound sent something unexpected.".to_string())?;
    Ok(Page { count: body.count, has_next: body.next.is_some(), sounds: body.results.iter().filter_map(found).collect() })
}

fn cache_dir(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("freesound");
    fs::create_dir_all(&dir).map_err(|_| "Could not make room for the sound.".to_string())?;
    Ok(dir)
}

/// Downloads a sound (its high-quality preview, which is a full MP3) once and returns where it is
/// with the credit line to keep.
#[tauri::command]
pub async fn freesound_fetch(app: AppHandle, id: u64) -> Result<Taken> {
    let key = load_key()?.ok_or_else(|| "Add your Freesound key first.".to_string())?;
    let client = client()?;
    let url = with_params(&format!("{API}/sounds/{id}/"), &[("fields", "id,name,username,duration,license,url,previews")])?;
    let response = client.get(url).header("Authorization", format!("Token {key}")).send().await.map_err(network)?;
    let sound: Sound = serde_json::from_slice(&read(response, 256 * 1024).await?).map_err(|_| "Freesound sent something unexpected.".to_string())?;
    if sound.id != id {
        return Err("Freesound sent a different sound.".into());
    }
    let info = found(&sound).ok_or_else(|| "That sound is not free to use here (only CC0 and CC BY sounds up to 30 seconds).".to_string())?;
    let credit = credit_line(&info.name, &info.username, info.license, &info.url);
    let path = cache_dir(&app)?.join(format!("{id}.mp3"));
    if !fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false) {
        let previews = sound.previews.ok_or_else(|| "Freesound has no audio for that sound.".to_string())?;
        let url = previews.hq.or(previews.lq).ok_or_else(|| "Freesound has no audio for that sound.".to_string())?;
        if !trusted_sound_url(&url) {
            return Err("Freesound pointed to an address that is not its own.".into());
        }
        let audio = read(client.get(&url).send().await.map_err(network)?, MAX_SOUND_BYTES).await?;
        let looks_like_mp3 = audio.starts_with(b"ID3") || (audio.len() > 2 && audio[0] == 0xFF && audio[1] & 0xE0 == 0xE0);
        if !looks_like_mp3 {
            return Err("Freesound sent audio the app cannot read.".into());
        }
        // A name of its own, so two fetches of one sound never write the same file.
        let mut unique = [0u8; 8];
        getrandom::fill(&mut unique).map_err(|_| "Could not save the sound.".to_string())?;
        let partial = path.with_extension(format!("{:016x}.part", u64::from_le_bytes(unique)));
        fs::write(&partial, &audio).map_err(|_| "Could not save the sound.".to_string())?;
        if fs::rename(&partial, &path).is_err() {
            let _ = fs::remove_file(&partial);
            // Another fetch finished first; its copy is just as good.
            if !fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false) {
                return Err("Could not save the sound.".into());
            }
        }
    }
    app.asset_protocol_scope().allow_file(&path).map_err(|_| "Could not open the sound.".to_string())?;
    Ok(Taken { path: path.to_string_lossy().into_owned(), name: info.name, credit })
}

/// Writes the credits of an exported video next to it as `name.credits.txt`. Only a finished MP4 can have them.
#[tauri::command]
pub fn write_credits(video: String, text: String) -> Result<String> {
    let video = PathBuf::from(video);
    let is_mp4 = video.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("mp4"));
    if !is_mp4 || !video.is_file() || text.len() > 20_000 || text.trim().is_empty() {
        return Err("Credits can only be saved next to an exported MP4.".into());
    }
    let mut target = video.with_extension("credits.txt");
    let mut number = 1;
    while target.exists() {
        number += 1;
        target = video.with_extension(format!("credits-{number}.txt"));
        if number > 99 {
            return Err("Too many credits files already sit beside this video.".into());
        }
    }
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(|_| "Could not save the credits.".to_string())?;
    std::io::Write::write_all(&mut file, text.as_bytes()).map_err(|_| "Could not save the credits.".to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_plain_letters_and_numbers() {
        assert!(valid_key("aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd"));
        assert!(!valid_key("short"));
        assert!(!valid_key("has spaces in it which is not a key at all"));
        assert!(!valid_key("aBcDeFgHiJkLmNoPqRsT\n"));
    }

    #[test]
    fn only_free_licences_are_accepted() {
        assert_eq!(license_label("https://creativecommons.org/publicdomain/zero/1.0/"), Some("CC0"));
        assert_eq!(license_label("http://creativecommons.org/licenses/by/3.0/"), Some("CC BY"));
        assert_eq!(license_label("https://creativecommons.org/licenses/by/4.0/"), Some("CC BY"));
        assert_eq!(license_label("http://creativecommons.org/licenses/by-nc/3.0/"), None);
        assert_eq!(license_label("http://creativecommons.org/licenses/sampling+/1.0/"), None);
        assert_eq!(license_label("https://evil.example/licenses/by/4.0/"), None);
        assert_eq!(license_label("https://creativecommons.org/licenses/by/../../evil"), None);
    }

    #[test]
    fn sounds_come_only_from_freesound_over_https() {
        assert!(trusted_sound_url("https://cdn.freesound.org/previews/1/1_1-hq.mp3"));
        assert!(trusted_sound_url("https://freesound.org/data/previews/1/1_1-hq.mp3"));
        assert!(!trusted_sound_url("http://cdn.freesound.org/a.mp3"));
        assert!(!trusted_sound_url("https://freesound.org.evil.example/a.mp3"));
        assert!(!trusted_sound_url("https://evilfreesound.org/a.mp3"));
        assert!(!trusted_sound_url("https://user@cdn.freesound.org/a.mp3"));
        assert!(!trusted_sound_url("https://cdn.freesound.org:8443/a.mp3"));
        assert!(!trusted_sound_url("file:///c:/secret"));
    }

    #[test]
    fn credits_name_the_sound_the_author_and_the_licence() {
        assert_eq!(credit_line("Door slam", "sam", "CC BY", "https://freesound.org/s/1/"), "“Door slam” by sam (Freesound, CC BY) https://freesound.org/s/1/");
        assert!(!credit_line("a\nb", "c\u{7}d", "CC0", "u").contains('\n'));
    }

    #[test]
    fn long_sounds_and_other_licences_are_left_out() {
        let sound = |duration: f64, license: &str| Sound { id: 1, name: "n".into(), username: "u".into(), duration, license: license.into(), url: None, previews: None };
        assert!(found(&sound(3.0, "https://creativecommons.org/publicdomain/zero/1.0/")).is_some());
        assert!(found(&sound(300.0, "https://creativecommons.org/publicdomain/zero/1.0/")).is_none());
        assert!(found(&sound(3.0, "http://creativecommons.org/licenses/by-nc/4.0/")).is_none());
        assert!(clean_query("  ").is_err());
        assert!(clean_query(&"a".repeat(101)).is_err());
        assert_eq!(clean_query(" door slam ").unwrap(), "door slam");
        let url = with_params("https://freesound.org/apiv2/search/text/", &[("query", "a&b=c d")]).unwrap();
        assert_eq!(url.query(), Some("query=a%26b%3Dc+d"));
    }
}
