use crate::error::{AppError, Result};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

/// Thư mục bị bỏ qua khi quét vault. Không quét vào repo con, thư mục tool, dot-dir.
const SKIP_DIRS: &[&str] = &["node_modules", "target", "dist"];

/// Chặn path traversal: đường dẫn từ UI luôn là tương đối và không chứa `..`.
pub fn resolve_in_root(root: &Path, rel: &str) -> Result<PathBuf> {
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err(AppError::InvalidPath(rel.to_string()));
    }

    // `C:/Windows/system32` KHÔNG phải absolute path trên Unix (nó chỉ là file tên "C:")
    // nên phải chặn riêng tiền tố ổ đĩa trên mọi nền tảng.
    let bytes = rel.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(AppError::InvalidPath(rel.to_string()));
    }

    for comp in rel_path.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err(AppError::InvalidPath(rel.to_string())),
        }
    }
    Ok(root.join(rel_path))
}

/// Ghi file nguyên tử (ADR-008): ghi file tạm cùng thư mục → fsync → rename.
/// Không bao giờ truncate file đích trước khi nội dung mới sẵn sàng.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let tmp = temp_sibling(path);
    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(e) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Io(e));
    }

    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Io(e));
    }

    Ok(())
}

fn temp_sibling(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "note".to_string());
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    path.with_file_name(format!(".{name}.{}.{stamp}.tmp", std::process::id()))
}

/// FNV-1a 64-bit → hex. Chỉ dùng để phát hiện thay đổi nội dung, không phải bảo mật.
/// (M5 sẽ thay bằng SHA-1 của git khi cần so khớp với index của Git.)
pub fn content_hash(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Liệt kê toàn bộ file `.md` (tương đối so với root), sắp xếp ổn định.
pub fn list_markdown(root: &Path) -> Result<Vec<String>> {
    let mut out = Vec::new();
    walk(root, root, &mut out, 0)?;
    out.sort();
    Ok(out)
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<String>, depth: usize) -> Result<()> {
    // Chặn symlink loop và cây quá sâu.
    if depth > 32 {
        return Ok(());
    }

    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        if file_type.is_dir() {
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            walk(root, &path, out, depth + 1)?;
        } else if file_type.is_file() {
            if name.starts_with('.') || !name.to_lowercase().ends_with(".md") {
                continue;
            }
            if let Ok(rel) = path.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_parent_traversal() {
        let root = Path::new("C:/vault");
        assert!(resolve_in_root(root, "../etc/passwd").is_err());
        assert!(resolve_in_root(root, "notes/../../secret.md").is_err());
        // Tiền tố ổ đĩa Windows phải bị chặn trên MỌI nền tảng (trên Unix nó không
        // phải absolute path, chỉ là file tên "C:").
        assert!(resolve_in_root(root, "C:/Windows/system32").is_err());
        assert!(resolve_in_root(root, "d:\\Windows\\system32").is_err());
        assert!(resolve_in_root(root, "notes/ok.md").is_ok());
        // Tên file có dấu hai chấm không phải ở vị trí 1 vẫn hợp lệ.
        assert!(resolve_in_root(root, "notes/giờ: 10h.md").is_ok());
    }

    #[test]
    fn atomic_write_creates_and_replaces() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("a.md");

        atomic_write(&path, b"hello").expect("write 1");
        assert_eq!(fs::read_to_string(&path).expect("read 1"), "hello");

        atomic_write(&path, b"hello world").expect("write 2");
        assert_eq!(fs::read_to_string(&path).expect("read 2"), "hello world");
    }

    #[test]
    fn atomic_write_leaves_no_tmp_files() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("nested/deep/b.md");
        atomic_write(&path, b"x").expect("write");

        let leftovers: Vec<_> = fs::read_dir(dir.path().join("nested/deep"))
            .expect("read dir")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "còn file tạm: {leftovers:?}");
    }

    #[test]
    fn handles_unicode_and_spaces_in_names() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("Ghi chú tiếng Việt 🚀.md");
        atomic_write(&path, "nội dung có dấu".as_bytes()).expect("write");
        assert_eq!(fs::read_to_string(&path).expect("read"), "nội dung có dấu");
    }

    #[test]
    fn lists_only_markdown_and_skips_hidden_dirs() {
        let dir = tempfile::tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("notes")).expect("mkdir notes");
        fs::create_dir_all(dir.path().join(".git/hooks")).expect("mkdir .git/hooks");
        fs::create_dir_all(dir.path().join("node_modules")).expect("mkdir nm");
        fs::write(dir.path().join("notes/a.md"), "a").expect("write a");
        fs::write(dir.path().join("notes/b.MD"), "b").expect("write b");
        fs::write(dir.path().join("notes/c.txt"), "c").expect("write c");
        fs::write(dir.path().join(".git/hooks/x.md"), "x").expect("write x");
        fs::write(dir.path().join("node_modules/y.md"), "y").expect("write y");

        let found = list_markdown(dir.path()).expect("list");
        assert_eq!(
            found,
            vec!["notes/a.md".to_string(), "notes/b.MD".to_string()]
        );
    }

    #[test]
    fn hash_changes_with_content() {
        assert_ne!(content_hash(b"a"), content_hash(b"b"));
        assert_eq!(content_hash(b"same"), content_hash(b"same"));
    }
}
