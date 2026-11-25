pub mod api;
pub mod store;

use serde::Serialize;

/// Mốc M6 sẽ mở rộng: device flow, ensure_repo, refresh.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub signed_in: bool,
    pub login: Option<String>,
    pub provider: &'static str,
}

pub const TOKEN_KEY: &str = "github.token";
pub const REFRESH_KEY: &str = "auth.refresh";
pub const KEYRING_SERVICE: &str = "app.coopnote.desktop";

pub fn current_status(secrets: &dyn store::SecretStore) -> AuthStatus {
    let has_token = secrets
        .get(TOKEN_KEY)
        .ok()
        .flatten()
        .is_some_and(|t| !t.is_empty());

    AuthStatus {
        signed_in: has_token,
        login: None,
        provider: "github",
    }
}
