use coopnote_core::auth::store::{MemoryStore, SecretStore};
use coopnote_core::index::Index;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::Vault;
use std::sync::Mutex;

/// Trạng thái dùng chung cho mọi command.
///
/// Thứ tự lock luôn là: `vault` → `index`. Giữ đúng thứ tự ở mọi chỗ để tránh deadlock.
pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub index: Mutex<Option<Index>>,
    pub watcher: Mutex<Option<VaultWatcher>>,
    pub secrets: Box<dyn SecretStore>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            vault: Mutex::new(None),
            index: Mutex::new(None),
            watcher: Mutex::new(None),
            // M5.5 sẽ đổi sang keyring.
            secrets: Box::new(MemoryStore::new()),
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState").finish_non_exhaustive()
    }
}
