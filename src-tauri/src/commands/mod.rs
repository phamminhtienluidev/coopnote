use crate::state::AppState;
use coopnote_core::auth;
use coopnote_core::auth::api::{
    AcceptInviteResult, AuthUser, DeviceInfo, MyInvite, PendingInvite, RepoInfo, RepoSetup,
    TeamDetail, TeamSummary, UserLookup,
};
use coopnote_core::error::{AppError, Result};
use coopnote_core::git::{CommitInfo, GitRepo};
use coopnote_core::index::{Backlink, Index, OutLink, Page, SearchHitRow, SyncStats, TagCount};
use coopnote_core::markdown;
use coopnote_core::vault::watch::VaultWatcher;
use coopnote_core::vault::{
    fs as vault_fs, tree_from_paths, DeleteResult, NoteDoc, SaveResult, TrashEntry, TreeNode,
    Vault, VaultInfo,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;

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
    pub ahead: usize,
    pub behind: usize,
    pub configured: bool,
    pub merge_in_progress: bool,
    pub conflicts: Vec<coopnote_core::git::remote::ConflictInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team_id: Option<String>,
    /// Lần cuối thực sự kiểm tra remote (mtime của .git/FETCH_HEAD), giây epoch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked_at: Option<i64>,
}

/// Đọc mốc kiểm tra remote gần nhất từ `.git/FETCH_HEAD`.
fn last_checked_at(repo: &GitRepo) -> Option<i64> {
    let meta = std::fs::metadata(repo.git_dir().join("FETCH_HEAD")).ok()?;
    let modified = meta.modified().ok()?;
    let secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    i64::try_from(secs).ok()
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
    /// Hash nội dung lúc UI đọc file. Có → chặn ghi đè nếu file đã đổi bên ngoài.
    #[serde(default)]
    pub base_hash: Option<String>,
}

fn with_vault<T>(state: &State<'_, AppState>, f: impl FnOnce(&Vault) -> Result<T>) -> Result<T> {
    let guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = guard.as_ref().ok_or(AppError::NoVault)?;
    f(vault)
}

/// `%APPDATA%/<bundle id>/vaults/<hash đường dẫn vault>/index.sqlite`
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

    // M8: asset protocol chỉ đọc trong vault đang mở (cấp động, không mở toàn ổ đĩa).
    if let Err(err) = app.asset_protocol_scope().allow_directory(&root, true) {
        eprintln!("không cấp được asset scope cho {}: {err}", root.display());
    }

    // Một lần quét duy nhất ở đây; sau đó cây file và số note lấy từ index.
    let db_path = index_db_path(&app, &root)?;
    let mut index = Index::open(&db_path)?;
    index.sync(&vault)?;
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
                        if imported_files > 0 {
                            created.push(format!("__files__:{imported_files}"));
                        }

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

/// Nhập các file .md/.txt bên ngoài vào vault.
///
/// Mobile: dialog trả về `content://` — đọc qua AndroidFs của plugin-fs.
#[tauri::command]
pub fn vault_import_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<String>> {
    use std::io::Read;

    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let mut created: Vec<String> = Vec::new();
    let mut imported_files = 0usize;
    for path in paths {
        let mut opts = tauri_plugin_fs::OpenOptions::new();
        opts.read(true);
        let mut file = app
            .fs()
            .open(std::path::PathBuf::from(&path), opts)
            .map_err(|err| AppError::Unsupported(format!("không mở được file đã chọn: {err}")))?;

        // .zip → giải nén vào vault (giữ thư mục + ảnh).
        if path.to_lowercase().ends_with(".zip") {
            let mut archive = zip::ZipArchive::new(file)
                .map_err(|err| AppError::Unsupported(format!("zip không đọc được: {err}")))?;
            for index in 0..archive.len() {
                let mut entry = archive
                    .by_index(index)
                    .map_err(|err| AppError::Unsupported(format!("zip entry lỗi: {err}")))?;
                if entry.is_dir() {
                    continue;
                }
                let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                    continue; // chặn ../ và đường dẫn tuyệt đối
                };
                let rel = rel.to_string_lossy().replace('\\', "/");
                if rel.starts_with(".git/") || rel.starts_with(".trash/") {
                    continue;
                }
                let dest = vault.root().join(&rel);
                if let Some(dir) = dest.parent() {
                    std::fs::create_dir_all(dir)?;
                }
                let mut out = std::fs::File::create(&dest)?;
                std::io::copy(&mut entry, &mut out)?;
                imported_files += 1;
            }
            continue;
        }

        let mut raw = String::new();
        file.read_to_string(&mut raw).map_err(AppError::Io)?;

        let fallback = path
            .rsplit(['/', ':'])
            .next()
            .unwrap_or("Ghi chú nhập")
            .trim_end_matches(".md")
            .trim_end_matches(".markdown")
            .trim_end_matches(".txt")
            .to_string();

        let doc = vault.import_note(&fallback, &raw)?;
        created.push(doc.path);
    }

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync(vault);
        }
    }
    Ok(created)
}

/// Xuất toàn bộ vault thành file .zip (giữ thư mục + ảnh), bỏ .git/.trash.
#[tauri::command]
pub fn vault_export_zip(app: AppHandle, state: State<'_, AppState>, dest: String) -> Result<usize> {
    use zip::write::SimpleFileOptions;

    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;
    let root = vault.root().to_path_buf();

    let mut opts = tauri_plugin_fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    let file = app
        .fs()
        .open(std::path::PathBuf::from(&dest), opts)
        .map_err(|err| AppError::Unsupported(format!("không ghi được file đích: {err}")))?;

    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let mut count = 0usize;
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue; // .git, .trash
            }
            let path = entry.path();
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                stack.push(path);
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let Ok(rel) = path.strip_prefix(&root) else {
                continue;
            };
            let rel = rel.to_string_lossy().replace('\\', "/");
            zip.start_file(rel, options)
                .map_err(|err| AppError::Unsupported(format!("zip ghi lỗi: {err}")))?;
            let mut src = std::fs::File::open(&path)?;
            std::io::copy(&mut src, &mut zip)?;
            count += 1;
        }
    }

    zip.finish()
        .map_err(|err| AppError::Unsupported(format!("zip đóng lỗi: {err}")))?;
    Ok(count)
}

/// Xuất toàn bộ note thành **một file Markdown** tại đường dẫn người dùng chọn.
#[tauri::command]
pub fn vault_export_bundle(
    app: AppHandle,
    state: State<'_, AppState>,
    dest: String,
) -> Result<usize> {
    use std::io::Write;

    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let paths = vault.notes()?;
    let mut bundle = String::new();
    bundle.push_str("# coopnote — bản xuất\n\n");
    bundle.push_str(&format!("{} ghi chú.\n\n", paths.len()));
    for rel in &paths {
        bundle.push_str(&format!("<!-- {rel} -->\n\n"));
        let raw = std::fs::read_to_string(vault.root().join(rel)).unwrap_or_default();
        bundle.push_str(raw.trim_end());
        bundle.push_str("\n\n---\n\n");
    }

    let mut opts = tauri_plugin_fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    let mut file = app
        .fs()
        .open(std::path::PathBuf::from(&dest), opts)
        .map_err(|err| AppError::Unsupported(format!("không ghi được file đích: {err}")))?;
    file.write_all(bundle.as_bytes()).map_err(AppError::Io)?;
    file.flush().map_err(AppError::Io)?;

    Ok(paths.len())
}

/// Mở vault mặc định trong app data dir — dùng cho mobile (không có chọn thư mục).
#[tauri::command]
pub fn vault_open_default(app: AppHandle, state: State<'_, AppState>) -> Result<VaultInfo> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::Unsupported(format!("không lấy được app data dir: {err}")))?
        .join("vault");
    std::fs::create_dir_all(&dir)?;
    vault_open(app, state, dir.to_string_lossy().to_string())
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

/// Tạo ghi chú mới (tiêu đề mặc định "Ghi chú mới"), trả về nội dung để mở luôn.
///
/// `parent` có thể là note (`A.md` → tạo trong `A/`) hoặc thư mục có sẵn.
#[tauri::command]
pub fn note_create(
    state: State<'_, AppState>,
    title: Option<String>,
    parent: Option<String>,
) -> Result<NoteDoc> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let doc = vault.create_note(title.as_deref().unwrap_or("Ghi chú mới"), parent.as_deref())?;

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync_one(vault, &doc.path);
        }
    }
    Ok(doc)
}

/// Đổi tên note: đổi file, thư mục con cùng tên, và dòng H1.
#[tauri::command]
pub fn note_rename(state: State<'_, AppState>, path: String, title: String) -> Result<NoteDoc> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let doc = vault.rename_note(&path, &title)?;

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            // Đường dẫn đổi → quét lại (vault nhỏ, nhanh; tránh phải xoá tay).
            let _ = index.sync(vault);
        }
    }
    Ok(doc)
}

/// Nhân bản note (nội dung y nguyên).
#[tauri::command]
pub fn note_duplicate(state: State<'_, AppState>, path: String) -> Result<NoteDoc> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let doc = vault.duplicate_note(&path)?;
    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync_one(vault, &doc.path);
        }
    }
    Ok(doc)
}

/// Chuyển note (kèm note con) vào thùng rác `.trash/` — khôi phục được.
///
/// Không thể hoàn tác trong app; Git (nếu đã commit) là lưới an toàn duy nhất.
#[tauri::command]
pub fn note_delete(state: State<'_, AppState>, path: String) -> Result<DeleteResult> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let result = vault.trash_note(&path)?;

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            // File biến mất → sync xoá row + rebuild links/backlinks.
            let _ = index.sync(vault);
        }
    }
    Ok(result)
}

/// Lưu note: ghép frontmatter thô + body, chuẩn hoá markdown, ghi atomic.
#[tauri::command]
pub fn note_save(state: State<'_, AppState>, path: String, note: NoteUpdate) -> Result<SaveResult> {
    with_vault(&state, |v| {
        v.save_note_checked(
            &path,
            note.frontmatter.as_deref(),
            &note.body,
            note.base_hash.as_deref(),
        )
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

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync_one(vault, &path);
        }
    }

    Ok(result)
}

/// Xoá một prop khỏi frontmatter (nút × trong khối Properties).
#[tauri::command]
pub fn note_remove_prop(
    state: State<'_, AppState>,
    path: String,
    key: String,
) -> Result<SaveResult> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;
    let result = vault.remove_prop(&path, &key)?;

    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync_one(vault, &path);
        }
    }

    Ok(result)
}

#[tauri::command]
pub fn trash_list(state: State<'_, AppState>) -> Result<Vec<TrashEntry>> {
    with_vault(&state, |v| v.list_trash())
}

/// Khôi phục một mục trong thùng rác; trả về đường dẫn mới.
#[tauri::command]
pub fn trash_restore(state: State<'_, AppState>, id: String) -> Result<String> {
    let vault_guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let vault = vault_guard.as_ref().ok_or(AppError::NoVault)?;

    let restored = vault.restore_trash(&id)?;
    if let Ok(mut index_guard) = state.index.lock() {
        if let Some(index) = index_guard.as_mut() {
            let _ = index.sync(vault);
        }
    }
    Ok(restored)
}

#[tauri::command]
pub fn trash_purge(state: State<'_, AppState>, id: String) -> Result<()> {
    with_vault(&state, |v| v.purge_trash(&id))
}

#[tauri::command]
pub fn trash_empty(state: State<'_, AppState>) -> Result<()> {
    with_vault(&state, |v| v.empty_trash())
}

#[tauri::command]
pub fn tag_index(state: State<'_, AppState>) -> Result<Vec<TagCount>> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;
    index.tags()
}

/// Các note có thẻ này.
#[tauri::command]
pub fn notes_by_tag(state: State<'_, AppState>, tag: String) -> Result<Vec<Backlink>> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;
    index.notes_with_tag(&tag)
}

/// Tìm file trong vault theo tên (embed `![[ảnh.png]]`).
#[tauri::command]
pub fn asset_find(state: State<'_, AppState>, name: String) -> Result<Option<String>> {
    with_vault(&state, |v| v.find_asset(&name))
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

/// Tìm toàn văn bằng FTS5 (bỏ dấu tiếng Việt được nhờ tokenizer).
#[tauri::command]
pub fn search(
    state: State<'_, AppState>,
    q: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHitRow>> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;
    index.search(&q, limit.unwrap_or(30).clamp(1, 200))
}

/// Những note đang trỏ tới note này qua `[[...]]`.
#[tauri::command]
pub fn backlinks(state: State<'_, AppState>, path: String) -> Result<Vec<Backlink>> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;
    let meta = index
        .note_meta(&path)?
        .ok_or_else(|| AppError::NotFound(path.clone()))?;
    index.backlinks(&meta.id)
}

/// Các note mà note này trỏ tới bằng `[[...]]` (kèm link gãy).
#[tauri::command]
pub fn note_links(state: State<'_, AppState>, path: String) -> Result<Vec<OutLink>> {
    let guard = state
        .index
        .lock()
        .map_err(|_| AppError::Unsupported("index state bị poison".into()))?;
    let index = guard.as_ref().ok_or(AppError::NoVault)?;
    let meta = index
        .note_meta(&path)?
        .ok_or_else(|| AppError::NotFound(path.clone()))?;
    index.outgoing(&meta.id)
}

// ---------------------------------------------------------------------------
// M7 — Sync với remote (GitHub qua installation token hoặc file:// khi dev)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultSyncConfig {
    /// `team` | `personal` (file cũ chỉ có teamId → mặc định team).
    #[serde(default)]
    #[allow(dead_code)]
    kind: Option<String>,
    #[serde(default)]
    team_id: Option<String>,
    repo_id: String,
    remote: String,
}

const SYNC_CONFIG_FILE: &str = "coopnote-sync.json";

fn read_sync_config(repo: &GitRepo) -> Option<VaultSyncConfig> {
    let text = std::fs::read_to_string(repo.git_dir().join(SYNC_CONFIG_FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_sync_config(repo: &GitRepo, config: &VaultSyncConfig) -> Result<()> {
    let text = serde_json::to_string_pretty(config)
        .map_err(|err| AppError::Unsupported(format!("config sync: {err}")))?;
    vault_fs::atomic_write(&repo.git_dir().join(SYNC_CONFIG_FILE), text.as_bytes())
}

fn unconfigured_status(message: &str) -> SyncStatus {
    SyncStatus {
        state: "local".into(),
        message: message.to_string(),
        remote: None,
        incoming: None,
        ahead: 0,
        behind: 0,
        configured: false,
        merge_in_progress: false,
        conflicts: Vec::new(),
        team_id: None,
        last_checked_at: None,
    }
}

fn build_sync_status(root: &Path) -> Result<SyncStatus> {
    let Ok(repo) = GitRepo::open(root) else {
        return Ok(unconfigured_status("chưa phải git repo"));
    };
    let config = read_sync_config(&repo);
    let merging = repo.merge_in_progress();
    let conflicts = if merging {
        repo.conflicts().unwrap_or_default()
    } else {
        Vec::new()
    };
    let (ahead, behind) = repo.ahead_behind().unwrap_or((0, 0));
    let has_upstream = repo.has_upstream();

    let state = if merging {
        "conflict"
    } else if config.is_none() || !has_upstream {
        "local"
    } else if behind > 0 {
        "incoming"
    } else if ahead > 0 {
        "local"
    } else {
        "synced"
    };

    let message = if merging {
        format!("{} file xung đột", conflicts.len())
    } else if config.is_none() {
        "chưa gắn team/repo".to_string()
    } else if !has_upstream {
        "chưa kéo từ remote lần nào".to_string()
    } else if behind > 0 {
        format!("{behind} commit mới từ remote")
    } else if ahead > 0 {
        format!("{ahead} commit chưa đẩy")
    } else {
        "đã đồng bộ".to_string()
    };

    Ok(SyncStatus {
        state: state.into(),
        message,
        remote: config.as_ref().map(|value| value.remote.clone()),
        incoming: if behind > 0 {
            Some(behind as u32)
        } else {
            None
        },
        ahead,
        behind,
        configured: config.is_some(),
        merge_in_progress: merging,
        conflicts,
        team_id: config.and_then(|value| value.team_id),
        last_checked_at: last_checked_at(&repo),
    })
}

/// Token cho repo của team. Không cấu hình backend (dev, file:// remote) → None.
fn maybe_repo_token(state: &AppState, config: &VaultSyncConfig) -> Result<Option<String>> {
    let backend_configured = state
        .auth
        .lock()
        .map_err(|_| AppError::Unsupported("auth state bị poison".into()))?
        .api
        .is_some();
    if !backend_configured {
        return Ok(None);
    }
    let (api, access) = api_and_access(state)?;
    Ok(Some(api.repo_token(&access, &config.repo_id)?.token))
}

#[tauri::command]
pub fn sync_status(state: State<'_, AppState>) -> Result<SyncStatus> {
    let guard = state
        .vault
        .lock()
        .map_err(|_| AppError::Unsupported("vault state bị poison".into()))?;
    let Some(vault) = guard.as_ref() else {
        return Ok(unconfigured_status("chưa mở vault"));
    };
    build_sync_status(vault.root())
}

/// Gắn vault với repo của team: đặt remote + lưu config trong `.git`.
#[tauri::command]
pub fn sync_bind(state: State<'_, AppState>, team_id: String) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let (api, access) = api_and_access(&state)?;
    let setup = api.repo_setup(&access, &team_id)?;
    let repo_info = setup
        .repo
        .ok_or_else(|| AppError::Unsupported("team chưa có repo GitHub".into()))?;

    let repo = GitRepo::open_or_init(&root)?;
    let remote = format!("https://github.com/{}.git", repo_info.full_name);
    repo.set_remote(&remote)?;
    let config = VaultSyncConfig {
        kind: Some("team".into()),
        team_id: Some(team_id),
        repo_id: repo_info.id,
        remote,
    };
    write_sync_config(&repo, &config)?;

    // Gắn xong thì tải nội dung có sẵn ngay (repo rỗng thì bỏ qua, không chặn bind).
    if let Ok(token) = maybe_repo_token(&state, &config) {
        let _ = repo.pull(token.as_deref());
    }
    build_sync_status(&root)
}

#[tauri::command]
pub fn sync_personal_setup(
    state: State<'_, AppState>,
) -> Result<coopnote_core::auth::api::PersonalRepoSetup> {
    let (api, access) = api_and_access(&state)?;
    api.my_repo_setup(&access)
}

/// Gắn vault với repo cá nhân (M6c). `full_name = None` → server tự dò theo tên gợi ý.
#[tauri::command]
pub fn sync_bind_personal(
    state: State<'_, AppState>,
    full_name: Option<String>,
) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let (api, access) = api_and_access(&state)?;

    let repo_info = match full_name.as_deref() {
        Some(name) => api.bind_my_repo(&access, Some(name))?,
        None => {
            let setup = api.my_repo_setup(&access)?;
            match setup.repo {
                Some(existing) => existing,
                None => api.bind_my_repo(&access, None)?,
            }
        }
    };

    let repo = GitRepo::open_or_init(&root)?;
    let remote = format!("https://github.com/{}.git", repo_info.full_name);
    repo.set_remote(&remote)?;
    let config = VaultSyncConfig {
        kind: Some("personal".into()),
        team_id: None,
        repo_id: repo_info.id,
        remote,
    };
    write_sync_config(&repo, &config)?;

    if let Ok(token) = maybe_repo_token(&state, &config) {
        let _ = repo.pull(token.as_deref());
    }
    build_sync_status(&root)
}

#[tauri::command]
pub fn sync_pull(state: State<'_, AppState>) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    let config = read_sync_config(&repo)
        .ok_or_else(|| AppError::Unsupported("vault chưa gắn team/repo".into()))?;
    let token = maybe_repo_token(&state, &config)?;
    repo.pull(token.as_deref())?;
    build_sync_status(&root)
}

/// Chỉ tải ref về để biết có bao nhiêu commit mới. **Không** merge, không đụng file.
///
/// Đây là ranh giới sản phẩm: app không tự fetch/pull. Người dùng phải bấm.
#[tauri::command]
pub fn sync_check(state: State<'_, AppState>) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    let config = read_sync_config(&repo)
        .ok_or_else(|| AppError::Unsupported("vault chưa gắn team/repo".into()))?;
    let token = maybe_repo_token(&state, &config)?;
    repo.check_remote(token.as_deref())?;
    build_sync_status(&root)
}

#[tauri::command]
pub fn sync_push(state: State<'_, AppState>) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    let config = read_sync_config(&repo)
        .ok_or_else(|| AppError::Unsupported("vault chưa gắn team/repo".into()))?;
    // Đảm bảo mọi thay đổi đang có được commit trước khi đẩy.
    if repo.status()?.changed > 0 {
        repo.commit_all(&with_identity(&state, "coopnote: đồng bộ tự động"))?;
    }
    let token = maybe_repo_token(&state, &config)?;
    repo.push(token.as_deref())?;
    build_sync_status(&root)
}

#[tauri::command]
pub fn sync_conflicts(
    state: State<'_, AppState>,
) -> Result<Vec<coopnote_core::git::remote::ConflictInfo>> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.conflicts()
}

#[tauri::command]
pub fn sync_resolve(
    state: State<'_, AppState>,
    path: String,
    resolution: String,
    custom: Option<String>,
) -> Result<SyncStatus> {
    use coopnote_core::git::remote::Resolution;
    let parsed = match resolution.as_str() {
        "ours" => Resolution::Ours,
        "theirs" => Resolution::Theirs,
        "custom" => Resolution::Custom,
        other => {
            return Err(AppError::InvalidInput(format!(
                "cách giải quyết không hợp lệ: {other}"
            )))
        }
    };
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.resolve_conflict(&path, parsed, custom.as_deref())?;
    build_sync_status(&root)
}

#[tauri::command]
pub fn sync_finish_merge(
    state: State<'_, AppState>,
    message: Option<String>,
) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    repo.finish_merge(&message.unwrap_or_else(|| "coopnote: merge từ remote".into()))?;
    build_sync_status(&root)
}

/// Huỷ merge — chỉ chạy khi người dùng bấm (đây là chỗ duy nhất dùng reset cứng).
#[tauri::command]
pub fn sync_abort(state: State<'_, AppState>) -> Result<SyncStatus> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.abort_merge()?;
    build_sync_status(&root)
}

// ---------------------------------------------------------------------------
// M5.5 — Đăng nhập (backend chỉ giữ danh tính, không giữ nội dung note)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStateDto {
    /// Có `COOPNOTE_API_URL` không. Không có → app chạy local, không đăng nhập được.
    pub backend_configured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    pub signed_in: bool,
    pub needs_verification: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<AuthUser>,
}

fn auth_dto(auth: &crate::state::AuthState) -> AuthStateDto {
    AuthStateDto {
        backend_configured: auth.api.is_some(),
        base_url: auth.api.as_ref().map(|api| api.base_url().to_string()),
        signed_in: auth.access.is_some() && auth.user.is_some(),
        needs_verification: auth.user.as_ref().is_some_and(|user| !user.verified),
        user: auth.user.clone(),
    }
}

fn lock_auth<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, crate::state::AuthState>> {
    state
        .auth
        .lock()
        .map_err(|_| AppError::Unsupported("auth state bị poison".into()))
}

fn require_api(auth: &crate::state::AuthState) -> Result<coopnote_core::auth::api::AuthApi> {
    auth.api.clone().ok_or_else(|| {
        AppError::Unsupported("chưa cấu hình backend: đặt COOPNOTE_API_URL rồi mở lại app".into())
    })
}

/// Khôi phục phiên từ refresh token trong keyring (nếu có).
/// Access token còn dùng được; nếu chưa có thì refresh từ refresh token trong keyring.
fn current_or_refreshed_access(state: &AppState) -> Result<Option<String>> {
    if let Ok(auth) = state.auth.lock() {
        if let Some(access) = auth.access.clone() {
            return Ok(Some(access));
        }
    }
    refresh_access_token(state)
}

/// Refresh chủ động — dùng khi kênh SSE đứt và access token cũ đã hết hạn (15 phút).
fn refresh_access_token(state: &AppState) -> Result<Option<String>> {
    let (api, refresh) = {
        let auth = state
            .auth
            .lock()
            .map_err(|_| AppError::Unsupported("auth state bị poison".into()))?;
        let Some(api) = auth.api.clone() else {
            return Ok(None);
        };
        let Some(refresh) = state.secrets.get(auth::REFRESH_KEY)? else {
            return Ok(None);
        };
        (api, refresh)
    };

    match api.refresh(&refresh) {
        Ok(result) => {
            state
                .secrets
                .set(auth::REFRESH_KEY, &result.refresh_token)?;
            let mut auth = state
                .auth
                .lock()
                .map_err(|_| AppError::Unsupported("auth state bị poison".into()))?;
            auth.access = Some(result.access_token.clone());
            Ok(Some(result.access_token))
        }
        // Refresh chết (hết hạn / bị thu hồi) → coi như chưa đăng nhập.
        Err(AppError::Auth(_)) => {
            let _ = state.secrets.delete(auth::REFRESH_KEY);
            if let Ok(mut auth) = state.auth.lock() {
                auth.access = None;
                auth.user = None;
            }
            Ok(None)
        }
        Err(err) => Err(err),
    }
}

fn restore_session(state: &AppState) -> Result<()> {
    let mut auth = state
        .auth
        .lock()
        .map_err(|_| AppError::Unsupported("auth state bị poison".into()))?;
    if auth.user.is_some() && auth.access.is_some() {
        return Ok(());
    }
    let Some(api) = auth.api.clone() else {
        return Ok(());
    };
    let Some(refresh) = state.secrets.get(auth::REFRESH_KEY)? else {
        return Ok(());
    };

    match api.refresh(&refresh) {
        Ok(result) => {
            state
                .secrets
                .set(auth::REFRESH_KEY, &result.refresh_token)?;
            let user = api.me(&result.access_token)?;
            auth.access = Some(result.access_token);
            auth.user = Some(user);
            Ok(())
        }
        // Refresh chết (hết hạn / bị thu hồi) → coi như chưa đăng nhập.
        Err(AppError::Auth(_)) => {
            let _ = state.secrets.delete(auth::REFRESH_KEY);
            Ok(())
        }
        Err(err) => Err(err),
    }
}

/// Cấu hình hiện tại (địa chỉ server + nguồn). Không trả token.
#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> coopnote_core::settings::SettingsView {
    state.settings.view()
}

/// Đặt địa chỉ server. `url = None` → ngắt kết nối, app về chế độ local.
///
/// Đổi server là đổi nơi danh tính được xác thực, nên refresh token cũ bị xoá
/// và phiên trong RAM bị bỏ — không thể vô tình dùng token của server A cho server B.
#[tauri::command]
pub fn settings_set_api_url(
    state: State<'_, AppState>,
    url: Option<String>,
) -> Result<coopnote_core::settings::SettingsView> {
    if state.settings.view().env_override {
        return Err(AppError::Unsupported(
            "đang dùng COOPNOTE_API_URL từ biến môi trường — bỏ biến đó rồi mở lại app để đổi trong Cài đặt"
                .into(),
        ));
    }

    let normalized = match url.as_deref().map(str::trim) {
        Some("") | None => None,
        Some(raw) => Some(coopnote_core::settings::validate_api_url(raw)?),
    };

    let mut settings = state.settings.load();
    settings.api_url = normalized.clone();
    state.settings.save(&settings)?;

    let _ = state.secrets.delete(auth::REFRESH_KEY);
    {
        let mut auth = lock_auth(&state)?;
        auth.set_api(normalized);
    }

    Ok(state.settings.view())
}

/// Mở kênh nhận thông báo push (SSE).
///
/// Không polling: đúng một kết nối; server chỉ ghi khi có người push. Kênh đứt
/// thì nối lại sau 5 giây (nối lại kênh, không phải hỏi dữ liệu).
#[tauri::command]
pub fn sync_events_start(app: AppHandle, state: State<'_, AppState>) -> Result<()> {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    restore_session(&state)?;
    let mut auth = lock_auth(&state)?;
    if auth.events.is_some() {
        return Ok(());
    }
    // Không cần access ngay: vòng lặp tự lấy/refresh token trước mỗi lần nối.
    let Some(api) = auth.api.clone() else {
        return Ok(());
    };

    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = Arc::clone(&stop);
    let handle = app.clone();
    let thread = std::thread::spawn(move || {
        while !stop_thread.load(Ordering::Relaxed) {
            let Some(state) = handle.try_state::<AppState>() else {
                break;
            };
            // Dùng token hiện tại; nếu chưa có thì refresh.
            let token = match state.auth.lock() {
                Ok(guard) => guard.access.clone(),
                Err(_) => break,
            }
            .or_else(|| current_or_refreshed_access(state.inner()).unwrap_or(None));

            if let Some(token) = token {
                let _ = api.stream_events(
                    &token,
                    || stop_thread.load(Ordering::Relaxed),
                    |data| {
                        let _ = handle.emit("coopnote://remote-push", data.to_string());
                    },
                );
                // Kết nối đứt (mạng/token hết hạn): refresh trước khi nối lại.
                let _ = refresh_access_token(state.inner());
            }

            if stop_thread.load(Ordering::Relaxed) {
                break;
            }
            for _ in 0..50 {
                if stop_thread.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    });

    auth.events = Some(crate::state::EventsHandle::new(stop, thread));
    Ok(())
}

#[tauri::command]
pub fn auth_state(state: State<'_, AppState>) -> Result<AuthStateDto> {
    restore_session(&state)?;
    let auth = lock_auth(&state)?;
    Ok(auth_dto(&auth))
}

/// Kiểm tra backend có sống không (dùng cho màn đăng nhập).
#[tauri::command]
pub fn auth_check_backend(state: State<'_, AppState>) -> Result<bool> {
    let auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    api.health()?;
    Ok(true)
}

#[tauri::command]
pub fn auth_register(
    state: State<'_, AppState>,
    email: String,
    password: String,
    display_name: Option<String>,
) -> Result<AuthStateDto> {
    let auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    api.register(&email, &password, display_name.as_deref())?;
    Ok(auth_dto(&auth))
}

#[tauri::command]
pub fn auth_login(
    state: State<'_, AppState>,
    email: String,
    password: String,
    device_name: Option<String>,
) -> Result<AuthStateDto> {
    let mut auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    let result = api.login(&email, &password, device_name.as_deref())?;

    state
        .secrets
        .set(auth::REFRESH_KEY, &result.refresh_token)?;
    auth.access = Some(result.access_token);
    auth.user = Some(result.user);
    Ok(auth_dto(&auth))
}

#[tauri::command]
pub fn auth_verify(state: State<'_, AppState>, token: String) -> Result<AuthStateDto> {
    let mut auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    api.verify(&token)?;

    if let Some(access) = auth.access.clone() {
        if let Ok(user) = api.me(&access) {
            auth.user = Some(user);
        }
    }
    Ok(auth_dto(&auth))
}

#[tauri::command]
pub fn auth_logout(state: State<'_, AppState>) -> Result<AuthStateDto> {
    // Đang merge dở: xoá token thì không còn quyền để hoàn tất/huỷ merge, mà
    // worktree vẫn ở trạng thái nửa vời. Chặn trước, không chỉ cảnh báo ở UI.
    if let Ok(root) = vault_root(&state) {
        if let Ok(repo) = GitRepo::open(&root) {
            if repo.merge_in_progress() {
                return Err(AppError::InvalidInput(
                    "đang giải quyết xung đột đồng bộ — xử lý xong rồi mới đăng xuất".into(),
                ));
            }
        }
    }

    let mut auth = lock_auth(&state)?;
    auth.stop_events();
    if let (Some(api), Some(access)) = (auth.api.clone(), auth.access.clone()) {
        // Mất mạng vẫn phải đăng xuất local.
        let _ = api.logout(&access);
    }
    let _ = state.secrets.delete(auth::REFRESH_KEY);
    auth.access = None;
    auth.user = None;
    Ok(auth_dto(&auth))
}

#[tauri::command]
pub fn auth_forgot(state: State<'_, AppState>, email: String) -> Result<()> {
    let auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    api.forgot(&email)
}

#[tauri::command]
pub fn auth_reset(
    state: State<'_, AppState>,
    token: String,
    password: String,
) -> Result<AuthStateDto> {
    let mut auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    api.reset(&token, &password)?;

    // Reset thu hồi mọi session phía server → local cũng phải đăng xuất.
    let _ = state.secrets.delete(auth::REFRESH_KEY);
    auth.access = None;
    auth.user = None;
    Ok(auth_dto(&auth))
}

#[tauri::command]
pub fn auth_me(state: State<'_, AppState>) -> Result<AuthStateDto> {
    restore_session(&state)?;
    let auth = lock_auth(&state)?;
    Ok(auth_dto(&auth))
}

fn api_and_access(state: &AppState) -> Result<(coopnote_core::auth::api::AuthApi, String)> {
    restore_session(state)?;
    let auth = state
        .auth
        .lock()
        .map_err(|_| AppError::Unsupported("auth state bị poison".into()))?;
    let api = require_api(&auth)?;
    let access = auth
        .access
        .clone()
        .ok_or_else(|| AppError::Auth("unauthorized".into()))?;
    Ok((api, access))
}

// ---------------------------------------------------------------------------
// M6a — Team / invite / role (server kiểm tra quyền; client chỉ hiển thị)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn team_list(state: State<'_, AppState>) -> Result<Vec<TeamSummary>> {
    let (api, access) = api_and_access(&state)?;
    api.teams(&access)
}

#[tauri::command]
pub fn team_create(state: State<'_, AppState>, name: String) -> Result<TeamSummary> {
    let (api, access) = api_and_access(&state)?;
    api.create_team(&access, &name)
}

#[tauri::command]
pub fn team_get(state: State<'_, AppState>, team_id: String) -> Result<TeamDetail> {
    let (api, access) = api_and_access(&state)?;
    api.team(&access, &team_id)
}

#[tauri::command]
pub fn team_invite(
    state: State<'_, AppState>,
    team_id: String,
    public_id: String,
    role: String,
) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.invite_member(&access, &team_id, &public_id, &role)
}

#[tauri::command]
pub fn team_member_remove(
    state: State<'_, AppState>,
    team_id: String,
    user_id: String,
) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.remove_member(&access, &team_id, &user_id)
}

#[tauri::command]
pub fn team_member_role(
    state: State<'_, AppState>,
    team_id: String,
    user_id: String,
    role: String,
) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.set_member_role(&access, &team_id, &user_id, &role)
}

#[tauri::command]
pub fn team_transfer_owner(
    state: State<'_, AppState>,
    team_id: String,
    user_id: String,
) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.transfer_owner(&access, &team_id, &user_id)
}

#[tauri::command]
pub fn team_repo_setup(state: State<'_, AppState>, team_id: String) -> Result<RepoSetup> {
    let (api, access) = api_and_access(&state)?;
    api.repo_setup(&access, &team_id)
}

#[tauri::command]
pub fn team_repo_set(
    state: State<'_, AppState>,
    team_id: String,
    full_name: Option<String>,
) -> Result<RepoInfo> {
    let (api, access) = api_and_access(&state)?;
    api.set_team_repo(&access, &team_id, full_name.as_deref())
}

#[tauri::command]
pub fn team_invites(state: State<'_, AppState>, team_id: String) -> Result<Vec<PendingInvite>> {
    let (api, access) = api_and_access(&state)?;
    api.pending_invites(&access, &team_id)
}

#[tauri::command]
pub fn invite_cancel(state: State<'_, AppState>, team_id: String, invite_id: String) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.cancel_invite(&access, &team_id, &invite_id)
}

/// Lời mời đang chờ của chính tài khoản này (thông báo trong app).
#[tauri::command]
pub fn me_invites(state: State<'_, AppState>) -> Result<Vec<MyInvite>> {
    let (api, access) = api_and_access(&state)?;
    api.my_invites(&access)
}

#[tauri::command]
pub fn invite_accept(state: State<'_, AppState>, invite_id: String) -> Result<AcceptInviteResult> {
    let (api, access) = api_and_access(&state)?;
    api.accept_my_invite(&access, &invite_id)
}

#[tauri::command]
pub fn invite_decline(state: State<'_, AppState>, invite_id: String) -> Result<()> {
    let (api, access) = api_and_access(&state)?;
    api.decline_my_invite(&access, &invite_id)
}

#[tauri::command]
pub fn user_lookup(state: State<'_, AppState>, public_id: String) -> Result<UserLookup> {
    let (api, access) = api_and_access(&state)?;
    api.lookup_user(&access, &public_id)
}

#[tauri::command]
pub fn auth_devices(state: State<'_, AppState>) -> Result<Vec<DeviceInfo>> {
    restore_session(&state)?;
    let auth = lock_auth(&state)?;
    let api = require_api(&auth)?;
    let access = auth
        .access
        .clone()
        .ok_or_else(|| AppError::Auth("unauthorized".into()))?;
    api.devices(&access)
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

/// Lưu ảnh vào `.assets/` (M8). Dữ liệu base64 để tránh mảng số lớn qua IPC.
#[tauri::command]
pub fn asset_save(
    state: State<'_, AppState>,
    data_base64: String,
) -> Result<coopnote_core::assets::SavedAsset> {
    with_vault(&state, |vault| {
        coopnote_core::assets::save_asset_base64(vault.root(), &data_base64)
    })
}

/// Dùng cho CLI `--index-report` và test: mở vault, index, in số liệu.
pub fn index_report(vault_path: &str, db_path: &Path) -> Result<SyncStats> {
    let vault = Vault::open(vault_path)?;
    let mut index = Index::open(db_path)?;
    index.sync(&vault)
}

/// Dùng cho CLI `--search`: đo độ trễ tìm kiếm trên index có sẵn.
pub fn search_report(db_path: &Path, query: &str) -> Result<usize> {
    let index = Index::open(db_path)?;
    Ok(index.search(query, 20)?.len())
}

// ---------------------------------------------------------------------------
// M5 — Git local (lịch sử phiên bản)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusDto {
    pub is_repo: bool,
    pub changed: usize,
    pub untracked: usize,
    pub branch: Option<String>,
    pub head: Option<String>,
    /// Có repo Git ở thư mục cha → KHÔNG tự init để tránh commit nhầm.
    pub enclosing_repo: Option<String>,
}

/// Gắn trailer `Coopnote-Machine` vào commit để server biết máy nào vừa push.
/// Gắn trailer nhận dạng vào commit:
/// - `Coopnote-Account`: ai push (UI hiện "bản mới từ &lt;tên&gt;")
/// - `Coopnote-Machine`: máy nào push (khi một người dùng nhiều máy)
fn with_identity(state: &AppState, message: &str) -> String {
    let account = state
        .auth
        .lock()
        .ok()
        .and_then(|auth| auth.user.as_ref().and_then(|user| user.public_id.clone()));

    let mut text = format!(
        "{message}\n\nCoopnote-Machine: {}",
        state.settings.machine_id()
    );
    if let Some(id) = account {
        text.push_str(&format!("\nCoopnote-Account: {id}"));
    }
    text
}

fn vault_root(state: &State<'_, AppState>) -> Result<std::path::PathBuf> {
    with_vault(state, |v| Ok(v.root().to_path_buf()))
}

#[tauri::command]
pub fn git_status(state: State<'_, AppState>) -> Result<GitStatusDto> {
    let root = vault_root(&state)?;

    if !GitRepo::is_repo(&root) {
        return Ok(GitStatusDto {
            is_repo: false,
            changed: 0,
            untracked: 0,
            branch: None,
            head: None,
            enclosing_repo: GitRepo::enclosing_repo(&root).map(|p| p.to_string_lossy().to_string()),
        });
    }

    let repo = GitRepo::open(&root)?;
    let status = repo.status()?;
    Ok(GitStatusDto {
        is_repo: true,
        changed: status.changed,
        untracked: status.untracked,
        branch: status.branch,
        head: status.head,
        enclosing_repo: None,
    })
}

/// Bật lịch sử: init repo trong vault (không đụng repo khác).
#[tauri::command]
pub fn git_init(state: State<'_, AppState>) -> Result<()> {
    let root = vault_root(&state)?;
    if GitRepo::is_repo(&root) {
        return Ok(());
    }
    if let Some(outer) = GitRepo::enclosing_repo(&root) {
        return Err(AppError::Unsupported(format!(
            "thư mục này nằm trong repo Git khác ({}). Hãy chọn thư mục khác hoặc dùng repo đó.",
            outer.display()
        )));
    }
    GitRepo::open_or_init(&root)?;
    Ok(())
}

#[tauri::command]
pub fn git_commit(state: State<'_, AppState>, message: Option<String>) -> Result<Option<String>> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    let summary = repo.status()?;
    let text = message.unwrap_or_else(|| {
        format!(
            "cập nhật {} file{}",
            summary.changed,
            if summary.untracked > 0 {
                format!(" ({} mới)", summary.untracked)
            } else {
                String::new()
            }
        )
    });
    repo.commit_all(&with_identity(&state, &text))
}

#[tauri::command]
pub fn git_log(state: State<'_, AppState>, limit: Option<usize>) -> Result<Vec<CommitInfo>> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.log(limit.unwrap_or(30).clamp(1, 200))
}

#[tauri::command]
pub fn git_file_history(
    state: State<'_, AppState>,
    path: String,
    limit: Option<usize>,
) -> Result<Vec<CommitInfo>> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.file_history(&path, limit.unwrap_or(30).clamp(1, 200))
}

#[tauri::command]
pub fn git_file_at(state: State<'_, AppState>, path: String, commit: String) -> Result<String> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.file_at(&path, &commit)
}

/// Khôi phục 1 file về commit cũ — sau đó index phải cập nhật lại.
#[tauri::command]
pub fn git_restore(state: State<'_, AppState>, path: String, commit: String) -> Result<()> {
    let root = vault_root(&state)?;
    let repo = GitRepo::open(&root)?;
    repo.restore_file(&root, &path, &commit)?;

    if let Ok(vault_guard) = state.vault.lock() {
        if let Some(vault) = vault_guard.as_ref() {
            if let Ok(mut index_guard) = state.index.lock() {
                if let Some(index) = index_guard.as_mut() {
                    let _ = index.sync_one(vault, &path);
                }
            }
        }
    }
    Ok(())
}

/// Kiểm tra toàn vẹn object (tương đương `git fsck` ở mức đọc object).
#[tauri::command]
pub fn git_integrity(state: State<'_, AppState>) -> Result<usize> {
    let root = vault_root(&state)?;
    GitRepo::open(&root)?.integrity_check()
}

/// Dùng cho gate chaos trên CI: ghi + commit liên tục để bị kill giữa đường.
pub fn git_chaos(vault: &str, iterations: u32) -> Result<u32> {
    let root = Path::new(vault);
    std::fs::create_dir_all(root).map_err(AppError::Io)?;

    let repo = GitRepo::open_or_init(root)?;
    let note = root.join("chaos.md");

    for i in 0..iterations {
        let content = format!(
            "# chaos {i}\n\n{}\n\nghi chú lần {i}\n",
            "nội dung lặp để tạo diff ".repeat(8)
        );
        vault_fs::atomic_write(&note, content.as_bytes())?;
        repo.commit_all(&format!("chaos {i}"))?;
        std::thread::sleep(std::time::Duration::from_millis(2));
    }

    Ok(iterations)
}
