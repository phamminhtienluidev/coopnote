use crate::state::AppState;
use coopnote_core::auth::{self, AuthStatus};
use coopnote_core::error::{AppError, Result};
use coopnote_core::markdown;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::{NoteDoc, SaveResult, TreeNode, Vault, VaultInfo};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};

/// Trạng thái đồng bộ hiển thị ở status bar. M6 sẽ làm cho nó sống.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub state: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incoming: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub id: String,
    pub path: String,
    pub title: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedEvent {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteUpdate {
    /// Khối frontmatter thô (đã có dấu `---`), `None` nếu file không có.
    pub frontmatter: Option<String>,
    pub body: String,
}

fn with_vault<T>(state: &State<'_, AppState>, f: impl FnOnce(&Vault) -> Result<T>) -> Result<T> {
    let guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = guard.as_ref().ok_or(AppError::NoVault)?;
    f(vault)
}

#[tauri::command]
pub fn vault_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<VaultInfo> {
    let vault = Vault::open(&path)?;
    let info = vault.info()?;
    let root = vault.root().to_path_buf();

    // Watcher mới cho vault mới; watcher cũ bị drop → thread cũ tự kết thúc khi channel đóng.
    let mut watcher = VaultWatcher::start(&root)?;
    let Some(events) = watcher.take_events() else {
        return Err(AppError::Unsupported("watcher không phát sự kiện".into()));
    };
    let mut watcher_guard = state
        .watcher
        .lock()
        .map_err(|_| AppError::Unsupported("watcher state bị poison".into()))?;
    *watcher_guard = Some(watcher);

    std::thread::spawn(move || {
        while let Ok(paths) = events.recv() {
            if app.emit("vault:changed", ChangedEvent { paths }).is_err() {
                break;
            }
        }
    });

    let mut guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    *guard = Some(vault);
    Ok(info)
}

#[tauri::command]
pub fn vault_tree(state: State<'_, AppState>) -> Result<Vec<TreeNode>> {
    with_vault(&state, |v| v.tree())
}

#[tauri::command]
pub fn vault_info(state: State<'_, AppState>) -> Result<VaultInfo> {
    with_vault(&state, |v| v.info())
}

#[tauri::command]
pub fn note_read(state: State<'_, AppState>, path: String) -> Result<NoteDoc> {
    with_vault(&state, |v| v.read(&path))
}

/// Lưu note: ghép frontmatter thô + body, chuẩn hoá markdown, ghi atomic.
#[tauri::command]
pub fn note_save(state: State<'_, AppState>, path: String, note: NoteUpdate) -> Result<SaveResult> {
    with_vault(&state, |v| {
        v.save_note(&path, note.frontmatter.as_deref(), &note.body)
    })
}

/// Phase 0: quét tuyến tính. M4 thay bằng SQLite FTS5 (ADR-006).
#[tauri::command]
pub fn search(
    state: State<'_, AppState>,
    q: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>> {
    let query = q.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let limit = limit.unwrap_or(30).clamp(1, 200);

    with_vault(&state, |vault| {
        let mut hits = Vec::new();
        for path in vault.notes()? {
            if hits.len() >= limit {
                break;
            }
            let doc = match vault.read(&path) {
                Ok(d) => d,
                Err(_) => continue,
            };
            if doc.title.to_lowercase().contains(&query) || doc.body.to_lowercase().contains(&query)
            {
                let snippet = doc
                    .body
                    .lines()
                    .find(|l| l.to_lowercase().contains(&query))
                    .unwrap_or("")
                    .trim()
                    .chars()
                    .take(160)
                    .collect::<String>();

                hits.push(SearchHit {
                    id: doc.id,
                    path: doc.path,
                    title: doc.title,
                    snippet,
                });
            }
        }
        Ok(hits)
    })
}

#[tauri::command]
pub fn sync_status(state: State<'_, AppState>) -> Result<SyncStatus> {
    let guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;

    let Some(vault) = guard.as_ref() else {
        return Ok(SyncStatus {
            state: "local".into(),
            message: "Chưa mở vault".into(),
            remote: None,
            incoming: None,
        });
    };

    Ok(SyncStatus {
        state: "local".into(),
        message: if vault.is_git_repo() {
            "chưa cấu hình remote".into()
        } else {
            "chưa phải git repo".into()
        },
        remote: None,
        incoming: None,
    })
}

#[tauri::command]
pub fn auth_status(state: State<'_, AppState>) -> AuthStatus {
    auth::current_status(state.secrets.as_ref())
}

/// Dùng cho guard của editor: markdown này có round-trip sạch qua dialect không?
#[tauri::command]
pub fn markdown_lossless(md: String) -> bool {
    markdown::is_lossless(&md)
}

#[tauri::command]
pub fn markdown_canonical(md: String) -> String {
    markdown::canonical_document(&md)
}
