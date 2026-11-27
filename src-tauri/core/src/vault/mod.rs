pub mod dialect;
pub mod fs;
pub mod watch;

use crate::error::{AppError, Result};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Thư mục chứa note đã xoá — bắt đầu bằng '.' nên `walk` bỏ qua, không index.
pub const TRASH_DIR: &str = ".trash";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDoc {
    pub id: String,
    pub path: String,
    pub title: String,
    pub props: BTreeMap<String, String>,
    pub body: String,
    /// Khối frontmatter thô (kể cả dấu ---), giữ nguyên để ghi lại không mất định dạng.
    pub frontmatter: Option<String>,
    /// alse → file có cú pháp ngoài dialect, UI phải mở ở source mode (ADR-010).
    pub lossless: bool,
    /// Cấu trúc editor chưa biểu diễn được (table, image, html, footnote, heading>3).
    pub editor_gaps: Vec<String>,
    pub updated_at: u64,
    /// Hash nội dung lúc đọc — dùng làm `baseHash` khi lưu để phát hiện file bị
    /// sửa bên ngoài (không âm thầm ghi đè).
    pub hash: String,
}

/// Dữ liệu tối thiểu để index — KHÔNG chạy comrak (không cần lossless/gaps).
#[derive(Debug, Clone)]
pub struct IndexNote {
    pub id: String,
    pub path: String,
    pub title: String,
    pub props: BTreeMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub mtime: u64,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    /// Đường dẫn tương đối của note đã xoá.
    pub path: String,
    /// Số note con bị xoá kèm (nằm trong thư mục cùng tên với note).
    pub removed_children: usize,
}

/// Một mục trong thùng rác (thư mục `.trash/`, không hiện trong cây, không index).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    /// `"<stamp>/<đường dẫn gốc>"` — dùng cho restore/purge.
    pub id: String,
    pub path: String,
    pub deleted_at: u64,
    pub children: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Folder,
    Note,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub id: String,
    pub name: String,
    pub kind: NodeKind,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub root: String,
    pub name: String,
    pub note_count: usize,
    pub is_git_repo: bool,
}

/// Một vault = một thư mục trên đĩa. Không giữ cache trong struct này để
/// không bao giờ phục vụ dữ liệu cũ (index nằm ở tầng `index`, mốc M2).
pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        if !root.is_dir() {
            return Err(AppError::NotFound(root.to_string_lossy().to_string()));
        }
        Ok(Self {
            root: root.canonicalize().unwrap_or(root),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn is_git_repo(&self) -> bool {
        self.root.join(".git").exists()
    }

    pub fn info(&self) -> Result<VaultInfo> {
        Ok(VaultInfo {
            root: self.root.to_string_lossy().to_string(),
            name: self
                .root
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "vault".to_string()),
            note_count: self.notes()?.len(),
            is_git_repo: self.is_git_repo(),
        })
    }

    pub fn notes(&self) -> Result<Vec<String>> {
        fs::list_markdown(&self.root)
    }

    /// Đọc thô + tách frontmatter. Dùng chung cho `read` và `read_for_index`.
    fn load(&self, rel: &str) -> Result<(PathBuf, String, dialect::ParsedNote, String)> {
        let abs = fs::resolve_in_root(&self.root, rel)?;
        let raw = std::fs::read_to_string(&abs)?;
        let parsed = dialect::parse(&raw);
        let stem = Path::new(rel)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let title = dialect::display_title(&parsed, &stem);
        Ok((abs, raw, parsed, title))
    }

    fn note_id(rel: &str, parsed: &dialect::ParsedNote) -> String {
        parsed
            .frontmatter
            .get("id")
            .filter(|s| !s.trim().is_empty())
            .cloned()
            // M2 sẽ sinh ULID và ghi lại. Hiện tại: id dẫn xuất từ path, ổn định.
            .unwrap_or_else(|| format!("p:{}", fs::content_hash(rel.as_bytes())))
    }

    /// Đọc note cho UI: đầy đủ guard (lossless + editor_gaps) → tốn comrak.
    pub fn read(&self, rel: &str) -> Result<NoteDoc> {
        let (abs, raw, parsed, title) = self.load(rel)?;
        let (frontmatter, _) = crate::markdown::split_frontmatter(&raw);

        Ok(NoteDoc {
            id: Self::note_id(rel, &parsed),
            path: rel.to_string(),
            title,
            body: parsed.body.clone(),
            props: parsed.frontmatter.clone(),
            frontmatter: frontmatter.map(|s| s.to_string()),
            lossless: crate::markdown::is_lossless(&raw),
            editor_gaps: crate::markdown::editor_gaps(&parsed.body),
            updated_at: modified_ms(&abs),
            hash: fs::content_hash(raw.as_bytes()),
        })
    }

    /// Tạo ghi chú mới, **không ghi đè** file đang có.
    ///
    /// - `parent = None` → tạo ở gốc vault.
    /// - `parent = "A.md"` → tạo trong thư mục `A/` (note con của A).
    /// - `parent = "folder"` → tạo trong thư mục đó.
    ///
    /// `title` dùng làm tiêu đề H1 và tên file; ký tự không hợp lệ bị thay bằng `-`.
    pub fn create_note(&self, title: &str, parent: Option<&str>) -> Result<NoteDoc> {
        let title = normalize_title(title);
        let slug = note_slug(title);

        let dir = match parent.map(|p| p.trim_matches('/')) {
            None | Some("") => String::new(),
            Some(path) => {
                let path = path
                    .strip_suffix(".md")
                    .or_else(|| path.strip_suffix(".MD"))
                    .unwrap_or(path);
                if path
                    .split('/')
                    .any(|seg| seg.is_empty() || seg == "." || seg == "..")
                {
                    return Err(AppError::InvalidPath(format!(
                        "thư mục không hợp lệ: {path}"
                    )));
                }
                path.to_string()
            }
        };

        let base = if dir.is_empty() {
            self.root().to_path_buf()
        } else {
            fs::resolve_in_root(&self.root, &dir)?
        };
        std::fs::create_dir_all(&base)?;

        let mut file = format!("{slug}.md");
        let mut suffix = 2;
        while base.join(&file).exists() {
            if suffix > 999 {
                return Err(AppError::InvalidInput(
                    "quá nhiều ghi chú cùng tên trong thư mục".into(),
                ));
            }
            file = format!("{slug}-{suffix}.md");
            suffix += 1;
        }

        let rel = if dir.is_empty() {
            file.clone()
        } else {
            format!("{dir}/{file}")
        };
        let content = format!("# {title}\n\n");
        fs::atomic_write(&base.join(&file), content.as_bytes())?;
        self.read(&rel)
    }

    /// Đổi tên note: đổi tên file, đổi **thư mục con cùng tên** (nếu có), và thay
    /// dòng H1 đầu tiên (nếu có) bằng tiêu đề mới.
    pub fn rename_note(&self, rel: &str, new_title: &str) -> Result<NoteDoc> {
        let doc = self.read(rel)?;
        let title = normalize_title(new_title);
        let slug = note_slug(title);

        let (parent, old_file) = match rel.rsplit_once('/') {
            Some((p, n)) => (p.to_string(), n.to_string()),
            None => (String::new(), rel.to_string()),
        };
        let old_stem = old_file
            .strip_suffix(".md")
            .or_else(|| old_file.strip_suffix(".MD"))
            .unwrap_or(&old_file)
            .to_string();

        let base = if parent.is_empty() {
            self.root().to_path_buf()
        } else {
            fs::resolve_in_root(&self.root, &parent)?
        };

        let mut new_file = format!("{slug}.md");
        let mut suffix = 2;
        while new_file != old_file && base.join(&new_file).exists() {
            if suffix > 999 {
                return Err(AppError::InvalidInput(
                    "quá nhiều ghi chú cùng tên trong thư mục".into(),
                ));
            }
            new_file = format!("{slug}-{suffix}.md");
            suffix += 1;
        }

        let new_stem = new_file
            .trim_end_matches(".md")
            .trim_end_matches(".MD")
            .to_string();
        let old_dir = base.join(&old_stem);
        let new_dir = base.join(&new_stem);
        if old_dir.is_dir() {
            if new_dir.exists() && new_dir != old_dir {
                return Err(AppError::InvalidInput(format!(
                    "đã có thư mục \"{new_stem}\" trong vault"
                )));
            }
            if new_dir != old_dir {
                std::fs::rename(&old_dir, &new_dir)?;
            }
        }

        if new_file != old_file {
            std::fs::rename(base.join(&old_file), base.join(&new_file))?;
        }

        let new_rel = if parent.is_empty() {
            new_file.clone()
        } else {
            format!("{parent}/{new_file}")
        };

        // Đổi H1 ở dòng đầu (nếu có) — người dùng chọn "đổi cả tiêu đề".
        let body = if doc.body.trim_start().starts_with("# ") {
            match doc.body.split_once('\n') {
                Some((first, rest)) if first.trim_start().starts_with("# ") => {
                    format!("# {title}\n{rest}")
                }
                _ => format!("# {title}\n"),
            }
        } else {
            doc.body.clone()
        };
        if body != doc.body {
            self.save_note(&new_rel, doc.frontmatter.as_deref(), &body)?;
        }

        self.read(&new_rel)
    }

    fn trash_root(&self) -> PathBuf {
        self.root().join(TRASH_DIR)
    }

    fn new_trash_dir(&self) -> Result<(String, PathBuf)> {
        let root = self.trash_root();
        std::fs::create_dir_all(&root)?;
        // Giữ thùng rác ngoài Git mà không đụng .gitignore của người dùng.
        let ignore = root.join(".gitignore");
        if !ignore.exists() {
            let _ = std::fs::write(&ignore, "*\n!.gitignore\n");
        }
        let base = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        for i in 0..1000u32 {
            let name = if i == 0 {
                format!("{base}")
            } else {
                format!("{base}-{i}")
            };
            let dir = root.join(&name);
            if !dir.exists() {
                std::fs::create_dir_all(&dir)?;
                return Ok((name, dir));
            }
        }
        Err(AppError::Unsupported(
            "không tạo được thư mục thùng rác".into(),
        ))
    }

    /// Chuyển note (và thư mục con cùng tên) vào `.trash/` — khôi phục được.
    pub fn trash_note(&self, rel: &str) -> Result<DeleteResult> {
        let rel = rel.trim().trim_start_matches('/');
        if rel.is_empty() {
            return Err(AppError::InvalidInput("đường dẫn rỗng".into()));
        }
        if !rel.to_lowercase().ends_with(".md") {
            return Err(AppError::InvalidInput(
                "chỉ xoá được file .md trong vault".into(),
            ));
        }

        let abs = fs::resolve_in_root(&self.root, rel)?;
        if !abs.is_file() {
            return Err(AppError::NotFound(rel.to_string()));
        }

        let (parent, file) = match rel.rsplit_once('/') {
            Some((p, n)) => (p.to_string(), n.to_string()),
            None => (String::new(), rel.to_string()),
        };
        let stem = file
            .strip_suffix(".md")
            .or_else(|| file.strip_suffix(".MD"))
            .unwrap_or(&file)
            .to_string();
        let base = if parent.is_empty() {
            self.root().to_path_buf()
        } else {
            fs::resolve_in_root(&self.root, &parent)?
        };
        let child_dir = base.join(&stem);

        let removed_children = if child_dir.is_dir() {
            fs::list_markdown(&child_dir)?.len()
        } else {
            0
        };

        let (_stamp, dest_dir) = self.new_trash_dir()?;
        let dest_parent = if parent.is_empty() {
            dest_dir
        } else {
            let dir = dest_dir.join(&parent);
            std::fs::create_dir_all(&dir)?;
            dir
        };

        std::fs::rename(&abs, dest_parent.join(&file))?;
        if child_dir.is_dir() {
            std::fs::rename(&child_dir, dest_parent.join(&stem))?;
        }

        Ok(DeleteResult {
            path: rel.to_string(),
            removed_children,
        })
    }

    /// Tìm file bất kỳ trong vault theo **tên** (cho embed kiểu Obsidian `![[ảnh.png]]`).
    ///
    /// Ưu tiên file trong `_images/` hoặc `.assets/`. Bỏ qua `.git`, `.trash`.
    pub fn find_asset(&self, name: &str) -> Result<Option<String>> {
        let name = name.trim();
        if name.is_empty() || name.contains("..") || name.contains('/') || name.contains('\\') {
            return Ok(None);
        }
        let wanted = name.to_lowercase();
        let root = self.root();
        let mut best: Option<(u8, String)> = None;
        let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

        while let Some((dir, depth)) = stack.pop() {
            if depth > 16 {
                continue;
            }
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let file_type = match entry.file_type() {
                    Ok(t) => t,
                    Err(_) => continue,
                };
                let file_name = entry.file_name().to_string_lossy().to_string();
                let path = entry.path();
                if file_type.is_dir() {
                    if file_name.starts_with('.') {
                        continue;
                    }
                    stack.push((path, depth + 1));
                    continue;
                }
                if !file_type.is_file() || file_name.to_lowercase() != wanted {
                    continue;
                }
                let Ok(rel) = path.strip_prefix(root) else {
                    continue;
                };
                let rel = rel.to_string_lossy().replace('\\', "/");
                let score = if rel.contains("_images/") || rel.contains(".assets/") {
                    0
                } else {
                    1
                };
                match &best {
                    Some((old, _)) if *old <= score => {}
                    _ => best = Some((score, rel)),
                }
            }
        }

        Ok(best.map(|(_, rel)| rel))
    }

    /// Danh sách note trong thùng rác (mới nhất trước).
    pub fn list_trash(&self) -> Result<Vec<TrashEntry>> {
        let root = self.trash_root();
        if !root.is_dir() {
            return Ok(Vec::new());
        }

        let mut out: Vec<TrashEntry> = Vec::new();
        for entry in std::fs::read_dir(&root)? {
            let entry = entry?;
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let stamp = entry.file_name().to_string_lossy().to_string();
            if stamp.starts_with('.') {
                continue;
            }
            let deleted_at = stamp
                .split('-')
                .next()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let dir = entry.path();

            let files = fs::list_markdown(&dir)?;
            let all: std::collections::HashSet<String> = files.iter().cloned().collect();

            for rel in files {
                // Bỏ qua note con nằm trong thư mục cùng tên (đã tính là con của note cha).
                let parts: Vec<&str> = rel.split('/').collect();
                let mut is_child = false;
                for i in 1..parts.len() {
                    let parent_dir = parts[..i].join("/");
                    if all.contains(&format!("{parent_dir}.md")) {
                        is_child = true;
                        break;
                    }
                }
                if is_child {
                    continue;
                }

                let (parent, file) = match rel.rsplit_once('/') {
                    Some((p, n)) => (p.to_string(), n.to_string()),
                    None => (String::new(), rel.clone()),
                };
                let stem = file
                    .strip_suffix(".md")
                    .or_else(|| file.strip_suffix(".MD"))
                    .unwrap_or(&file)
                    .to_string();
                let child_dir = if parent.is_empty() {
                    dir.join(&stem)
                } else {
                    dir.join(&parent).join(&stem)
                };
                let children = if child_dir.is_dir() {
                    fs::list_markdown(&child_dir)?.len()
                } else {
                    0
                };

                out.push(TrashEntry {
                    id: format!("{stamp}/{rel}"),
                    path: rel,
                    deleted_at,
                    children,
                });
            }
        }

        out.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at).then(a.path.cmp(&b.path)));
        Ok(out)
    }

    /// Khôi phục một mục trong thùng rác; trả về đường dẫn mới (có thể thêm `-2`).
    pub fn restore_trash(&self, id: &str) -> Result<String> {
        let (stamp, rel) = id
            .split_once('/')
            .ok_or_else(|| AppError::InvalidPath(id.to_string()))?;
        if stamp.is_empty() || stamp.contains("..") {
            return Err(AppError::InvalidPath(id.to_string()));
        }
        let rel = rel.trim_start_matches('/');
        if rel.is_empty() || !rel.to_lowercase().ends_with(".md") {
            return Err(AppError::InvalidInput("mục thùng rác không hợp lệ".into()));
        }

        let trash_dir = self.trash_root().join(stamp);
        let src = fs::resolve_in_root(&trash_dir, rel)?;
        if !src.is_file() {
            return Err(AppError::NotFound(id.to_string()));
        }

        let (parent, file) = match rel.rsplit_once('/') {
            Some((p, n)) => (p.to_string(), n.to_string()),
            None => (String::new(), rel.to_string()),
        };
        let stem = file
            .strip_suffix(".md")
            .or_else(|| file.strip_suffix(".MD"))
            .unwrap_or(&file)
            .to_string();

        // Chọn đích không trùng tên.
        let mut new_file = file.clone();
        let mut new_stem = stem.clone();
        let mut suffix = 2;
        loop {
            let candidate = if parent.is_empty() {
                new_file.clone()
            } else {
                format!("{parent}/{new_file}")
            };
            let dest = fs::resolve_in_root(&self.root, &candidate)?;
            if !dest.exists() {
                break;
            }
            new_file = format!("{stem}-{suffix}.md");
            new_stem = format!("{stem}-{suffix}");
            suffix += 1;
            if suffix > 999 {
                return Err(AppError::InvalidInput(
                    "quá nhiều note cùng tên khi khôi phục".into(),
                ));
            }
        }

        let new_rel = if parent.is_empty() {
            new_file.clone()
        } else {
            format!("{parent}/{new_file}")
        };
        let dest = fs::resolve_in_root(&self.root, &new_rel)?;
        if let Some(dir) = dest.parent() {
            std::fs::create_dir_all(dir)?;
        }

        let src_dir = if parent.is_empty() {
            trash_dir.join(&stem)
        } else {
            trash_dir.join(&parent).join(&stem)
        };
        let dest_dir = if parent.is_empty() {
            self.root().join(&new_stem)
        } else {
            self.root().join(&parent).join(&new_stem)
        };
        if src_dir.is_dir() && dest_dir.exists() {
            return Err(AppError::InvalidInput(format!(
                "đã có thư mục \"{new_stem}\" trong vault"
            )));
        }

        std::fs::rename(&src, &dest)?;
        if src_dir.is_dir() {
            std::fs::rename(&src_dir, &dest_dir)?;
        }

        Ok(new_rel)
    }

    /// Xoá vĩnh viễn một mục trong thùng rác.
    pub fn purge_trash(&self, id: &str) -> Result<()> {
        let stamp = id
            .split_once('/')
            .map(|(s, _)| s)
            .ok_or_else(|| AppError::InvalidPath(id.to_string()))?;
        if stamp.is_empty() || stamp.contains("..") {
            return Err(AppError::InvalidPath(id.to_string()));
        }
        let dir = self.trash_root().join(stamp);
        if dir.is_dir() {
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    /// Dọn sạch thùng rác.
    pub fn empty_trash(&self) -> Result<()> {
        let dir = self.trash_root();
        if dir.is_dir() {
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    /// Nhập nội dung có sẵn thành note mới ở gốc vault (giữ nguyên bytes).
    ///
    /// Tên file lấy từ heading `# ...` đầu tiên; không có thì dùng `fallback_title`.
    pub fn import_note(&self, fallback_title: &str, raw: &str) -> Result<NoteDoc> {
        let heading = raw
            .lines()
            .find_map(|line| line.strip_prefix("# ").map(str::trim))
            .filter(|text| !text.is_empty())
            .map(str::to_string);
        let title = heading.unwrap_or_else(|| normalize_title(fallback_title).to_string());
        let slug = note_slug(&title);

        let mut file = format!("{slug}.md");
        let mut suffix = 2;
        while self.root().join(&file).exists() {
            if suffix > 999 {
                return Err(AppError::InvalidInput(
                    "quá nhiều note cùng tên khi nhập".into(),
                ));
            }
            file = format!("{slug}-{suffix}.md");
            suffix += 1;
        }

        fs::atomic_write(&self.root().join(&file), raw.as_bytes())?;
        self.read(&file)
    }

    /// Nhân bản một note (byte-identical, không copy note con), tên `<stem>-copy`.
    pub fn duplicate_note(&self, rel: &str) -> Result<NoteDoc> {
        let abs = fs::resolve_in_root(&self.root, rel)?;
        if !abs.is_file() {
            return Err(AppError::NotFound(rel.to_string()));
        }
        let bytes = std::fs::read(&abs)?;

        let (parent, file) = match rel.rsplit_once('/') {
            Some((p, n)) => (p.to_string(), n.to_string()),
            None => (String::new(), rel.to_string()),
        };
        let stem = file
            .strip_suffix(".md")
            .or_else(|| file.strip_suffix(".MD"))
            .unwrap_or(&file)
            .to_string();
        let base = if parent.is_empty() {
            self.root().to_path_buf()
        } else {
            fs::resolve_in_root(&self.root, &parent)?
        };

        let mut new_file = format!("{stem}-copy.md");
        let mut suffix = 2;
        while base.join(&new_file).exists() {
            if suffix > 999 {
                return Err(AppError::InvalidInput("quá nhiều bản sao cùng tên".into()));
            }
            new_file = format!("{stem}-copy-{suffix}.md");
            suffix += 1;
        }

        fs::atomic_write(&base.join(&new_file), &bytes)?;
        let new_rel = if parent.is_empty() {
            new_file
        } else {
            format!("{parent}/{new_file}")
        };
        self.read(&new_rel)
    }

    /// Xoá note khỏi đĩa. Nếu có thư mục con cùng tên (Notion-style) thì xoá
    /// luôn toàn bộ note con trong đó.
    ///
    /// Trả về số note con đã xoá kèm để UI báo lại cho người dùng.
    pub fn delete_note(&self, rel: &str) -> Result<DeleteResult> {
        let rel = rel.trim().trim_start_matches('/');
        if rel.is_empty() {
            return Err(AppError::InvalidInput("đường dẫn rỗng".into()));
        }
        let lower = rel.to_lowercase();
        if !lower.ends_with(".md") {
            return Err(AppError::InvalidInput(
                "chỉ xoá được file .md trong vault".into(),
            ));
        }

        let abs = fs::resolve_in_root(&self.root, rel)?;
        if !abs.is_file() {
            return Err(AppError::NotFound(rel.to_string()));
        }

        // `A.md` → thư mục con `A/` nằm cạnh nó.
        let (parent, file) = match rel.rsplit_once('/') {
            Some((p, n)) => (p.to_string(), n.to_string()),
            None => (String::new(), rel.to_string()),
        };
        let stem = file
            .strip_suffix(".md")
            .or_else(|| file.strip_suffix(".MD"))
            .unwrap_or(&file)
            .to_string();
        let base = if parent.is_empty() {
            self.root().to_path_buf()
        } else {
            fs::resolve_in_root(&self.root, &parent)?
        };
        let child_dir = base.join(&stem);

        let removed_children = if child_dir.is_dir() {
            fs::list_markdown(&child_dir)?.len()
        } else {
            0
        };

        std::fs::remove_file(&abs)?;
        if child_dir.is_dir() {
            std::fs::remove_dir_all(&child_dir)?;
        }

        Ok(DeleteResult {
            path: rel.to_string(),
            removed_children,
        })
    }

    /// Đọc note để index: bỏ toàn bộ bước comrak → nhanh hơn nhiều khi quét 10k file.
    pub fn read_for_index(&self, rel: &str) -> Result<IndexNote> {
        let (_abs, _raw, parsed, title) = self.load(rel)?;
        Ok(IndexNote {
            id: Self::note_id(rel, &parsed),
            path: rel.to_string(),
            title,
            props: parsed.frontmatter,
            body: parsed.body,
        })
    }

    /// Sửa **đúng một dòng** frontmatter, giữ nguyên byte phần còn lại (kể cả CRLF,
    /// thứ tự key, quote, body). Đây là nền của Kanban: kéo thẻ không được làm
    /// format lại cả file (gate M3).
    pub fn set_prop(&self, rel: &str, key: &str, value: &str) -> Result<SaveResult> {
        if key.is_empty() || key.contains(':') || key.contains('\n') {
            return Err(AppError::InvalidPath(format!("key không hợp lệ: {key:?}")));
        }
        if value.contains('\n') {
            return Err(AppError::Unsupported(
                "giá trị prop không được chứa xuống dòng".into(),
            ));
        }

        let abs = fs::resolve_in_root(&self.root, rel)?;
        let raw = std::fs::read_to_string(&abs)?;
        let eol = if raw.contains("\r\n") { "\r\n" } else { "\n" };

        let mut lines: Vec<String> = raw.split_inclusive('\n').map(str::to_string).collect();

        // Tìm khối frontmatter ở đầu file.
        let fm_open = lines
            .first()
            .map(|l| l.trim_end_matches(['\r', '\n']) == "---")
            .unwrap_or(false);

        let text = if fm_open {
            let close = lines
                .iter()
                .enumerate()
                .skip(1)
                .find(|(_, l)| l.trim_end_matches(['\r', '\n']) == "---")
                .map(|(i, _)| i);

            match close {
                Some(close_idx) => {
                    let existing = (1..close_idx)
                        .find(|&i| lines[i].trim_start().starts_with(&format!("{key}:")));

                    match existing {
                        Some(i) => {
                            let had_eol = lines[i].ends_with('\n');
                            lines[i] = if had_eol {
                                format!("{key}: {value}{eol}")
                            } else {
                                format!("{key}: {value}")
                            };
                        }
                        None => {
                            lines.insert(close_idx, format!("{key}: {value}{eol}"));
                        }
                    }
                    lines.concat()
                }
                None => {
                    // Có `---` mở nhưng không đóng → coi như không có frontmatter.
                    format!("---{eol}{key}: {value}{eol}---{eol}{eol}{raw}")
                }
            }
        } else {
            format!("---{eol}{key}: {value}{eol}---{eol}{eol}{raw}")
        };

        fs::atomic_write(&abs, text.as_bytes())?;
        Ok(SaveResult {
            mtime: modified_ms(&abs),
            hash: fs::content_hash(text.as_bytes()),
        })
    }

    /// Xoá một prop khỏi frontmatter (chỉ đúng dòng đó). Nếu không còn prop nào,
    /// xoá luôn khối `---` để file không còn frontmatter rỗng.
    pub fn remove_prop(&self, rel: &str, key: &str) -> Result<SaveResult> {
        if key.is_empty() || key.contains(':') || key.contains('\n') {
            return Err(AppError::InvalidPath(format!("key không hợp lệ: {key:?}")));
        }

        let abs = fs::resolve_in_root(&self.root, rel)?;
        let raw = std::fs::read_to_string(&abs)?;

        let lines: Vec<String> = raw.split_inclusive('\n').map(str::to_string).collect();
        let fm_open = lines
            .first()
            .map(|l| l.trim_end_matches(['\r', '\n']) == "---")
            .unwrap_or(false);
        if !fm_open {
            return Ok(SaveResult {
                mtime: modified_ms(&abs),
                hash: fs::content_hash(raw.as_bytes()),
            });
        }

        let close_idx = lines
            .iter()
            .enumerate()
            .skip(1)
            .find(|(_, l)| l.trim_end_matches(['\r', '\n']) == "---")
            .map(|(i, _)| i);
        let Some(close_idx) = close_idx else {
            return Ok(SaveResult {
                mtime: modified_ms(&abs),
                hash: fs::content_hash(raw.as_bytes()),
            });
        };

        let needle = format!("{key}:");
        let mut kept: Vec<String> = Vec::with_capacity(lines.len());
        for (i, line) in lines.iter().enumerate() {
            let inside = i > 0 && i < close_idx;
            if inside && line.trim_start().starts_with(&needle) {
                continue;
            }
            kept.push(line.clone());
        }

        if kept.len() == lines.len() {
            // Không có prop này → không ghi, trả nguyên trạng.
            return Ok(SaveResult {
                mtime: modified_ms(&abs),
                hash: fs::content_hash(raw.as_bytes()),
            });
        }

        // Sau khi xoá, khối frontmatter còn trống? (chỉ còn dòng mở và dòng đóng)
        let new_close = kept
            .iter()
            .enumerate()
            .skip(1)
            .find(|(_, l)| l.trim_end_matches(['\r', '\n']) == "---")
            .map(|(i, _)| i);

        let text = match new_close {
            Some(1) => {
                // Bỏ luôn khối `--- … ---` và các dòng trống ngay sau nó.
                let mut body = String::new();
                let mut started = false;
                for line in kept.iter().skip(2) {
                    if !started {
                        if line.trim().is_empty() {
                            continue;
                        }
                        started = true;
                    }
                    body.push_str(line);
                }
                body
            }
            _ => kept.concat(),
        };

        fs::atomic_write(&abs, text.as_bytes())?;
        Ok(SaveResult {
            mtime: modified_ms(&abs),
            hash: fs::content_hash(text.as_bytes()),
        })
    }

    /// Ghi toàn bộ nội dung markdown (đã chuẩn hoá) — atomic, không bao giờ truncate trước.
    pub fn save(&self, rel: &str, markdown: &str) -> Result<SaveResult> {
        let abs = fs::resolve_in_root(&self.root, rel)?;
        let canonical = crate::markdown::canonical_document(markdown);
        fs::atomic_write(&abs, canonical.as_bytes())?;
        Ok(SaveResult {
            mtime: modified_ms(&abs),
            hash: fs::content_hash(canonical.as_bytes()),
        })
    }

    /// Lưu từ editor: frontmatter thô giữ nguyên + body (đã hoặc chưa chuẩn hoá).
    pub fn save_note(
        &self,
        rel: &str,
        frontmatter: Option<&str>,
        body: &str,
    ) -> Result<SaveResult> {
        let document = match frontmatter {
            Some(fm) => format!("{fm}\n\n{body}"),
            None => body.to_string(),
        };
        self.save(rel, &document)
    }

    /// Như `save_note` nhưng kiểm tra file có bị sửa bên ngoài từ lúc đọc hay không.
    ///
    /// `base_hash = None` → giữ hành vi cũ (dùng cho test/import).
    /// `base_hash = Some(h)` → nếu file trên đĩa hiện có hash khác `h` thì trả
    /// `AppError::Conflict` và **không ghi gì**. File đã bị xoá thì cho phép tạo lại.
    pub fn save_note_checked(
        &self,
        rel: &str,
        frontmatter: Option<&str>,
        body: &str,
        base_hash: Option<&str>,
    ) -> Result<SaveResult> {
        if let Some(expected) = base_hash {
            let abs = fs::resolve_in_root(&self.root, rel)?;
            let current = std::fs::read(&abs)
                .map(|bytes| fs::content_hash(&bytes))
                .ok();
            if current.as_deref() != Some(expected) {
                // Khác nội dung, hoặc file đã bị xoá/đổi tên bên ngoài → không tự ghi.
                return Err(AppError::Conflict(rel.to_string()));
            }
        }
        self.save_note(rel, frontmatter, body)
    }

    pub fn tree(&self) -> Result<Vec<TreeNode>> {
        Ok(tree_from_paths(self.notes()?))
    }
}

/// Dựng cây thư mục từ danh sách path tương đối.
/// Tách khỏi `Vault` để tầng index dùng lại mà không phải quét đĩa lần nữa.
pub fn tree_from_paths(paths: Vec<String>) -> Vec<TreeNode> {
    let mut trie = Trie::default();
    for rel in paths {
        trie.insert(&rel);
    }
    trie.into_nodes("")
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Default)]
struct Trie {
    children: BTreeMap<String, Trie>,
    is_note: bool,
}

impl Trie {
    fn insert(&mut self, rel: &str) {
        let mut node = self;
        for part in rel.split('/').filter(|p| !p.is_empty()) {
            node = node.children.entry(part.to_string()).or_default();
        }
        node.is_note = true;
    }

    fn into_nodes(self, prefix: &str) -> Vec<TreeNode> {
        let mut out: Vec<TreeNode> = Vec::new();

        for (name, child) in self.children {
            let path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };

            if child.is_note && child.children.is_empty() {
                let stem = name
                    .strip_suffix(".md")
                    .or_else(|| name.strip_suffix(".MD"))
                    .unwrap_or(&name);
                out.push(TreeNode {
                    id: format!("n:{path}"),
                    name: stem.to_string(),
                    kind: NodeKind::Note,
                    path,
                    children: None,
                });
            } else {
                let children = child.into_nodes(&path);
                out.push(TreeNode {
                    id: format!("f:{path}"),
                    name,
                    kind: NodeKind::Folder,
                    path,
                    children: Some(children),
                });
            }
        }

        // Notion-style: note `X` + thư mục `X` cùng cấp → gộp con vào note.
        let mut notes: Vec<TreeNode> = Vec::new();
        let mut folders: BTreeMap<String, TreeNode> = BTreeMap::new();
        for node in out.drain(..) {
            if node.kind == NodeKind::Folder {
                folders.insert(node.name.clone(), node);
            } else {
                notes.push(node);
            }
        }
        for note in notes.iter_mut() {
            if let Some(folder) = folders.remove(&note.name) {
                note.children = folder.children;
            }
        }
        let mut out: Vec<TreeNode> = notes;
        out.extend(folders.into_values());

        // Thư mục trước, file sau; trong cùng loại thì theo alphabet.
        out.sort_by(|a, b| {
            let rank = |k: &NodeKind| match k {
                NodeKind::Folder => 0,
                NodeKind::Note => 1,
            };
            rank(&a.kind)
                .cmp(&rank(&b.kind))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault_with(files: &[(&str, &str)]) -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().expect("tempdir");
        for (rel, content) in files {
            let path = dir.path().join(rel);
            std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
            std::fs::write(path, content).expect("write");
        }
        let vault = Vault::open(dir.path()).expect("open vault");
        (dir, vault)
    }

    #[test]
    fn tree_groups_folders_before_notes() {
        let (_dir, vault) = vault_with(&[
            ("root.md", "# Root\n"),
            ("notes/b.md", "# B\n"),
            ("notes/a.md", "# A\n"),
        ]);
        let tree = vault.tree().expect("tree");

        assert_eq!(tree.len(), 2);
        assert!(matches!(tree[0].kind, NodeKind::Folder));
        assert_eq!(tree[0].name, "notes");
        let children = tree[0].children.as_ref().expect("children");
        assert_eq!(children[0].name, "a");
        assert_eq!(children[1].name, "b");
    }

    #[test]
    fn read_uses_heading_as_title() {
        let (_dir, vault) = vault_with(&[("n.md", "---\nstatus: doing\n---\n# Tiêu đề thật\n")]);
        let doc = vault.read("n.md").expect("read");
        assert_eq!(doc.title, "Tiêu đề thật");
        assert_eq!(doc.props.get("status").map(String::as_str), Some("doing"));
    }

    #[test]
    fn save_checked_blocks_overwrite_when_file_changed_on_disk() {
        let (dir, vault) = vault_with(&[("n.md", "# Bản gốc\n")]);
        let doc = vault.read("n.md").expect("read");
        let disk = dir.path().join("n.md");

        // Người dùng sửa file bằng editor khác trong lúc app đang mở.
        std::fs::write(&disk, "# Sửa bên ngoài\n").expect("write ngoài");

        let err = vault
            .save_note_checked("n.md", None, "# Bản trong app\n", Some(&doc.hash))
            .expect_err("phải từ chối ghi đè");
        assert_eq!(err.code(), "conflict");
        assert_eq!(
            std::fs::read_to_string(&disk).expect("read"),
            "# Sửa bên ngoài\n",
            "file của người dùng phải nguyên vẹn"
        );

        // Ghi đè có ý thức (base_hash = None) vẫn được.
        vault
            .save_note_checked("n.md", None, "# Bản trong app\n", None)
            .expect("ghi đè có xác nhận");
        assert_eq!(
            std::fs::read_to_string(&disk).expect("read 2"),
            "# Bản trong app\n"
        );
    }

    #[test]
    fn save_checked_accepts_matching_hash_and_chains() {
        let (dir, vault) = vault_with(&[("n.md", "# Gốc\n")]);
        let doc = vault.read("n.md").expect("read");

        let saved = vault
            .save_note_checked("n.md", None, "# Mới\n", Some(&doc.hash))
            .expect("lưu được");
        let disk = std::fs::read_to_string(dir.path().join("n.md")).expect("read");
        assert_eq!(disk, "# Mới\n");
        assert_eq!(saved.hash, fs::content_hash(disk.as_bytes()));

        // Hash trả về dùng tiếp được cho lần lưu sau (không tự báo conflict).
        vault
            .save_note_checked("n.md", None, "# Mới 2\n", Some(&saved.hash))
            .expect("lần 2");
    }

    #[test]
    fn save_checked_reports_deleted_file_instead_of_resurrecting() {
        let (dir, vault) = vault_with(&[("n.md", "# Gốc\n")]);
        let doc = vault.read("n.md").expect("read");
        std::fs::remove_file(dir.path().join("n.md")).expect("xoá ngoài");

        let err = vault
            .save_note_checked("n.md", None, "# Bản trong app\n", Some(&doc.hash))
            .expect_err("file bị xoá ngoài → phải hỏi");
        assert_eq!(err.code(), "conflict");
        assert!(
            !dir.path().join("n.md").exists(),
            "không được tự tạo lại file người dùng đã xoá"
        );
    }

    #[test]
    fn set_prop_changes_only_one_line() {
        let (dir, vault) = vault_with(&[(
            "n.md",
            "---\nstatus: todo\ntags: [api, spec]\ntitle: Giữ nguyên\n---\n\n# A\n\n- một\n- hai\n",
        )]);
        let before = std::fs::read_to_string(dir.path().join("n.md")).expect("read before");

        vault.set_prop("n.md", "status", "doing").expect("set_prop");

        let after = std::fs::read_to_string(dir.path().join("n.md")).expect("read after");
        assert_eq!(
            after,
            "---\nstatus: doing\ntags: [api, spec]\ntitle: Giữ nguyên\n---\n\n# A\n\n- một\n- hai\n",
            "chỉ được đổi 1 dòng"
        );

        // Đúng 1 dòng khác nhau
        let diff: Vec<_> = before
            .lines()
            .zip(after.lines())
            .filter(|(a, b)| a != b)
            .collect();
        assert_eq!(diff.len(), 1, "diff = {diff:?}");
    }

    #[test]
    fn set_prop_appends_missing_key() {
        let (_dir, vault) = vault_with(&[("n.md", "---\nstatus: todo\n---\n\nNội dung\n")]);
        vault
            .set_prop("n.md", "due", "2026-12-01")
            .expect("set_prop");
        let out = vault.read("n.md").expect("read");
        assert_eq!(out.props.get("status").map(String::as_str), Some("todo"));
        assert_eq!(out.props.get("due").map(String::as_str), Some("2026-12-01"));
        assert_eq!(out.body, "Nội dung\n");
    }

    #[test]
    fn set_prop_creates_frontmatter_when_missing() {
        let (_dir, vault) = vault_with(&[("n.md", "# Chỉ có body\n")]);
        vault.set_prop("n.md", "status", "doing").expect("set_prop");
        let out = vault.read("n.md").expect("read");
        assert_eq!(out.props.get("status").map(String::as_str), Some("doing"));
        assert_eq!(out.body, "# Chỉ có body\n");
    }

    #[test]
    fn set_prop_preserves_crlf_and_other_keys() {
        let (_dir, vault) = vault_with(&[(
            "n.md",
            "---\r\nstatus: todo\r\ntags: [a]\r\n---\r\n\r\nBody\r\n",
        )]);
        vault.set_prop("n.md", "status", "done").expect("set_prop");
        let out = std::fs::read_to_string(vault.root().join("n.md")).expect("read");
        assert_eq!(
            out,
            "---\r\nstatus: done\r\ntags: [a]\r\n---\r\n\r\nBody\r\n"
        );
    }

    #[test]
    fn set_prop_rejects_newline_and_bad_key() {
        let (_dir, vault) = vault_with(&[("n.md", "---\nstatus: todo\n---\n\nx\n")]);
        assert!(vault.set_prop("n.md", "status", "a\nb").is_err());
        assert!(vault.set_prop("n.md", "bad:key", "x").is_err());
        assert!(vault.set_prop("n.md", "", "x").is_err());
    }

    #[test]
    fn remove_prop_deletes_only_that_line() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");
        std::fs::write(
            dir.path().join("n.md"),
            "---\nstatus: todo\npriority: high\ntags: [a, b]\n---\n\n# N\n",
        )
        .expect("write");

        vault.remove_prop("n.md", "priority").expect("remove");
        let raw = std::fs::read_to_string(dir.path().join("n.md")).expect("read");
        assert_eq!(raw, "---\nstatus: todo\ntags: [a, b]\n---\n\n# N\n");

        // Xoá key không tồn tại → không đổi byte nào.
        vault
            .remove_prop("n.md", "khong-co")
            .expect("remove missing");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("n.md")).expect("read"),
            "---\nstatus: todo\ntags: [a, b]\n---\n\n# N\n"
        );
    }

    #[test]
    fn remove_last_prop_drops_empty_frontmatter_block() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");
        std::fs::write(dir.path().join("n.md"), "---\nstatus: todo\n---\n\n# N\n").expect("write");

        vault.remove_prop("n.md", "status").expect("remove");
        let raw = std::fs::read_to_string(dir.path().join("n.md")).expect("read");
        assert_eq!(raw, "# N\n", "khối frontmatter rỗng phải bị bỏ");
        assert!(!raw.contains("---"));
    }

    #[test]
    fn read_for_index_matches_read_without_guard() {
        let (_dir, vault) = vault_with(&[(
            "n.md",
            "---\nid: 01ABC\nstatus: doing\ntags: [a, b]\n---\n# Tiêu đề\n\nNội dung\n",
        )]);

        let full = vault.read("n.md").expect("read");
        let lite = vault.read_for_index("n.md").expect("read_for_index");

        assert_eq!(lite.id, full.id);
        assert_eq!(lite.title, full.title);
        assert_eq!(lite.body, full.body);
        assert_eq!(lite.props, full.props);
        assert_eq!(lite.id, "01ABC");
    }

    #[test]
    fn save_is_atomic_and_canonical() {
        let (_dir, vault) = vault_with(&[("n.md", "old\n")]);
        let res = vault.save("n.md", "# Mới\r\n\r\n\r\n").expect("save");
        assert!(!res.hash.is_empty());

        let disk = std::fs::read_to_string(vault.root().join("n.md")).expect("read");
        assert_eq!(disk, "# Mới\n");
    }

    #[test]
    fn save_rejects_traversal() {
        let (_dir, vault) = vault_with(&[("n.md", "x")]);
        assert!(vault.save("../outside.md", "x").is_err());
    }

    #[test]
    fn counts_notes() {
        let (_dir, vault) = vault_with(&[("a.md", "a"), ("x/b.md", "b")]);
        assert_eq!(vault.info().expect("info").note_count, 2);
    }
}
fn normalize_title(title: &str) -> &str {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        "Ghi chú mới"
    } else {
        trimmed
    }
}

/// Đổi tiêu đề thành tên file an toàn: giữ chữ/số (kể cả tiếng Việt), thay phần
/// còn lại bằng `-`. Không bao giờ trả chuỗi rỗng và không chứa `/` hay `\`.
fn note_slug(title: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in title.chars() {
        if ch.is_alphanumeric() || ch == '_' || ch == '.' || ch == '-' {
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
            last_dash = ch == '-';
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let slug = out.trim_matches(|c| c == '-' || c == '.').to_string();
    let slug: String = slug.chars().take(60).collect();
    if slug.is_empty() {
        "ghi-chu".to_string()
    } else {
        slug
    }
}

#[cfg(test)]
mod create_note_tests {
    use super::*;

    #[test]
    fn create_note_is_unique_and_stays_in_root() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");

        let first = vault.create_note("Ghi chú mới", None).expect("tạo 1");
        assert_eq!(first.path, "ghi-chú-mới.md");
        assert!(first.body.contains("# Ghi chú mới"));

        let second = vault.create_note("Ghi chú mới", None).expect("tạo 2");
        assert_eq!(second.path, "ghi-chú-mới-2.md", "không được ghi đè");

        let weird = vault.create_note("a/b\\c:d*e?f", None).expect("tạo 3");
        assert!(!weird.path.contains('/'), "không được tạo thư mục con");
        assert!(!weird.path.contains('\\'));
        assert!(!weird.path.contains(':'));
        assert!(!weird.path.contains('*'));
        assert!(!weird.path.contains('?'));
        assert_eq!(weird.path, "a-b-c-d-e-f.md");

        let empty = vault.create_note("   ", None).expect("tạo 4");
        assert!(empty.path.starts_with("ghi-chú-mới"), "{}", empty.path);
        assert_ne!(empty.path, first.path);
        assert_ne!(empty.path, second.path);
    }
    #[test]
    fn tree_groups_child_folder_under_note() {
        let nodes = tree_from_paths(vec![
            "A.md".to_string(),
            "A/con.md".to_string(),
            "B.md".to_string(),
        ]);
        assert_eq!(nodes.len(), 2, "A gộp với thư mục A");
        let a = nodes.iter().find(|n| n.name == "A").expect("A");
        assert_eq!(a.kind, NodeKind::Note);
        let kids = a.children.as_ref().expect("phải có con");
        assert_eq!(kids.len(), 1);
        assert_eq!(kids[0].name, "con");
    }

    #[test]
    fn create_child_and_rename_moves_child_folder_and_h1() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");

        let parent = vault.create_note("Cha", None).expect("tạo cha");
        assert_eq!(parent.path, "cha.md");

        let child = vault
            .create_note("Con", Some(&parent.path))
            .expect("tạo con");
        assert_eq!(child.path, "cha/con.md");
        assert!(dir.path().join("cha").join("con.md").exists());

        let renamed = vault.rename_note(&parent.path, "Mẹ").expect("đổi tên");
        assert_eq!(renamed.path, "mẹ.md");
        assert!(
            renamed.body.starts_with("# Mẹ"),
            "H1 phải đổi: {}",
            renamed.body
        );
        assert!(
            dir.path().join("mẹ").join("con.md").exists(),
            "thư mục con phải đổi theo"
        );
        assert!(!dir.path().join("cha").exists());
    }

    #[test]
    fn delete_note_removes_children_and_keeps_siblings() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");

        let parent = vault.create_note("Cha", None).expect("tạo cha");
        vault
            .create_note("Con 1", Some(&parent.path))
            .expect("tạo con 1");
        vault
            .create_note("Con 2", Some(&parent.path))
            .expect("tạo con 2");
        let sibling = vault.create_note("Anh em", None).expect("tạo sibling");

        let result = vault.delete_note(&parent.path).expect("xoá");
        assert_eq!(result.removed_children, 2);
        assert!(!dir.path().join("cha.md").exists());
        assert!(!dir.path().join("cha").exists(), "thư mục con phải bị xoá");
        assert!(
            dir.path().join(&sibling.path).exists(),
            "không đụng note khác"
        );

        assert!(matches!(
            vault.delete_note("cha.md"),
            Err(AppError::NotFound(_))
        ));
        assert!(matches!(
            vault.delete_note("../../etc/passwd.md"),
            Err(AppError::InvalidPath(_))
        ));
        assert!(matches!(
            vault.delete_note("anh-em.txt"),
            Err(AppError::InvalidInput(_))
        ));
    }

    #[test]
    fn trash_note_lists_and_restores_with_children() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");

        let parent = vault.create_note("Cha", None).expect("tạo cha");
        vault
            .create_note("Con", Some(&parent.path))
            .expect("tạo con");

        let result = vault.trash_note(&parent.path).expect("trash");
        assert_eq!(result.removed_children, 1);
        assert!(!dir.path().join("cha.md").exists());
        assert!(!dir.path().join("cha").exists());

        let items = vault.list_trash().expect("list");
        assert_eq!(items.len(), 1, "một mục thùng rác");
        assert_eq!(items[0].path, "cha.md");
        assert_eq!(items[0].children, 1);
        assert!(dir.path().join(".trash").is_dir());

        let restored = vault.restore_trash(&items[0].id).expect("restore");
        assert_eq!(restored, "cha.md");
        assert!(dir.path().join("cha.md").exists());
        assert!(dir.path().join("cha").join("con.md").exists());
        assert!(vault.list_trash().expect("list").is_empty());
    }

    #[test]
    fn restore_trash_avoids_overwrite_and_purge_clears() {
        let dir = tempfile::tempdir().expect("tempdir");
        let vault = Vault::open(dir.path()).expect("open");

        let note = vault.create_note("Trung", None).expect("tạo");
        vault.trash_note(&note.path).expect("trash");
        // Tạo note mới cùng tên để ép restore phải đổi tên.
        vault.create_note("Trung", None).expect("tạo lại");

        let items = vault.list_trash().expect("list");
        let restored = vault.restore_trash(&items[0].id).expect("restore");
        assert_eq!(restored, "trung-2.md");

        // Purge: xoá vĩnh viễn.
        let second = vault.create_note("Xoa", None).expect("tạo 2");
        vault.trash_note(&second.path).expect("trash 2");
        let items = vault.list_trash().expect("list");
        assert_eq!(items.len(), 1);
        vault.purge_trash(&items[0].id).expect("purge");
        assert!(vault.list_trash().expect("list").is_empty());

        let third = vault.create_note("Sach", None).expect("tạo 3");
        vault.trash_note(&third.path).expect("trash 3");
        vault.empty_trash().expect("empty");
        assert!(vault.list_trash().expect("list").is_empty());
        assert!(!dir.path().join(".trash").exists());
    }
}
