use coopnote_core::auth::store::{MemoryStore, SecretStore};
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::Vault;
use std::sync::Mutex;

/// Trạng thái dùng chung cho mọi command.
///
/// `vault` là `Option` vì app phải mở được trước khi chọn thư mục.
/// `watcher` giữ debouncer sống; thay vault thì thay watcher.
pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub watcher: Mutex<Option<VaultWatcher>>,
    pub secrets: Box<dyn SecretStore>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            vault: Mutex::new(None),
            watcher: Mutex::new(None),
            // Phase 0 dùng memory; M5.5 đổi sang lưu refresh token trong keyring.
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
