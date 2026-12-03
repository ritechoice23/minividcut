//! What MiniVidCut remembers about connected Facebook Pages and Instagram
//! accounts. Both come from one Facebook sign-in: every Page the person chose,
//! and the Instagram professional account linked to it. Publishing to either
//! uses the Page's access token, which is a secret and lives in Windows
//! Credential Manager (one per Page). Only the public bits the interface shows
//! (name, picture) go in a small file in the app's data folder.

use crate::youtube::store::{ensure_store, valid_channel_id, Vault};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

type Result<T> = std::result::Result<T, String>;

const INDEX_FILE: &str = "meta-accounts.json";
const SERVICE: &str = "MiniVidCut Meta";

static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Facebook,
    Instagram,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// The Page's id for Facebook, the professional account's id for Instagram.
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// The Page whose access token publishes for this account. For a Facebook account it is its own id.
    pub page_id: String,
    /// "@name" for an Instagram account.
    pub handle: Option<String>,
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
            .filter(|account| valid_channel_id(&account.id) && valid_channel_id(&account.page_id))
            .collect()
    }

    /// Adds accounts, or refreshes the details of those already connected.
    pub fn upsert_all(&self, incoming: &[Account]) -> Result<()> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut accounts = self.list();
        for account in incoming {
            match accounts.iter_mut().find(|known| known.id == account.id) {
                Some(known) => *known = account.clone(),
                None => accounts.push(account.clone()),
            }
        }
        self.save(&accounts)
    }

    /// Forgets one account and returns what is left, so the caller can tell
    /// whether its Page's token is still needed by another account.
    pub fn remove(&self, id: &str) -> Result<Vec<Account>> {
        let _lock = INDEX_LOCK.lock().map_err(|error| error.to_string())?;
        let mut accounts = self.list();
        let before = accounts.len();
        accounts.retain(|account| account.id != id);
        if accounts.len() != before {
            self.save(&accounts)?;
        }
        Ok(accounts)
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

/// Page access tokens in Windows Credential Manager, one per Page.
pub struct KeyringVault;

impl KeyringVault {
    fn entry(page: &str) -> Result<keyring_core::Entry> {
        ensure_store()?;
        if !valid_channel_id(page) {
            return Err("That account isn’t connected.".into());
        }
        let modifiers = HashMap::from([("persistence", "Local")]);
        keyring_core::Entry::new_with_modifiers(SERVICE, page, &modifiers)
            .map_err(|_| "Could not open Windows Credential Manager.".to_string())
    }
}

impl Vault for KeyringVault {
    fn load(&self, page: &str) -> Result<Option<String>> {
        match Self::entry(page)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read the saved Facebook sign-in.".into()),
        }
    }

    fn save(&self, page: &str, token: &str) -> Result<()> {
        Self::entry(page)?
            .set_password(token)
            .map_err(|_| "Could not save the Facebook sign-in securely.".into())
    }

    fn remove(&self, page: &str) -> Result<()> {
        match Self::entry(page)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove the saved Facebook sign-in.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(id: &str, kind: Kind, page: &str) -> Account {
        Account {
            id: id.into(),
            name: id.into(),
            kind,
            page_id: page.into(),
            handle: None,
            avatar: None,
        }
    }

    #[test]
    fn a_page_and_its_instagram_are_kept_and_reconnecting_updates_instead_of_duplicating() {
        let folder = tempfile::tempdir().unwrap();
        let store = AccountStore::new(folder.path());
        assert!(store.list().is_empty());
        store
            .upsert_all(&[account("100", Kind::Facebook, "100"), account("900", Kind::Instagram, "100")])
            .unwrap();
        let mut renamed = account("100", Kind::Facebook, "100");
        renamed.name = "Renamed".into();
        store.upsert_all(&[renamed]).unwrap();
        let names: Vec<_> = store.list().into_iter().map(|a| a.name).collect();
        assert_eq!(names, ["Renamed", "900"]);

        let left = store.remove("100").unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].page_id, "100", "the Instagram account still needs its Page's token");
        assert_eq!(store.remove("missing").unwrap().len(), 1);
    }

    #[test]
    fn a_damaged_file_or_an_unsafe_id_is_ignored() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join(INDEX_FILE), "not json").unwrap();
        assert!(AccountStore::new(folder.path()).list().is_empty());
        std::fs::write(
            folder.path().join(INDEX_FILE),
            r#"[{"id":"..\\evil","name":"x","kind":"facebook","pageId":"1","handle":null,"avatar":null},
                {"id":"ok_1","name":"y","kind":"instagram","pageId":"..\\evil","handle":null,"avatar":null},
                {"id":"ok_2","name":"z","kind":"facebook","pageId":"ok_2","handle":null,"avatar":null}]"#,
        )
        .unwrap();
        let kept = AccountStore::new(folder.path()).list();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].id, "ok_2");
    }
}
