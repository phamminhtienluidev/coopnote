pub mod dialect;
pub mod fs;
pub mod watch;

use crate::error::{AppError, Result};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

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

    /// Đọc note để index: bỏ toàn bộ bước comrak → nhanh hơn nhiều khi quét 10k file.
    /// Tạo ghi chú mới ở gốc vault, **không ghi đè** file đang có.
    ///
    /// `title` dùng làm tiêu đề H1 và tên file. Ký tự không hợp lệ trên Windows
    /// (`<>:"/\|?*` và ký tự điều khiển) bị thay bằng `-`.
    pub fn create_note(&self, title: &str) -> Result<NoteDoc> {
        let trimmed = title.trim();
        let title = if trimmed.is_empty() {
            "Ghi chú mới"
        } else {
            trimmed
        };
        let slug = note_slug(title);

        let mut rel = format!("{slug}.md");
        let mut suffix = 2;
        while self.root().join(&rel).exists() {
            if suffix > 999 {
                return Err(AppError::InvalidInput(
                    "quá nhiều ghi chú cùng tên trong vault".into(),
                ));
            }
            rel = format!("{slug}-{suffix}.md");
            suffix += 1;
        }

        let content = format!("# {title}\n\n");
        fs::atomic_write(&self.root().join(&rel), content.as_bytes())?;
        self.read(&rel)
    }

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

        let first = vault.create_note("Ghi chú mới").expect("tạo 1");
        assert_eq!(first.path, "ghi-chú-mới.md");
        assert!(first.body.contains("# Ghi chú mới"));

        let second = vault.create_note("Ghi chú mới").expect("tạo 2");
        assert_eq!(second.path, "ghi-chú-mới-2.md", "không được ghi đè");

        let weird = vault.create_note("a/b\\c:d*e?f").expect("tạo 3");
        assert!(!weird.path.contains('/'), "không được tạo thư mục con");
        assert!(!weird.path.contains('\\'));
        assert!(!weird.path.contains(':'));
        assert!(!weird.path.contains('*'));
        assert!(!weird.path.contains('?'));
        assert_eq!(weird.path, "a-b-c-d-e-f.md");

        let empty = vault.create_note("   ").expect("tạo 4");
        assert!(empty.path.starts_with("ghi-chú-mới"), "{}", empty.path);
        assert_ne!(empty.path, first.path);
        assert_ne!(empty.path, second.path);
    }
}
