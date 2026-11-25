use coopnote_core::auth::api::{configured_base_url, AuthApi, AuthUser};
use coopnote_core::auth::store::{KeyringStore, MemoryStore, SecretStore};
use coopnote_core::auth::KEYRING_SERVICE;
use coopnote_core::index::Index;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::Vault;
use std::sync::Mutex;

/// Phiên đăng nhập trong bộ nhớ tiến trình. Refresh token nằm ở keyring.
pub struct AuthState {
    pub api: Option<AuthApi>,
    pub access: Option<String>,
    pub user: Option<AuthUser>,
}

impl AuthState {
    fn new() -> Self {
        Self {
            api: configured_base_url().map(AuthApi::new),
            access: None,
            user: None,
        }
    }
}

/// Trạng thái dùng chung cho mọi command.
///
/// Thứ tự lock luôn là: `vault` → `index`. Giữ đúng thứ tự ở mọi chỗ để tránh deadlock.
pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub index: Mutex<Option<Index>>,
    pub watcher: Mutex<Option<VaultWatcher>>,
    pub secrets: Box<dyn SecretStore>,
    pub auth: Mutex<AuthState>,
}

impl AppState {
    pub fn new() -> Self {
        // CI/headless không có Secret Service → cho phép tắt keyring khi dev.
        let secrets: Box<dyn SecretStore> = if std::env::var("COOPNOTE_DISABLE_KEYRING").is_ok() {
            Box::new(MemoryStore::new())
        } else {
            Box::new(KeyringStore::new(KEYRING_SERVICE))
        };

        Self {
            vault: Mutex::new(None),
            index: Mutex::new(None),
            watcher: Mutex::new(None),
            secrets,
            auth: Mutex::new(AuthState::new()),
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
