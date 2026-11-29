//! What MiniVidCut remembers about connected TikTok accounts. The refresh token
//! is a secret, so it lives in Windows Credential Manager. Only the public bits
//! the interface shows (name, picture) go in a small file in the app's data folder.

use crate::youtube::store::{ensure_store, valid_channel_id, Vault};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

type Result<T> = std::result::Result<T, String>;

const INDEX_FILE: &str = "tiktok-accounts.json";
const SERVICE: &str = "MiniVidCut TikTok";

static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// TikTok's `open_id` for this person and this app.
    pub id: String,
    pub name: String,
    /// A small image as a data URL, because the window may not load remote images.
    pub avatar: Option<String>,
}

pub struct AccountStore {
    dir: PathBuf,
}

impl AccountStore {
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            dir: dir.as_ref().to_path_buf(),
        }
    }

    fn file(&self) -> PathBuf {
        self.dir.join(INDEX_FILE)
    }

    /// Connected accounts, oldest first. A missing or damaged file is an empty list.
    pub fn list(&self) -> Vec<Account> {
        fs::read(self.file())
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Vec<Account>>(&bytes).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|account| valid_channel_id(&account.id))
            .collect()
    }

    /// Adds an account, or refreshes its details when it is already connected.
    pub fn upsert(&self, account: Account) -> Result<()> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut accounts = self.list();
        match accounts.iter_mut().find(|known| known.id == account.id) {
            Some(known) => *known = account,
            None => accounts.push(account),
        }
        self.save(&accounts)
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut accounts = self.list();
        let before = accounts.len();
        accounts.retain(|account| account.id != id);
        if accounts.len() == before {
            return Ok(());
        }
        self.save(&accounts)
    }

    fn save(&self, accounts: &[Account]) -> Result<()> {
        fs::create_dir_all(&self.dir).map_err(|_| "Could not save the connected accounts.")?;
        let data = serde_json::to_vec_pretty(accounts).map_err(|error| error.to_string())?;
        let temporary = self.dir.join(format!("{INDEX_FILE}.tmp"));
        fs::write(&temporary, data)
            .and_then(|_| fs::rename(&temporary, self.file()))
            .map_err(|_| "Could not save the connected accounts.".to_string())
    }
}

/// Refresh tokens in Windows Credential Manager, one per account.
pub struct KeyringVault;

impl KeyringVault {
    fn entry(account: &str) -> Result<keyring_core::Entry> {
        ensure_store()?;
        if !valid_channel_id(account) {
            return Err("That account isn’t connected.".into());
        }
        let modifiers = HashMap::from([("persistence", "Local")]);
        keyring_core::Entry::new_with_modifiers(SERVICE, account, &modifiers)
            .map_err(|_| "Could not open Windows Credential Manager.".to_string())
    }
}

impl Vault for KeyringVault {
    fn load(&self, account: &str) -> Result<Option<String>> {
        match Self::entry(account)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read the saved TikTok sign-in.".into()),
        }
    }

    fn save(&self, account: &str, token: &str) -> Result<()> {
        Self::entry(account)?
            .set_password(token)
            .map_err(|_| "Could not save the TikTok sign-in securely.".into())
    }

    fn remove(&self, account: &str) -> Result<()> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove the saved TikTok sign-in.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(id: &str, name: &str) -> Account {
        Account {
            id: id.into(),
            name: name.into(),
            avatar: None,
        }
    }

    #[test]
    fn several_accounts_are_kept_and_reconnecting_updates_instead_of_duplicating() {
        let folder = tempfile::tempdir().unwrap();
        let store = AccountStore::new(folder.path());
        assert!(store.list().is_empty());
        store.upsert(account("-000one", "One")).unwrap();
        store.upsert(account("-000two", "Two")).unwrap();
        store.upsert(account("-000one", "One renamed")).unwrap();
        let names: Vec<_> = store.list().into_iter().map(|a| a.name).collect();
        assert_eq!(names, ["One renamed", "Two"]);
        store.remove("-000one").unwrap();
        store.remove("-000missing").unwrap();
        assert_eq!(store.list().len(), 1);
    }

    #[test]
    fn a_damaged_file_or_an_unsafe_id_is_ignored() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join(INDEX_FILE), "not json").unwrap();
        assert!(AccountStore::new(folder.path()).list().is_empty());
        std::fs::write(
            folder.path().join(INDEX_FILE),
            r#"[{"id":"..\\evil","name":"x","avatar":null},{"id":"ok_1","name":"y","avatar":null}]"#,
        )
        .unwrap();
        let kept = AccountStore::new(folder.path()).list();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].id, "ok_1");
    }
}
