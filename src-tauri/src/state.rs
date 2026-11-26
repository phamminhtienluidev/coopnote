use coopnote_core::settings::SettingsStore;
use coopnote_core::auth::api::{AuthApi, AuthUser};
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
    fn new(api: Option<AuthApi>) -> Self {
        Self {
            api,
            access: None,
            user: None,
        }
    }

    /// Đổi server: token cũ thuộc server cũ nên phải bỏ hết.
    pub fn set_api(&mut self, url: Option<String>) {
        self.api = url.map(AuthApi::new);
        self.access = None;
        self.user = None;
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
    /// Cấu hình toàn app (địa chỉ backend). Không nằm trong vault vì màn đăng
    /// nhập xuất hiện trước khi mở vault.
    pub settings: SettingsStore,
}

impl AppState {
    pub fn new(app_data_dir: std::path::PathBuf) -> Self {
        // CI/headless không có Secret Service → cho phép tắt keyring khi dev.
        let secrets: Box<dyn SecretStore> = if std::env::var("COOPNOTE_DISABLE_KEYRING").is_ok() {
            Box::new(MemoryStore::new())
        } else {
            Box::new(KeyringStore::new(KEYRING_SERVICE))
        };

        let settings = SettingsStore::new(&app_data_dir);
        let api = settings.effective_url().map(AuthApi::new);

        Self {
            vault: Mutex::new(None),
            index: Mutex::new(None),
            watcher: Mutex::new(None),
            secrets,
            auth: Mutex::new(AuthState::new(api)),
            settings,
        }
    }
}

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState").finish_non_exhaustive()
    }
}
