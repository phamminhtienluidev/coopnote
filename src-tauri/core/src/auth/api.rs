//! Client gọi backend auth (M5.5).
//!
//! ADR: mọi lời gọi API đi qua Rust core — webview không giữ access/refresh token,
//! nên không cần CORS và token không bao giờ nằm trong JS.

use crate::error::{AppError, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::BufRead;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub id: String,
    pub public_id: Option<String>,
    pub email: String,
    pub display_name: Option<String>,
    pub verified: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResult {
    pub access_token: String,
    pub refresh_token: String,
    pub user: AuthUser,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshResult {
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub device_name: Option<String>,
    pub created_at: i64,
    pub last_used_at: i64,
    pub expires_at: i64,
    pub current: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct DevicesResult {
    devices: Vec<DeviceInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamSummary {
    pub id: String,
    pub name: String,
    pub owner_id: String,
    pub role: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMember {
    pub user_id: String,
    pub public_id: Option<String>,
    pub email: String,
    pub display_name: Option<String>,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamDetail {
    pub id: String,
    pub name: String,
    pub owner_id: String,
    pub role: String,
    pub created_at: i64,
    pub members: Vec<TeamMember>,
}

#[derive(Debug, Clone, Deserialize)]
struct TeamsResult {
    teams: Vec<TeamSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MyInvite {
    pub id: String,
    pub team_id: String,
    pub team_name: String,
    pub role: String,
    pub expires_at: i64,
    pub created_at: i64,
    pub invited_by: InviteUser,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteUser {
    pub public_id: Option<String>,
    pub display_name: Option<String>,
}

/// Kết quả tra ID trước khi mời. Không có email — server cố tình không trả.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserLookup {
    pub public_id: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub id: String,
    pub full_name: String,
    pub default_branch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSetup {
    pub role: String,
    pub github_connected: bool,
    pub account_login: Option<String>,
    pub account_type: Option<String>,
    pub install_url: Option<String>,
    pub repo: Option<RepoInfo>,
    pub suggested_name: String,
    pub create_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonalRepoSetup {
    pub github_connected: bool,
    pub account_login: Option<String>,
    pub account_type: Option<String>,
    pub install_url: Option<String>,
    pub repo: Option<RepoInfo>,
    pub suggested_name: String,
    pub create_url: String,
}

#[derive(Debug, Clone, Deserialize)]
struct RepoResult {
    repo: RepoInfo,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoToken {
    pub token: String,
    pub expires_at: String,
    pub repo: RepoInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingInvite {
    pub id: String,
    pub public_id: Option<String>,
    pub display_name: Option<String>,
    pub role: String,
    pub expires_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct InvitesResult {
    invites: Vec<PendingInvite>,
}

#[derive(Debug, Clone, Deserialize)]
struct MyInvitesResult {
    invites: Vec<MyInvite>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptInviteResult {
    pub team_id: String,
    pub role: String,
}

/// Đọc địa chỉ backend từ biến môi trường. Trả `None` → app chạy local (chưa cấu hình server).
pub fn configured_base_url() -> Option<String> {
    let raw = std::env::var("COOPNOTE_API_URL").ok()?;
    let url = raw.trim().trim_end_matches('/');
    if url.is_empty() {
        None
    } else {
        Some(url.to_string())
    }
}

#[derive(Debug, Clone)]
pub struct AuthApi {
    base_url: String,
    agent: ureq::Agent,
}

impl AuthApi {
    pub fn new(base_url: impl Into<String>) -> Self {
        let base_url = base_url.into().trim_end_matches('/').to_string();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            // Đọc body của 4xx để lấy mã lỗi thay vì chỉ có status.
            .http_status_as_error(false)
            .timeout_global(Some(TIMEOUT))
            .build()
            .into();

        Self { base_url, agent }
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn health(&self) -> Result<()> {
        let (status, text) = self.get("/healthz", None)?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn register(&self, email: &str, password: &str, display_name: Option<&str>) -> Result<()> {
        let (status, text) = self.post(
            "/auth/register",
            &serde_json::json!({
                "email": email,
                "password": password,
                "displayName": display_name,
            }),
            None,
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn verify(&self, token: &str) -> Result<()> {
        let (status, text) =
            self.post("/auth/verify", &serde_json::json!({ "token": token }), None)?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn login(
        &self,
        email: &str,
        password: &str,
        device_name: Option<&str>,
    ) -> Result<LoginResult> {
        let (status, text) = self.post(
            "/auth/login",
            &serde_json::json!({
                "email": email,
                "password": password,
                "deviceName": device_name,
            }),
            None,
        )?;
        parse(status, &text)
    }

    pub fn refresh(&self, refresh_token: &str) -> Result<RefreshResult> {
        let (status, text) = self.post(
            "/auth/refresh",
            &serde_json::json!({ "refreshToken": refresh_token }),
            None,
        )?;
        parse(status, &text)
    }

    pub fn logout(&self, access_token: &str) -> Result<()> {
        let (status, text) =
            self.post("/auth/logout", &serde_json::json!({}), Some(access_token))?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn forgot(&self, email: &str) -> Result<()> {
        let (status, text) = self.post(
            "/auth/password/forgot",
            &serde_json::json!({ "email": email }),
            None,
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn reset(&self, token: &str, password: &str) -> Result<()> {
        let (status, text) = self.post(
            "/auth/password/reset",
            &serde_json::json!({ "token": token, "password": password }),
            None,
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn me(&self, access_token: &str) -> Result<AuthUser> {
        let (status, text) = self.get("/me", Some(access_token))?;
        parse(status, &text)
    }

    /// Mở kênh SSE và gọi `on_event` mỗi khi server báo có push (blocking).
    ///
    /// Không phải polling: chỉ một kết nối, server ghi khi có việc. Hàm trả về khi
    /// server đóng kết nối, lỗi mạng, hoặc `should_stop()` trả true.
    pub fn stream_events(
        &self,
        access: &str,
        should_stop: impl Fn() -> bool,
        mut on_event: impl FnMut(&str),
    ) -> Result<()> {
        // Agent riêng: KHÔNG đặt timeout toàn cục, nếu không kết nối dài sẽ bị cắt.
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(None)
            .build()
            .into();

        let response = agent
            .get(&self.url("/events"))
            .header("authorization", &format!("Bearer {access}"))
            .header("accept", "text/event-stream")
            .call()
            .map_err(|err| AppError::Network(err.to_string()))?;

        let status = response.status().as_u16();
        if status != 200 {
            return Err(AppError::Network(format!("kênh sự kiện trả HTTP {status}")));
        }

        let reader = std::io::BufReader::new(response.into_body().into_reader());
        let mut data = String::new();
        for line in reader.lines() {
            if should_stop() {
                return Ok(());
            }
            let line = line.map_err(|err| AppError::Network(err.to_string()))?;
            if let Some(rest) = line.strip_prefix("data:") {
                data.push_str(rest.trim());
            } else if line.is_empty() && !data.is_empty() {
                on_event(&data);
                data.clear();
            }
        }
        Ok(())
    }

    pub fn devices(&self, access_token: &str) -> Result<Vec<DeviceInfo>> {
        let (status, text) = self.get("/me/devices", Some(access_token))?;
        let parsed: DevicesResult = parse(status, &text)?;
        Ok(parsed.devices)
    }

    // --- Team (M6a) ---

    pub fn teams(&self, access: &str) -> Result<Vec<TeamSummary>> {
        let (status, text) = self.get("/teams", Some(access))?;
        let parsed: TeamsResult = parse(status, &text)?;
        Ok(parsed.teams)
    }

    pub fn create_team(&self, access: &str, name: &str) -> Result<TeamSummary> {
        let (status, text) =
            self.post("/teams", &serde_json::json!({ "name": name }), Some(access))?;
        parse(status, &text)
    }

    pub fn team(&self, access: &str, team_id: &str) -> Result<TeamDetail> {
        let (status, text) = self.get(&format!("/teams/{team_id}"), Some(access))?;
        parse(status, &text)
    }

    pub fn invite_member(
        &self,
        access: &str,
        team_id: &str,
        public_id: &str,
        role: &str,
    ) -> Result<()> {
        let (status, text) = self.post(
            &format!("/teams/{team_id}/invites"),
            &serde_json::json!({ "publicId": public_id, "role": role }),
            Some(access),
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn remove_member(&self, access: &str, team_id: &str, user_id: &str) -> Result<()> {
        let (status, text) = self.delete(&format!("/teams/{team_id}/members/{user_id}"), access)?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn set_member_role(
        &self,
        access: &str,
        team_id: &str,
        user_id: &str,
        role: &str,
    ) -> Result<()> {
        let (status, text) = self.patch(
            &format!("/teams/{team_id}/members/{user_id}"),
            &serde_json::json!({ "role": role }),
            access,
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    pub fn transfer_owner(&self, access: &str, team_id: &str, user_id: &str) -> Result<()> {
        let (status, text) = self.post(
            &format!("/teams/{team_id}/owner"),
            &serde_json::json!({ "userId": user_id }),
            Some(access),
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    /// Lời mời đang chờ cho chính mình (thông báo trong tài khoản).
    pub fn my_invites(&self, access: &str) -> Result<Vec<MyInvite>> {
        let (status, text) = self.get("/me/invites", Some(access))?;
        let parsed: MyInvitesResult = parse(status, &text)?;
        Ok(parsed.invites)
    }

    pub fn accept_my_invite(&self, access: &str, invite_id: &str) -> Result<AcceptInviteResult> {
        let (status, text) = self.post(
            &format!("/me/invites/{invite_id}/accept"),
            &serde_json::json!({}),
            Some(access),
        )?;
        parse(status, &text)
    }

    pub fn decline_my_invite(&self, access: &str, invite_id: &str) -> Result<()> {
        let (status, text) = self.post(
            &format!("/me/invites/{invite_id}/decline"),
            &serde_json::json!({}),
            Some(access),
        )?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    /// Tra tên hiển thị theo ID công khai trước khi mời.
    pub fn lookup_user(&self, access: &str, public_id: &str) -> Result<UserLookup> {
        let (status, text) =
            self.get(&format!("/users/lookup?publicId={public_id}"), Some(access))?;
        parse(status, &text)
    }

    // --- Repo cá nhân (M6c) ---

    pub fn my_repo_setup(&self, access: &str) -> Result<PersonalRepoSetup> {
        let (status, text) = self.get("/me/repo/setup", Some(access))?;
        parse(status, &text)
    }

    pub fn bind_my_repo(&self, access: &str, full_name: Option<&str>) -> Result<RepoInfo> {
        let body = match full_name {
            Some(name) => serde_json::json!({ "fullName": name }),
            None => serde_json::json!({}),
        };
        let (status, text) = self.post("/me/repo", &body, Some(access))?;
        let parsed: RepoResult = parse(status, &text)?;
        Ok(parsed.repo)
    }

    /// Mint token cho đúng repo (≤1h). Server kiểm membership trước khi cấp.
    pub fn repo_token(&self, access: &str, repo_id: &str) -> Result<RepoToken> {
        let (status, text) = self.post(
            &format!("/repos/{repo_id}/token"),
            &serde_json::json!({}),
            Some(access),
        )?;
        parse(status, &text)
    }

    pub fn repo_setup(&self, access: &str, team_id: &str) -> Result<RepoSetup> {
        let (status, text) = self.get(&format!("/teams/{team_id}/repo/setup"), Some(access))?;
        parse(status, &text)
    }

    /// Gắn repo của team. `full_name = None` → server tự dò repo vừa tạo theo tên gợi ý
    /// (user account) hoặc tự tạo (organization).
    pub fn set_team_repo(
        &self,
        access: &str,
        team_id: &str,
        full_name: Option<&str>,
    ) -> Result<RepoInfo> {
        let body = match full_name {
            Some(name) => serde_json::json!({ "fullName": name }),
            None => serde_json::json!({}),
        };
        let (status, text) = self.post(&format!("/teams/{team_id}/repo"), &body, Some(access))?;
        let parsed: RepoResult = parse(status, &text)?;
        Ok(parsed.repo)
    }

    pub fn pending_invites(&self, access: &str, team_id: &str) -> Result<Vec<PendingInvite>> {
        let (status, text) = self.get(&format!("/teams/{team_id}/invites"), Some(access))?;
        let parsed: InvitesResult = parse(status, &text)?;
        Ok(parsed.invites)
    }

    pub fn cancel_invite(&self, access: &str, team_id: &str, invite_id: &str) -> Result<()> {
        let (status, text) =
            self.delete(&format!("/teams/{team_id}/invites/{invite_id}"), access)?;
        let _: serde_json::Value = parse(status, &text)?;
        Ok(())
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn post(
        &self,
        path: &str,
        body: &serde_json::Value,
        access: Option<&str>,
    ) -> Result<(u16, String)> {
        let mut request = self
            .agent
            .post(self.url(path))
            .header("content-type", "application/json");
        if let Some(token) = access {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let response = request.send_json(body).map_err(network_error)?;
        read(response)
    }

    fn get(&self, path: &str, access: Option<&str>) -> Result<(u16, String)> {
        let mut request = self.agent.get(self.url(path));
        if let Some(token) = access {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let response = request.call().map_err(network_error)?;
        read(response)
    }

    fn delete(&self, path: &str, access: &str) -> Result<(u16, String)> {
        let request = self
            .agent
            .delete(self.url(path))
            .header("authorization", format!("Bearer {access}"));
        let response = request.call().map_err(network_error)?;
        read(response)
    }

    fn patch(&self, path: &str, body: &serde_json::Value, access: &str) -> Result<(u16, String)> {
        let request = self
            .agent
            .patch(self.url(path))
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {access}"));
        let response = request.send_json(body).map_err(network_error)?;
        read(response)
    }
}

fn read(response: ureq::http::Response<ureq::Body>) -> Result<(u16, String)> {
    let status = response.status().as_u16();
    let text = response.into_body().read_to_string().unwrap_or_default();
    Ok((status, text))
}

fn network_error(err: ureq::Error) -> AppError {
    AppError::Network(err.to_string())
}

fn parse<T: DeserializeOwned>(status: u16, text: &str) -> Result<T> {
    if (200..300).contains(&status) {
        serde_json::from_str(text)
            .map_err(|e| AppError::Unsupported(format!("phản hồi API không đọc được: {e}")))
    } else {
        Err(status_error(status, text))
    }
}

fn status_error(status: u16, text: &str) -> AppError {
    let code = serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
        .unwrap_or_else(|| format!("http_{status}"));

    match status {
        401 => AppError::Auth(code),
        429 => AppError::RateLimited,
        400 | 422 => AppError::InvalidInput(code),
        _ => AppError::Unsupported(format!("api {status}: {code}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Server một lần: trả đúng 1 response, trả lại request thô để assert.
    fn mock_server(status: u16, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            stream
                .set_read_timeout(Some(Duration::from_secs(10)))
                .expect("timeout");
            let request = read_full_request(&mut stream);
            let response = format!(
                "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).expect("write");
            request
        });
        (format!("http://{addr}"), handle)
    }

    /// Đọc hết header + body theo content-length. Một lần `read()` không đủ:
    /// Windows loopback hay tách header và body thành 2 gói.
    fn read_full_request(stream: &mut std::net::TcpStream) -> String {
        let mut buf: Vec<u8> = Vec::new();
        let mut chunk = [0u8; 2048];

        let header_end = loop {
            let read = stream.read(&mut chunk).unwrap_or(0);
            if read == 0 {
                break None;
            }
            buf.extend_from_slice(&chunk[..read]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break Some(pos + 4);
            }
            if buf.len() > 64 * 1024 {
                break None;
            }
        };

        let Some(start) = header_end else {
            return String::from_utf8_lossy(&buf).to_string();
        };

        let content_length = String::from_utf8_lossy(&buf[..start])
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.eq_ignore_ascii_case("content-length") {
                    value.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0);

        if content_length > 0 {
            while buf.len() < start + content_length {
                let read = stream.read(&mut chunk).unwrap_or(0);
                if read == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..read]);
            }
        } else {
            // Không có content-length (chunked): đọc tới khi hết dữ liệu/timeout.
            stream
                .set_read_timeout(Some(Duration::from_millis(500)))
                .expect("timeout ngắn");
            loop {
                match stream.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => buf.extend_from_slice(&chunk[..read]),
                }
            }
        }

        String::from_utf8_lossy(&buf).to_string()
    }

    #[test]
    fn login_parses_tokens_and_user() {
        let body = r#"{"accessToken":"acc","refreshToken":"ref","user":{"id":"u1","email":"a@b.c","displayName":null,"verified":true,"createdAt":1}}"#;
        let (base, handle) = mock_server(200, body);
        let api = AuthApi::new(base);

        let result = api
            .login("a@b.c", "mat-khau-123", Some("pc"))
            .expect("login");
        assert_eq!(result.access_token, "acc");
        assert_eq!(result.refresh_token, "ref");
        assert!(result.user.verified);

        let request = handle.join().expect("join");
        assert!(
            request.starts_with("POST /auth/login "),
            "request: {request}"
        );
        assert!(request.contains("\"deviceName\""), "request: {request}");
        assert!(request.contains("\"pc\""), "request: {request}");
    }

    #[test]
    fn maps_401_to_auth_error_code() {
        let (base, handle) = mock_server(401, r#"{"error":"invalid_credentials"}"#);
        let api = AuthApi::new(base);

        let err = api
            .login("a@b.c", "sai-mat-khau-1", None)
            .expect_err("phải lỗi");
        assert_eq!(err.code(), "auth");
        assert!(err.to_string().contains("invalid_credentials"));
        handle.join().expect("join");
    }

    #[test]
    fn maps_429_to_rate_limited() {
        let (base, handle) = mock_server(429, r#"{"error":"rate_limited"}"#);
        let api = AuthApi::new(base);

        let err = api
            .login("a@b.c", "mat-khau-123", None)
            .expect_err("phải lỗi");
        assert_eq!(err.code(), "rate_limited");
        handle.join().expect("join");
    }

    #[test]
    fn me_sends_bearer_token() {
        let body =
            r#"{"id":"u1","email":"a@b.c","displayName":"An","verified":false,"createdAt":7}"#;
        let (base, handle) = mock_server(200, body);
        let api = AuthApi::new(base);

        let user = api.me("token-abc").expect("me");
        assert_eq!(user.display_name.as_deref(), Some("An"));

        let request = handle.join().expect("join");
        assert!(request.starts_with("GET /me "), "request: {request}");
        assert!(
            request
                .to_lowercase()
                .contains("authorization: bearer token-abc"),
            "request: {request}"
        );
    }

    #[test]
    fn connection_refused_is_network_error() {
        // Lấy một cổng rồi đóng ngay → không ai listen.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        drop(listener);

        let api = AuthApi::new(format!("http://{addr}"));
        let err = api.health().expect_err("phải lỗi mạng");
        assert_eq!(err.code(), "network");
    }
}
