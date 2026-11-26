use crate::error::{AppError, Result};
use crate::vault::fs as vault_fs;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Giới hạn độ dài: URL dài hơn mức này gần như chắc chắn là dán nhầm.
const MAX_URL_LEN: usize = 300;

/// Cấu hình toàn app (không thuộc vault) — hiện chỉ có địa chỉ backend.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub api_url: Option<String>,
    /// ID máy (không bí mật) — ghi vào commit để biết máy nào vừa push.
    pub machine_id: Option<String>,
}

/// Trạng thái hiển thị cho màn Cài đặt.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub api_url: Option<String>,
    /// `env` | `file` | `none`
    pub source: String,
    /// Có `COOPNOTE_API_URL` trong môi trường → UI không cho sửa.
    pub env_override: bool,
}

/// File `settings.json` trong app data dir (`%APPDATA%\app.coopnote.desktop`).
pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            path: app_data_dir.join("settings.json"),
        }
    }

    /// File hỏng/không đọc được → coi như chưa cấu hình, không làm chết app.
    pub fn load(&self) -> Settings {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, settings: &Settings) -> Result<()> {
        let text = serde_json::to_vec_pretty(settings)
            .map_err(|err| AppError::Unsupported(format!("settings: {err}")))?;
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(AppError::Io)?;
        }
        vault_fs::atomic_write(&self.path, &text)
    }

    /// Thứ tự ưu tiên: biến môi trường → file → chưa cấu hình.
    pub fn view(&self) -> SettingsView {
        if let Ok(raw) = std::env::var("COOPNOTE_API_URL") {
            if !raw.trim().is_empty() {
                return SettingsView {
                    api_url: validate_api_url(&raw).ok(),
                    source: "env".into(),
                    env_override: true,
                };
            }
        }

        match self.load().api_url {
            Some(url) => SettingsView {
                api_url: Some(url),
                source: "file".into(),
                env_override: false,
            },
            None => SettingsView {
                api_url: None,
                source: "none".into(),
                env_override: false,
            },
        }
    }

    /// ID máy ổn định cho bản cài này. Sinh một lần rồi lưu.
    ///
    /// Không phải bí mật: nó chỉ để hiện "bản mới từ máy X" và để server biết
    /// máy nào vừa push. Không dùng tên máy thật (tránh lộ tên người dùng).
    pub fn machine_id(&self) -> String {
        let mut settings = self.load();
        if let Some(id) = settings.machine_id.clone() {
            return id;
        }
        let id = new_machine_id();
        settings.machine_id = Some(id.clone());
        let _ = self.save(&settings);
        id
    }

    /// URL thực tế dùng để tạo `AuthApi`.
    pub fn effective_url(&self) -> Option<String> {
        self.view().api_url
    }
}

const MACHINE_ID_ALPHABET: &[u8] = b"23456789abcdefghjkmnpqrstuvwxyz";

fn new_machine_id() -> String {
    use std::hash::{BuildHasher, Hasher};

    let mut seed = std::collections::hash_map::RandomState::new().build_hasher();
    seed.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0),
    );
    let value = seed.finish();
    value
        .to_le_bytes()
        .iter()
        .map(|byte| MACHINE_ID_ALPHABET[*byte as usize % MACHINE_ID_ALPHABET.len()] as char)
        .collect()
}

/// Chuẩn hoá + kiểm tra địa chỉ server do người dùng nhập.
///
/// Chỉ chấp nhận http/https. Từ chối userinfo (`user:pass@host`), query, fragment
/// và ký tự điều khiển — những thứ này hoặc không dùng được, hoặc che giấu host thật
/// (nguy cơ bị lừa dán server giả).
pub fn validate_api_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("địa chỉ server đang trống".into()));
    }
    if trimmed.len() > MAX_URL_LEN {
        return Err(AppError::InvalidInput(format!(
            "địa chỉ server dài quá {MAX_URL_LEN} ký tự"
        )));
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(AppError::InvalidInput(
            "địa chỉ server không được chứa khoảng trắng".into(),
        ));
    }

    let lower = trimmed.to_ascii_lowercase();
    let scheme_len = if lower.starts_with("https://") {
        8
    } else if lower.starts_with("http://") {
        7
    } else {
        return Err(AppError::InvalidInput(
            "địa chỉ phải bắt đầu bằng http:// hoặc https://".into(),
        ));
    };
    let rest = &trimmed[scheme_len..];

    if rest.is_empty() {
        return Err(AppError::InvalidInput("thiếu tên máy chủ".into()));
    }
    if rest.contains('@') {
        return Err(AppError::InvalidInput(
            "không được nhúng tài khoản/mật khẩu vào địa chỉ".into(),
        ));
    }
    if rest.contains('#') || rest.contains('?') {
        return Err(AppError::InvalidInput(
            "địa chỉ server không được chứa ? hoặc #".into(),
        ));
    }

    let authority = rest.split('/').next().unwrap_or(rest);
    if authority.is_empty() {
        return Err(AppError::InvalidInput("thiếu tên máy chủ".into()));
    }

    // Cổng (nếu có). IPv6 dạng [::1]:8080 được phép.
    let port_part: Option<&str> = if authority.starts_with('[') {
        match authority.find(']') {
            Some(end) => {
                let after = &authority[end + 1..];
                if after.is_empty() {
                    None
                } else if let Some(port) = after.strip_prefix(':') {
                    Some(port)
                } else {
                    return Err(AppError::InvalidInput(
                        "địa chỉ IPv6 không hợp lệ (phần sau ']' phải là :cổng)".into(),
                    ));
                }
            }
            None => return Err(AppError::InvalidInput("địa chỉ IPv6 thiếu dấu ']'".into())),
        }
    } else if let Some((host, port)) = authority.rsplit_once(':') {
        if host.is_empty() {
            return Err(AppError::InvalidInput("thiếu tên máy chủ".into()));
        }
        Some(port)
    } else {
        None
    };

    if let Some(port) = port_part {
        match port.parse::<u16>() {
            Ok(0) | Err(_) => {
                return Err(AppError::InvalidInput(format!("cổng không hợp lệ: {port}")))
            }
            Ok(_) => {}
        }
    }

    let normalized = format!(
        "{}://{}",
        &lower[..scheme_len - 3],
        rest.trim_end_matches('/')
    );
    // Sau khi bỏ dấu `/` cuối, không được còn dấu `/` đứng một mình.
    if normalized.ends_with("://") {
        return Err(AppError::InvalidInput("thiếu tên máy chủ".into()));
    }
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_plain_and_https() {
        assert_eq!(
            validate_api_url("https://api.example.com").unwrap(),
            "https://api.example.com"
        );
        assert_eq!(
            validate_api_url("http://127.0.0.1:8787").unwrap(),
            "http://127.0.0.1:8787"
        );
    }

    #[test]
    fn strips_trailing_slash_and_whitespace() {
        assert_eq!(
            validate_api_url("  https://api.example.com/  ").unwrap(),
            "https://api.example.com"
        );
    }

    #[test]
    fn keeps_path_for_reverse_proxy() {
        assert_eq!(
            validate_api_url("https://example.com/coopnote/").unwrap(),
            "https://example.com/coopnote"
        );
    }

    #[test]
    fn rejects_other_schemes_and_empty() {
        assert!(validate_api_url("").is_err());
        assert!(validate_api_url("   ").is_err());
        assert!(validate_api_url("ftp://example.com").is_err());
        assert!(validate_api_url("example.com").is_err());
    }

    #[test]
    fn rejects_userinfo_and_query() {
        assert!(validate_api_url("https://user:pass@example.com").is_err());
        assert!(validate_api_url("https://example.com/?x=1").is_err());
        assert!(validate_api_url("https://example.com/#frag").is_err());
    }

    #[test]
    fn rejects_bad_port_and_spaces() {
        assert!(validate_api_url("https://example.com:abc").is_err());
        assert!(validate_api_url("https://example.com:0").is_err());
        assert!(validate_api_url("https://exa mple.com").is_err());
    }

    #[test]
    fn accepts_ipv6_with_port() {
        assert_eq!(
            validate_api_url("http://[::1]:8787").unwrap(),
            "http://[::1]:8787"
        );
    }

    #[test]
    fn settings_round_trip() {
        let dir = std::env::temp_dir().join(format!("coopnote-settings-{}", std::process::id()));
        let store = SettingsStore::new(&dir);
        store
            .save(&Settings {
                api_url: Some("http://127.0.0.1:8787".into()),
                ..Settings::default()
            })
            .expect("save");
        assert_eq!(
            store.load().api_url.as_deref(),
            Some("http://127.0.0.1:8787")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn machine_id_is_stable_and_valid() {
        let dir = std::env::temp_dir().join(format!("coopnote-machine-{}", std::process::id()));
        let store = SettingsStore::new(&dir);
        let id = store.machine_id();
        assert_eq!(id.len(), 8, "ID máy phải 8 ký tự");
        assert!(
            id.chars().all(|c| MACHINE_ID_ALPHABET.contains(&(c as u8))),
            "ID máy chỉ dùng ký tự trong bảng: {id}"
        );
        assert_eq!(store.machine_id(), id, "lần sau phải đọc lại ID đã lưu");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn broken_file_is_treated_as_empty() {
        let dir =
            std::env::temp_dir().join(format!("coopnote-settings-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        std::fs::write(dir.join("settings.json"), "{ khong phai json").expect("write");
        let store = SettingsStore::new(&dir);
        assert!(store.load().api_url.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
