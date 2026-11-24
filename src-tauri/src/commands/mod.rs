use crate::state::AppState;
use coopnote_core::auth::{self, AuthStatus};
use coopnote_core::error::{AppError, Result};
use coopnote_core::index::{Index, Page, SyncStats};
use coopnote_core::markdown;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::{
    fs as vault_fs, tree_from_paths, NoteDoc, SaveResult, TreeNode, Vault, VaultInfo,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager, State};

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub notes: usize,
    pub db_path: String,
    pub ready: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteUpdate {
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

/// `%APPDATA%/coopnote/vaults/<hash của đường dẫn vault>/index.sqlite`
///
/// Index nằm ngoài vault (ADR-003): binary, ghi liên tục, không được vào git.
pub fn index_db_path(app: &tauri::AppHandle, root: &Path) -> Result<PathBuf> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::Unsupported(format!("không lấy được app data dir: {err}")))?;
    let key = vault_fs::content_hash(root.to_string_lossy().as_bytes());
    Ok(base.join("vaults").join(key).join("index.sqlite"))
}

#[tauri::command]
pub fn vault_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<VaultInfo> {
    let vault = Vault::open(&path)?;
    let root = vault.root().to_path_buf();

    // Một lần quét duy nhất ở đây; sau đó cây file và số note lấy từ index.
    let db_path = index_db_path(&app, &root)?;
    let mut index = Index::open(&db_path)?;
    let stats = index.sync(&vault)?;
    let note_count = index.note_count()?;
    let info = VaultInfo {
        root: root.to_string_lossy().to_string(),
        name: root
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "vault".to_string()),
        note_count,
        is_git_repo: vault.is_git_repo(),
    };

    // Watcher: mỗi lần file đổi → sync index trước, rồi mới báo UI.
    let mut watcher = VaultWatcher::start(&root)?;
    let Some(events) = watcher.take_events() else {
        return Err(AppError::Unsupported("watcher không phát sự kiện".into()));
    };
    let app_for_watch = app.clone();
    std::thread::spawn(move || {
        while let Ok(paths) = events.recv() {
            if let Some(state) = app_for_watch.try_state::<AppState>() {
                if let Ok(vault_guard) = state.vault.lock() {
                    if let Some(vault) = vault_guard.as_ref() {
                        if let Ok(mut index_guard) = state.index.lock() {
                            if let Some(index) = index_guard.as_mut() {
                                let _ = index.sync(vault);
                            }
                        }
                    }
                }
            }
            if app_for_watch
                .emit("vault:changed", ChangedEvent { paths })
                .is_err()
            {
                break;
            }
        }
    });

    {
        let mut watcher_guard = state
            .watcher
            .lock()
            .map_err(|_| AppError::Unsupported("watcher state bị poison".into()))?;
        *watcher_guard = Some(watcher);
    }
    {
        let mut index_guard = state
            .index
            .lock()
            .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
        *index_guard = Some(index);
    }
    {
        let mut guard = state
            .vault
            .lock()
            .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
        *guard = Some(vault);
    }

    let _ = stats;
    Ok(info)
}

/// Cây file: ưu tiên index (không quét đĩa lần 2), fallback quét vault.
#[tauri::command]
pub fn vault_tree(state: State<'_, AppState>) -> Result<Vec<TreeNode>> {
    if let Ok(guard) = state.index.lock() {
        if let Some(index) = guard.as_ref() {
            if let Ok(paths) = index.paths() {
                return Ok(tree_from_paths(paths));
            }
        }
    }
    with_vault(&state, |v| v.tree())
}

#[tauri::command]
pub fn vault_info(state: State<'_, AppState>) -> Result<VaultInfo> {
    with_vault(&state, |v| v.info())
}

#[tauri::command]
pub fn index_status(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<IndexStatus> {
    let db_path = with_vault(&state, |v| index_db_path(&app, v.root()))?;
    let notes = state
        .index
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().and_then(|index| index.note_count().ok()))
        .unwrap_or(0);

    Ok(IndexStatus {
        notes,
        db_path: db_path.to_string_lossy().to_string(),
        ready: true,
    })
}

#[tauri::command]
pub fn index_sync(state: State<'_, AppState>) -> Result<SyncStats> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let mut index_guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = index_guard.as_mut().ok_or(AppError::NoVault)?;
    index.sync(vault)
}

#[tauri::command]
pub fn index_rebuild(state: State<'_, AppState>) -> Result<SyncStats> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let mut index_guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = index_guard.as_mut().ok_or(AppError::NoVault)?;
    index.rebuild(vault)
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

/// Sửa một prop (Kanban kéo thẻ, Table sửa cell) — chỉ đổi đúng dòng frontmatter.
#[tauri::command]
pub fn note_set_prop(
    state: State<'_, AppState>,
    path: String,
    key: String,
    value: String,
) -> Result<SaveResult> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;
    let result = vault.set_prop(&path, &key, &value)?;

    // Cập nhật index đúng 1 file để Table/Kanban thấy ngay.
    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync_one(vault, &path);
        }
    }

    Ok(result)
}

/// Dữ liệu Table/Kanban: phân trang + lọc theo status.
#[tauri::command]
pub fn table_page(
    state: State<'_, AppState>,
    status: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    sort: Option<String>,
) -> Result<Page> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;

    index.page(
        status.as_deref(),
        offset.unwrap_or(0),
        limit.unwrap_or(100).clamp(1, 500),
        sort.as_deref().unwrap_or("title"),
    )
}

/// Phase 0: quét tuyến tính. M4 thay bằng FTS5 trong index (ADR-006).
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

/// Guard của editor: markdown này có round-trip sạch qua dialect không?
#[tauri::command]
pub fn markdown_lossless(md: String) -> bool {
    markdown::is_lossless(&md)
}

#[tauri::command]
pub fn markdown_canonical(md: String) -> String {
    markdown::canonical_document(&md)
}

/// Dùng cho CLI `--index-report` và test: mở vault, index, in số liệu.
pub fn index_report(vault_path: &str, db_path: &Path) -> Result<SyncStats> {
    let vault = Vault::open(vault_path)?;
    let mut index = Index::open(db_path)?;
    index.sync(&vault)
}
