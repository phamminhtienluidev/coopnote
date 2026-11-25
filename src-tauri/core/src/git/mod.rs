//! Git local (M5) — lịch sử phiên bản cho vault.
//!
//! Nguyên tắc an toàn (ADR-009):
//! - Không bao giờ `reset --hard`, không xoá `.git`, không sửa `.gitignore` của user.
//! - Nếu thư mục đã là repo → mở, không init lại.
//! - Nếu vault nằm trong một repo lớn hơn → báo cho caller, không tự commit.
//! - Commit là all-or-nothing do libgit2 đảm bảo (ghi object trước, cập nhật ref sau).

pub mod remote;

use crate::error::{AppError, Result};
use git2::{Commit, DiffOptions, IndexAddOption, Oid, Repository, Signature, Sort, StatusOptions};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const DEFAULT_NAME: &str = "coopnote";
pub const DEFAULT_EMAIL: &str = "local@coopnote.app";

/// Lock `index.lock` do process bị giết để lại. Chỉ coi là mồ côi khi đã cũ
/// hơn ngưỡng này — writer thật (libgit2) giữ lock tính bằng mili giây.
const STALE_LOCK_AFTER: std::time::Duration = std::time::Duration::from_secs(2);
/// Tổng thời gian chờ một writer thật nhả lock trước khi bỏ cuộc.
const LOCK_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub id: String,
    pub summary: String,
    pub time: i64,
    pub author: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusSummary {
    /// Số file thay đổi (không tính file bị ignore).
    pub changed: usize,
    pub untracked: usize,
    pub branch: Option<String>,
    pub head: Option<String>,
}

pub struct GitRepo {
    repo: Repository,
}

impl GitRepo {
    /// Mở repo có sẵn, hoặc init mới nếu thư mục chưa phải repo.
    pub fn open_or_init(root: &Path) -> Result<Self> {
        let repo = match Repository::open(root) {
            Ok(repo) => repo,
            Err(_) => Repository::init(root).map_err(git_err)?,
        };
        Ok(Self { repo })
    }

    pub fn open(root: &Path) -> Result<Self> {
        Ok(Self {
            repo: Repository::open(root).map_err(git_err)?,
        })
    }

    /// Bọc Repository đã mở sẵn (dùng cho clone).
    pub(crate) fn from_repo(repo: Repository) -> Self {
        Self { repo }
    }

    /// Truy cập libgit2 cho module sync (M7).
    pub(crate) fn raw(&self) -> &Repository {
        &self.repo
    }

    /// Thư mục `.git` (nơi đặt config sync riêng của app, không commit).
    pub fn git_dir(&self) -> &Path {
        self.repo.path()
    }

    pub fn is_repo(root: &Path) -> bool {
        Repository::open(root).is_ok()
    }

    /// Repo cha bao quanh vault (nếu có) — để cảnh báo thay vì commit nhầm.
    pub fn enclosing_repo(root: &Path) -> Option<PathBuf> {
        let mut current = root.parent();
        while let Some(dir) = current {
            if dir.join(".git").exists() {
                return Some(dir.to_path_buf());
            }
            current = dir.parent();
        }
        None
    }

    pub fn status(&self) -> Result<StatusSummary> {
        let mut options = StatusOptions::new();
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false)
            // Bắt rename thay vì báo 1 xoá + 1 thêm.
            .renames_head_to_index(true)
            .renames_index_to_workdir(true);

        let statuses = self.repo.statuses(Some(&mut options)).map_err(git_err)?;
        let mut summary = StatusSummary::default();
        for entry in statuses.iter() {
            let status = entry.status();
            if status.is_ignored() {
                continue;
            }
            summary.changed += 1;
            if status.is_wt_new() {
                summary.untracked += 1;
            }
        }

        if let Ok(head) = self.repo.head() {
            summary.branch = head.shorthand().ok().map(str::to_string);
            summary.head = head.target().map(|oid| oid.to_string());
        }

        Ok(summary)
    }

    /// Commit toàn bộ thay đổi (tôn trọng `.gitignore`). Trả `None` nếu không có gì đổi.
    ///
    /// Tự phục hồi lock mồ côi (`index.lock`, `refs/**/*.lock`…) do app bị SIGKILL giữa
    /// lúc commit: lock cũ hơn [`STALE_LOCK_AFTER`] thì xoá và thử lại (tối đa [`LOCK_WAIT`]).
    pub fn commit_all(&self, message: &str) -> Result<Option<String>> {
        let deadline = std::time::Instant::now() + LOCK_WAIT;
        loop {
            match self.commit_all_once(message) {
                Ok(done) => return Ok(done),
                Err(AppError::Unsupported(detail)) if detail.contains("lock") => {
                    if self.clear_stale_locks(STALE_LOCK_AFTER)? {
                        continue;
                    }
                    if std::time::Instant::now() >= deadline {
                        return Err(AppError::Unsupported(detail));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(err) => return Err(err),
            }
        }
    }

    /// Xoá các file `.lock` mồ côi trong `.git`. Trả `true` nếu đã xoá ít nhất một file.
    ///
    /// Chỉ đụng file cũ hơn `min_age`: writer thật của libgit2 giữ lock tính bằng mili giây,
    /// nên lock còn mới phải được coi là của process khác.
    fn clear_stale_locks(&self, min_age: std::time::Duration) -> Result<bool> {
        let git_dir = self.repo.path();
        let mut targets = vec![
            git_dir.join("index.lock"),
            git_dir.join("HEAD.lock"),
            git_dir.join("packed-refs.lock"),
        ];
        collect_lock_files(&git_dir.join("refs"), &mut targets, 0);

        let mut removed = false;
        for lock in targets {
            if remove_if_stale(&lock, min_age)? {
                removed = true;
            }
        }
        Ok(removed)
    }

    fn commit_all_once(&self, message: &str) -> Result<Option<String>> {
        let status = self.status()?;
        if status.changed == 0 {
            return Ok(None);
        }

        let mut index = self.repo.index().map_err(git_err)?;
        index
            .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
            .map_err(git_err)?;
        index.write().map_err(git_err)?;

        let tree_id = index.write_tree().map_err(git_err)?;
        let tree = self.repo.find_tree(tree_id).map_err(git_err)?;
        let signature = self.signature()?;

        let parent = match self.repo.head() {
            Ok(head) => Some(head.peel_to_commit().map_err(git_err)?),
            // Repo mới chưa có commit nào.
            Err(_) => None,
        };
        let parents: Vec<&Commit> = parent.iter().collect();

        let oid = self
            .repo
            .commit(
                Some("HEAD"),
                &signature,
                &signature,
                message,
                &tree,
                &parents,
            )
            .map_err(git_err)?;
        Ok(Some(oid.to_string()))
    }

    pub fn log(&self, limit: usize) -> Result<Vec<CommitInfo>> {
        let mut walk = self.repo.revwalk().map_err(git_err)?;
        walk.set_sorting(Sort::TIME).map_err(git_err)?;
        if walk.push_head().is_err() {
            // Repo chưa có commit.
            return Ok(Vec::new());
        }

        let mut out = Vec::new();
        for oid in walk {
            let oid = oid.map_err(git_err)?;
            let commit = self.repo.find_commit(oid).map_err(git_err)?;
            out.push(to_info(&commit));
            if out.len() >= limit {
                break;
            }
        }
        Ok(out)
    }

    /// Lịch sử của **một file** (chỉ commit có đụng tới file đó).
    pub fn file_history(&self, rel: &str, limit: usize) -> Result<Vec<CommitInfo>> {
        let mut walk = self.repo.revwalk().map_err(git_err)?;
        walk.set_sorting(Sort::TIME).map_err(git_err)?;
        if walk.push_head().is_err() {
            return Ok(Vec::new());
        }

        let mut out = Vec::new();
        for oid in walk {
            let oid = oid.map_err(git_err)?;
            let commit = self.repo.find_commit(oid).map_err(git_err)?;
            let tree = commit.tree().map_err(git_err)?;
            let parent_tree = commit.parent(0).ok().and_then(|p| p.tree().ok());

            let mut options = DiffOptions::new();
            options.pathspec(rel);
            let diff = self
                .repo
                .diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut options))
                .map_err(git_err)?;

            if diff.deltas().len() > 0 {
                out.push(to_info(&commit));
                if out.len() >= limit {
                    break;
                }
            }
        }
        Ok(out)
    }

    /// Nội dung file tại một commit (dùng cho preview trước khi khôi phục).
    pub fn file_at(&self, rel: &str, commit_id: &str) -> Result<String> {
        let oid =
            Oid::from_str(commit_id).map_err(|_| AppError::NotFound(commit_id.to_string()))?;
        let commit = self.repo.find_commit(oid).map_err(git_err)?;
        let tree = commit.tree().map_err(git_err)?;
        let entry = tree
            .get_path(Path::new(rel))
            .map_err(|_| AppError::NotFound(format!("{rel} không có trong commit {commit_id}")))?;
        let object = entry.to_object(&self.repo).map_err(git_err)?;
        let blob = object
            .as_blob()
            .ok_or_else(|| AppError::Unsupported(format!("{rel} không phải file văn bản")))?;
        Ok(String::from_utf8_lossy(blob.content()).to_string())
    }

    /// Khôi phục **một file** về commit cũ. Không đụng file khác, không reset.
    pub fn restore_file(&self, root: &Path, rel: &str, commit_id: &str) -> Result<()> {
        let content = self.file_at(rel, commit_id)?;
        let abs = crate::vault::fs::resolve_in_root(root, rel)?;
        crate::vault::fs::atomic_write(&abs, content.as_bytes())?;
        Ok(())
    }

    /// Đọc toàn bộ object để phát hiện repo hỏng. Trả về số object đã kiểm.
    pub fn integrity_check(&self) -> Result<usize> {
        let odb = self.repo.odb().map_err(git_err)?;
        let mut count = 0usize;
        let mut broken = false;

        odb.foreach(|oid| match odb.read(*oid) {
            Ok(_) => {
                count += 1;
                true
            }
            Err(_) => {
                broken = true;
                false
            }
        })
        .map_err(git_err)?;

        if broken {
            return Err(AppError::Unsupported(
                "repo Git có object hỏng (git fsck sẽ báo)".into(),
            ));
        }
        Ok(count)
    }

    pub(crate) fn signature(&self) -> Result<Signature<'static>> {
        // Ưu tiên config của user; nếu máy chưa cấu hình git thì dùng danh tính local.
        self.repo
            .signature()
            .or_else(|_| Signature::now(DEFAULT_NAME, DEFAULT_EMAIL))
            .map_err(git_err)
    }
}

/// Thu các file `*.lock` dưới `.git/refs` (refs có thể lồng: refs/heads/team/x).
fn collect_lock_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_dir() {
            collect_lock_files(&path, out, depth + 1);
        } else if path
            .extension()
            .is_some_and(|ext| ext == std::ffi::OsStr::new("lock"))
        {
            out.push(path);
        }
    }
}

fn remove_if_stale(path: &Path, min_age: std::time::Duration) -> Result<bool> {
    let Ok(meta) = std::fs::metadata(path) else {
        return Ok(false);
    };
    let Ok(modified) = meta.modified() else {
        return Ok(false);
    };
    let age = std::time::SystemTime::now()
        .duration_since(modified)
        .unwrap_or_default();
    if age < min_age {
        return Ok(false);
    }
    match std::fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(err) => Err(AppError::Io(err)),
    }
}

fn to_info(commit: &Commit<'_>) -> CommitInfo {
    CommitInfo {
        id: commit.id().to_string(),
        summary: commit
            .summary()
            .ok()
            .flatten()
            .unwrap_or("(không có mô tả)")
            .to_string(),
        time: commit.time().seconds(),
        author: commit.author().name().ok().unwrap_or("?").to_string(),
    }
}

fn git_err(err: git2::Error) -> AppError {
    AppError::Unsupported(format!("git: {}", err.message()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        for (rel, content) in files {
            let path = dir.path().join(rel);
            fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
            fs::write(path, content).expect("write");
        }
        dir
    }

    #[test]
    fn init_commit_and_log() {
        let dir = vault(&[("a.md", "# A\n"), ("notes/b.md", "# B\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");

        assert_eq!(repo.status().expect("status").changed, 2);
        let oid = repo
            .commit_all("lần đầu")
            .expect("commit")
            .expect("có commit");
        assert_eq!(oid.len(), 40);

        let status = repo.status().expect("status 2");
        assert_eq!(status.changed, 0, "sau commit phải sạch");
        assert_eq!(status.branch.as_deref(), Some("master").or(Some("main")));

        let log = repo.log(10).expect("log");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].summary, "lần đầu");
    }

    #[test]
    fn commit_returns_none_when_nothing_changed() {
        let dir = vault(&[("a.md", "# A\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        repo.commit_all("lần 1").expect("commit 1").expect("có");

        assert!(repo.commit_all("lần 2").expect("commit 2").is_none());
        assert_eq!(repo.log(10).expect("log").len(), 1);
    }

    #[test]
    fn restore_one_file_only() {
        let dir = vault(&[("a.md", "phiên bản 1\n"), ("b.md", "không đổi\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        let first = repo.commit_all("v1").expect("commit").expect("có");

        fs::write(dir.path().join("a.md"), "phiên bản 2\n").expect("write a");
        fs::write(dir.path().join("b.md"), "vẫn không đổi\n").expect("write b");
        repo.commit_all("v2").expect("commit 2").expect("có");

        assert_eq!(
            repo.file_at("a.md", &first).expect("file_at"),
            "phiên bản 1\n"
        );

        repo.restore_file(dir.path(), "a.md", &first)
            .expect("restore");

        assert_eq!(
            fs::read_to_string(dir.path().join("a.md")).expect("read a"),
            "phiên bản 1\n"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("b.md")).expect("read b"),
            "vẫn không đổi\n",
            "file khác không được đụng"
        );
    }

    #[test]
    fn file_history_only_lists_commits_touching_file() {
        let dir = vault(&[("a.md", "a1\n"), ("b.md", "b1\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");

        repo.commit_all("cả hai").expect("c1").expect("có");
        std::thread::sleep(std::time::Duration::from_millis(1100));
        fs::write(dir.path().join("b.md"), "b2\n").expect("write b");
        repo.commit_all("chỉ b").expect("c2").expect("có");

        let history = repo.file_history("a.md", 10).expect("history a");
        assert_eq!(history.len(), 1, "a chỉ đổi ở commit đầu");

        let history_b = repo.file_history("b.md", 10).expect("history b");
        assert_eq!(history_b.len(), 2);
    }

    #[test]
    fn existing_repo_is_not_reinitialized() {
        let dir = vault(&[("a.md", "a\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init 1");
        repo.commit_all("gốc").expect("commit").expect("có");
        let head_before = repo.status().expect("status").head;

        let again = GitRepo::open_or_init(dir.path()).expect("init 2");
        assert_eq!(again.status().expect("status").head, head_before);
        assert_eq!(again.log(10).expect("log").len(), 1);
    }

    #[test]
    fn gitignore_is_respected() {
        let dir = vault(&[
            ("a.md", "a\n"),
            (".gitignore", "*.tmp\n"),
            ("x.tmp", "không commit\n"),
        ]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        assert_eq!(repo.status().expect("status").changed, 2, "bỏ file .tmp");

        repo.commit_all("chỉ file cần")
            .expect("commit")
            .expect("có");

        let tree = repo
            .repo
            .head()
            .expect("head")
            .peel_to_tree()
            .expect("tree");
        assert!(tree.get_name("a.md").is_some());
        assert!(tree.get_name("x.tmp").is_none());
    }

    #[test]
    fn integrity_check_after_many_commits() {
        let dir = vault(&[("a.md", "0\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");

        for i in 1..=100 {
            fs::write(dir.path().join("a.md"), format!("{i}\n")).expect("write");
            repo.commit_all(&format!("v{i}"))
                .expect("commit")
                .expect("có");
        }

        let objects = repo.integrity_check().expect("integrity");
        assert!(objects >= 100, "objects = {objects}");
        assert_eq!(repo.log(200).expect("log").len(), 100);
    }

    #[test]
    fn stale_index_lock_from_crash_is_recovered() {
        let dir = vault(&[("a.md", "a\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        repo.commit_all("v1").expect("commit").expect("có");

        // Giả lập app bị SIGKILL giữa lúc add: còn index.lock từ 30 giây trước.
        let lock = dir.path().join(".git/index.lock");
        fs::write(&lock, "stale").expect("lock");
        let file = fs::File::options()
            .write(true)
            .open(&lock)
            .expect("open lock");
        file.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(30))
            .expect("set mtime");
        drop(file);
        fs::write(dir.path().join("a.md"), "a2\n").expect("write");

        let oid = repo
            .commit_all("v2")
            .expect("phải tự phục hồi lock mồ côi")
            .expect("có commit");
        assert_eq!(oid.len(), 40);
        assert!(!lock.exists(), "lock mồ côi phải bị dọn");
        repo.integrity_check().expect("repo phải còn nguyên");

        // Mở lại như lúc app khởi động lần sau.
        let reopened = GitRepo::open_or_init(dir.path()).expect("reopen");
        assert_eq!(reopened.log(10).expect("log").len(), 2);
    }

    #[test]
    fn fresh_index_lock_is_not_stolen() {
        let dir = vault(&[("a.md", "a\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        let lock = dir.path().join(".git/index.lock");
        fs::write(&lock, "writer đang chạy").expect("lock");

        // Lock vừa tạo → phải coi là của process khác, không xoá.
        assert!(!repo.clear_stale_locks(STALE_LOCK_AFTER).expect("check"));
        assert!(lock.exists(), "không được xoá lock còn mới");
        fs::remove_file(&lock).expect("dọn");
    }

    #[test]
    fn stale_ref_lock_from_crash_is_recovered() {
        let dir = vault(&[("a.md", "a\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        repo.commit_all("v1").expect("commit").expect("có");

        // Kill đúng lúc cập nhật ref → còn refs/heads/<branch>.lock.
        let branch = repo
            .status()
            .expect("status")
            .branch
            .expect("phải có branch");
        let ref_lock = dir
            .path()
            .join(".git/refs/heads")
            .join(format!("{branch}.lock"));
        fs::write(&ref_lock, "stale").expect("ref lock");
        let file = fs::File::options()
            .write(true)
            .open(&ref_lock)
            .expect("open");
        file.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(30))
            .expect("set mtime");
        drop(file);

        fs::write(dir.path().join("a.md"), "a2\n").expect("write");
        let oid = repo
            .commit_all("v2")
            .expect("phải dọn lock của ref và commit được")
            .expect("có commit");
        assert_eq!(oid.len(), 40);
        assert!(!ref_lock.exists(), "lock của ref phải bị dọn");
        assert_eq!(repo.log(10).expect("log").len(), 2);
    }

    #[test]
    fn rename_and_delete_outside_app_are_recorded() {
        let dir = vault(&[("a.md", "a\n"), ("b.md", "b\n"), ("c.md", "c\n")]);
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        repo.commit_all("gốc").expect("c1").expect("có");

        // Đổi tên + xoá bằng công cụ ngoài (Explorer, Obsidian, mv…).
        fs::rename(dir.path().join("a.md"), dir.path().join("a2.md")).expect("rename");
        fs::remove_file(dir.path().join("b.md")).expect("delete");

        assert!(
            repo.status().expect("status").changed >= 2,
            "phải thấy cả rename và delete"
        );
        repo.commit_all("đổi tên a, xoá b")
            .expect("c2")
            .expect("có");

        let tree = repo
            .repo
            .head()
            .expect("head")
            .peel_to_tree()
            .expect("tree");
        assert!(
            tree.get_name("a2.md").is_some(),
            "tên mới phải có trong commit"
        );
        assert!(tree.get_name("a.md").is_none(), "tên cũ phải biến mất");
        assert!(tree.get_name("b.md").is_none(), "file bị xoá phải biến mất");
        assert!(
            tree.get_name("c.md").is_some(),
            "file không đụng phải nguyên vẹn"
        );
        assert_eq!(repo.status().expect("status 2").changed, 0);
    }

    /// Perf gate M5: commit 500 file < 2s. Chạy ở CI bằng release:
    /// `cargo test -p coopnote-core --release commit_500_files -- --ignored --nocapture`
    #[test]
    #[ignore = "perf: chạy riêng ở CI (release)"]
    fn commit_500_files_is_fast() {
        let dir = tempfile::tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("notes")).expect("mkdir");
        for i in 0..500 {
            fs::write(
                dir.path().join(format!("notes/n{i:03}.md")),
                format!("# Note {i}\n\nnội dung {i}\n"),
            )
            .expect("write");
        }
        let repo = GitRepo::open_or_init(dir.path()).expect("init");

        let start = std::time::Instant::now();
        let oid = repo.commit_all("500 file").expect("commit").expect("có");
        let elapsed = start.elapsed();
        assert_eq!(oid.len(), 40);
        println!("commit 500 file: {} ms", elapsed.as_millis());
        assert!(
            elapsed < std::time::Duration::from_secs(2),
            "quá 2s: {elapsed:?}"
        );
    }

    #[test]
    fn detects_enclosing_repo() {
        let outer = vault(&[("readme.md", "x\n")]);
        GitRepo::open_or_init(outer.path()).expect("init outer");

        let inner = outer.path().join("notes-vault");
        fs::create_dir_all(&inner).expect("mkdir inner");

        assert_eq!(
            GitRepo::enclosing_repo(&inner),
            Some(outer.path().to_path_buf())
        );
        assert!(!GitRepo::is_repo(&inner));
    }
}
