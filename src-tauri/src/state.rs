use coopnote_core::auth::api::{AuthApi, AuthUser};
#[cfg(mobile)]
use coopnote_core::auth::store::FileStore;
use coopnote_core::auth::store::{KeyringStore, MemoryStore, SecretStore};
use coopnote_core::auth::KEYRING_SERVICE;
use coopnote_core::index::Index;
use coopnote_core::settings::SettingsStore;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::Vault;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Kênh SSE đang mở: chỉ một kết nối, không polling.
pub struct EventsHandle {
    stop: Arc<AtomicBool>,
    _thread: std::thread::JoinHandle<()>,
}

impl EventsHandle {
    pub fn new(stop: Arc<AtomicBool>, thread: std::thread::JoinHandle<()>) -> Self {
        Self {
            stop,
            _thread: thread,
        }
    }

    pub fn stop_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.stop)
    }
}

/// Phiên đăng nhập trong bộ nhớ tiến trình. Refresh token nằm ở keyring.
pub struct AuthState {
    pub api: Option<AuthApi>,
    pub access: Option<String>,
    pub user: Option<AuthUser>,
    /// Kênh nhận thông báo push (nếu đang mở).
    pub events: Option<EventsHandle>,
}

impl AuthState {
    fn new(api: Option<AuthApi>) -> Self {
        Self {
            api,
            access: None,
            user: None,
            events: None,
        }
    }

    /// Đổi server: token cũ thuộc server cũ nên phải bỏ hết.
    pub fn set_api(&mut self, url: Option<String>) {
        self.stop_events();
        self.api = url.map(AuthApi::new);
        self.access = None;
        self.user = None;
    }

    /// Đóng kênh SSE (không join để khỏi chặn UI; thread tự thoát ở heartbeat kế tiếp).
    pub fn stop_events(&mut self) {
        if let Some(handle) = self.events.take() {
            handle.stop_flag().store(true, Ordering::Relaxed);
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
    /// Cấu hình toàn app (địa chỉ backend). Không nằm trong vault vì màn đăng
    /// nhập xuất hiện trước khi mở vault.
    pub settings: SettingsStore,
}

impl AppState {
    pub fn new(app_data_dir: std::path::PathBuf) -> Self {
        // CI/headless không có Secret Service → cho phép tắt keyring khi dev.
        // Mobile không có keyring/Keychain → lưu trong file riêng của app (sandbox),
        // ghi atomic + 0600 để giữ phiên đăng nhập qua lần mở sau.
        #[cfg(mobile)]
        let secrets: Box<dyn SecretStore> =
            Box::new(FileStore::new(app_data_dir.join("secrets.json")));

        #[cfg(not(mobile))]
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
