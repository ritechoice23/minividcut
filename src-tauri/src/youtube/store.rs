//! What MiniVidCut remembers about connected channels. The refresh token is a
//! secret, so it lives in Windows Credential Manager. Only the public bits the
//! interface shows (name, handle, avatar) go in a small file in the app's data
//! folder.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

type Result<T> = std::result::Result<T, String>;

const INDEX_FILE: &str = "youtube-channels.json";
const SERVICE: &str = "MiniVidCut YouTube";

/// Connecting and disconnecting can overlap, and both rewrite the index.
static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: String,
    pub title: String,
    pub handle: Option<String>,
    /// A small image as a data URL, because the window may not load remote images.
    pub avatar: Option<String>,
    /// Whether its sign-in also lets MiniVidCut go live on it.
    #[serde(default)]
    pub live: bool,
}

/// Channel ids end up in a credential name, so only plain ones are accepted.
pub fn valid_channel_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub struct ChannelStore {
    dir: PathBuf,
}

impl ChannelStore {
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            dir: dir.as_ref().to_path_buf(),
        }
    }

    fn file(&self) -> PathBuf {
        self.dir.join(INDEX_FILE)
    }

    /// Connected channels, oldest first. A missing or damaged file is an empty list.
    pub fn list(&self) -> Vec<Channel> {
        fs::read(self.file())
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Vec<Channel>>(&bytes).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|channel| valid_channel_id(&channel.id))
            .collect()
    }

    /// Adds a channel, or refreshes its details when it is already connected.
    pub fn upsert(&self, channel: Channel) -> Result<()> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut channels = self.list();
        match channels.iter_mut().find(|known| known.id == channel.id) {
            Some(known) => *known = channel,
            None => channels.push(channel),
        }
        self.save(&channels)
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut channels = self.list();
        let before = channels.len();
        channels.retain(|channel| channel.id != id);
        if channels.len() == before {
            return Ok(());
        }
        self.save(&channels)
    }

    fn save(&self, channels: &[Channel]) -> Result<()> {
        fs::create_dir_all(&self.dir).map_err(|_| "Could not save the connected channels.")?;
        let data = serde_json::to_vec_pretty(channels).map_err(|error| error.to_string())?;
        let temporary = self.dir.join(format!("{INDEX_FILE}.tmp"));
        fs::write(&temporary, data)
            .and_then(|_| fs::rename(&temporary, self.file()))
            .map_err(|_| "Could not save the connected channels.".to_string())
    }
}

/// Where refresh tokens are kept. One secret per channel.
pub trait Vault: Send + Sync {
    fn load(&self, channel: &str) -> Result<Option<String>>;
    fn save(&self, channel: &str, token: &str) -> Result<()>;
    /// Removing a token that is not there is not an error.
    fn remove(&self, channel: &str) -> Result<()>;
}

static STORE_READY: OnceLock<Result<()>> = OnceLock::new();

/// What the people using this system call the place secrets are kept.
#[cfg(windows)]
pub(crate) const VAULT_NAME: &str = "Windows Credential Manager";
#[cfg(target_os = "macos")]
pub(crate) const VAULT_NAME: &str = "the macOS Keychain";
#[cfg(target_os = "linux")]
pub(crate) const VAULT_NAME: &str = "your system keyring";

pub(crate) fn vault_unavailable() -> String {
    format!("Could not open {VAULT_NAME}.")
}

#[cfg(windows)]
fn open_store() -> std::result::Result<(), ()> {
    windows_native_keyring_store::Store::new()
        .map(|store| keyring_core::set_default_store(store))
        .map_err(|_| ())
}

#[cfg(target_os = "macos")]
fn open_store() -> std::result::Result<(), ()> {
    apple_native_keyring_store::keychain::Store::new()
        .map(|store| keyring_core::set_default_store(store))
        .map_err(|_| ())
}

#[cfg(target_os = "linux")]
fn open_store() -> std::result::Result<(), ()> {
    zbus_secret_service_keyring_store::Store::new()
        .map(|store| keyring_core::set_default_store(store))
        .map_err(|_| ())
}

pub(crate) fn ensure_store() -> Result<()> {
    STORE_READY
        .get_or_init(|| open_store().map_err(|_| vault_unavailable()))
        .clone()
}

/// Only Windows has a "Local" persistence that keeps a secret on this PC
/// instead of roaming with a work profile; the other stores reject modifiers
/// they do not know.
pub(crate) fn entry_modifiers() -> HashMap<&'static str, &'static str> {
    let mut modifiers = HashMap::new();
    if cfg!(windows) {
        modifiers.insert("persistence", "Local");
    }
    modifiers
}

pub struct KeyringVault;

impl KeyringVault {
    fn entry(channel: &str) -> Result<keyring_core::Entry> {
        ensure_store()?;
        if !valid_channel_id(channel) {
            return Err("That channel isn’t connected.".into());
        }
        let modifiers = entry_modifiers();
        keyring_core::Entry::new_with_modifiers(SERVICE, channel, &modifiers)
            .map_err(|_| vault_unavailable())
    }
}

impl Vault for KeyringVault {
    fn load(&self, channel: &str) -> Result<Option<String>> {
        match Self::entry(channel)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read the saved YouTube sign-in.".into()),
        }
    }

    fn save(&self, channel: &str, token: &str) -> Result<()> {
        Self::entry(channel)?
            .set_password(token)
            .map_err(|_| "Could not save the YouTube sign-in securely.".into())
    }

    fn remove(&self, channel: &str) -> Result<()> {
        match Self::entry(channel)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove the saved YouTube sign-in.".into()),
        }
    }
}

#[cfg(test)]
#[derive(Default)]
pub struct MemoryVault(pub Mutex<HashMap<String, String>>);

#[cfg(test)]
impl Vault for MemoryVault {
    fn load(&self, channel: &str) -> Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(channel).cloned())
    }
    fn save(&self, channel: &str, token: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .insert(channel.to_owned(), token.to_owned());
        Ok(())
    }
    fn remove(&self, channel: &str) -> Result<()> {
        self.0.lock().unwrap().remove(channel);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn channel(id: &str, title: &str) -> Channel {
        Channel {
            id: id.into(),
            title: title.into(),
            handle: Some(format!("@{title}")),
            avatar: None,
            live: false,
        }
    }

    #[test]
    fn several_channels_are_kept_and_reconnecting_updates_instead_of_duplicating() {
        let folder = tempfile::tempdir().unwrap();
        let store = ChannelStore::new(folder.path());
        assert!(store.list().is_empty());
        store.upsert(channel("UCone", "One")).unwrap();
        store.upsert(channel("UCtwo", "Two")).unwrap();
        store.upsert(channel("UCone", "One renamed")).unwrap();
        let titles: Vec<_> = store.list().into_iter().map(|c| c.title).collect();
        assert_eq!(titles, ["One renamed", "Two"]);
    }

    #[test]
    fn removing_a_channel_leaves_the_others_and_unknown_ids_are_harmless() {
        let folder = tempfile::tempdir().unwrap();
        let store = ChannelStore::new(folder.path());
        store.upsert(channel("UCone", "One")).unwrap();
        store.upsert(channel("UCtwo", "Two")).unwrap();
        store.remove("UCone").unwrap();
        store.remove("UCmissing").unwrap();
        let ids: Vec<_> = store.list().into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["UCtwo"]);
    }

    #[test]
    fn a_damaged_index_reads_as_empty_and_can_be_rewritten() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join(INDEX_FILE), b"{ not json").unwrap();
        let store = ChannelStore::new(folder.path());
        assert!(store.list().is_empty());
        store.upsert(channel("UCone", "One")).unwrap();
        assert_eq!(store.list().len(), 1);
    }

    #[test]
    fn entries_with_unsafe_ids_are_dropped_when_reading() {
        let folder = tempfile::tempdir().unwrap();
        let store = ChannelStore::new(folder.path());
        fs::write(
            folder.path().join(INDEX_FILE),
            br#"[{"id":"UCok","title":"Ok"},{"id":"a/../b","title":"Bad"},{"id":"","title":"Empty"}]"#,
        )
        .unwrap();
        let ids: Vec<_> = store.list().into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["UCok"]);
    }

    #[test]
    fn channel_ids_must_be_plain() {
        assert!(valid_channel_id("UCabc_123-xyz"));
        assert!(!valid_channel_id(""));
        assert!(!valid_channel_id("has space"));
        assert!(!valid_channel_id("a.b"));
        assert!(!valid_channel_id(&"x".repeat(65)));
    }

    #[test]
    #[ignore = "touches the real system credential store (one temporary entry)"]
    fn live_credential_manager_round_trip() {
        let vault = KeyringVault;
        let id = "UCminividcuttest";
        vault.remove(id).unwrap();
        assert_eq!(vault.load(id).unwrap(), None);
        vault.save(id, "refresh-token-value").unwrap();
        assert_eq!(vault.load(id).unwrap().as_deref(), Some("refresh-token-value"));
        vault.save(id, "rotated").unwrap();
        assert_eq!(vault.load(id).unwrap().as_deref(), Some("rotated"));
        vault.remove(id).unwrap();
        vault.remove(id).unwrap();
        assert_eq!(vault.load(id).unwrap(), None);
    }

    #[test]
    fn the_memory_vault_behaves_like_the_real_one_for_missing_tokens() {
        let vault = MemoryVault::default();
        assert_eq!(vault.load("UCone").unwrap(), None);
        vault.save("UCone", "secret").unwrap();
        assert_eq!(vault.load("UCone").unwrap().as_deref(), Some("secret"));
        vault.remove("UCone").unwrap();
        vault.remove("UCone").unwrap();
        assert_eq!(vault.load("UCone").unwrap(), None);
    }
}
