//! Sync với remote (M7): fetch / pull / push / merge / conflict.
//!
//! An toàn (ADR-009):
//! - Không có đường nào **tự động** `reset --hard`. Duy nhất `abort_merge()` dùng reset cứng,
//!   và chỉ khi người dùng bấm "Huỷ merge" (có test riêng cho hành vi này).
//! - Fast-forward chỉ khi worktree sạch; có thay đổi chưa commit → đi đường merge.

use crate::error::{AppError, Result};
use crate::git::GitRepo;
use git2::build::CheckoutBuilder;
use git2::{
    AutotagOption, Cred, FetchOptions, MergeOptions, Oid, PushOptions, RemoteCallbacks,
    RepositoryState, ResetType,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInfo {
    pub path: String,
    pub ours: String,
    pub theirs: String,
    pub base: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutcome {
    /// `local` | `synced` | `incoming` | `conflict`
    pub state: String,
    pub branch: String,
    pub ahead: usize,
    pub behind: usize,
    pub conflicts: Vec<ConflictInfo>,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Resolution {
    Ours,
    Theirs,
    Custom,
}

fn git_err(err: git2::Error) -> AppError {
    AppError::Unsupported(format!("git: {}", err.message()))
}

fn callbacks<'a>(token: Option<&str>) -> RemoteCallbacks<'a> {
    let owned = token.map(str::to_string);
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |_url, _username, _allowed| match &owned {
        Some(value) => Cred::userpass_plaintext("x-access-token", value),
        None => Cred::default(),
    });
    callbacks
}

impl GitRepo {
    pub fn clone_from(url: &str, dest: &std::path::Path, token: Option<&str>) -> Result<Self> {
        let mut builder = git2::build::RepoBuilder::new();
        let mut options = FetchOptions::new();
        options.remote_callbacks(callbacks(token));
        builder.fetch_options(options);
        let repo = builder.clone(url, dest).map_err(git_err)?;
        Ok(Self::from_repo(repo))
    }

    pub fn remote_url(&self) -> Option<String> {
        self.raw()
            .find_remote("origin")
            .ok()
            .and_then(|remote| remote.url().ok().map(str::to_string))
    }

    pub fn set_remote(&self, url: &str) -> Result<()> {
        let repo = self.raw();
        match repo.find_remote("origin") {
            Ok(_) => {
                repo.remote_set_url("origin", url).map_err(git_err)?;
            }
            Err(_) => {
                repo.remote("origin", url).map_err(git_err)?;
            }
        }
        Ok(())
    }

    pub fn current_branch(&self) -> Result<String> {
        let head = self.raw().head().map_err(git_err)?;
        Ok(head.shorthand().map_err(git_err)?.to_string())
    }

    pub fn merge_in_progress(&self) -> bool {
        self.raw().state() == RepositoryState::Merge
            || self.raw().path().join("MERGE_HEAD").exists()
    }

    fn upstream_oid(&self) -> Result<Option<Oid>> {
        let branch = self.current_branch()?;
        let name = format!("refs/remotes/origin/{branch}");
        match self.raw().find_reference(&name) {
            Ok(reference) => Ok(Some(reference.target().ok_or_else(|| {
                AppError::Unsupported("remote ref không trỏ tới commit".into())
            })?)),
            Err(_) => Ok(None),
        }
    }

    pub fn has_upstream(&self) -> bool {
        self.upstream_oid().ok().flatten().is_some()
    }

    pub fn ahead_behind(&self) -> Result<(usize, usize)> {
        let local = self
            .raw()
            .head()
            .map_err(git_err)?
            .target()
            .ok_or_else(|| AppError::Unsupported("HEAD chưa có commit".into()))?;
        match self.upstream_oid()? {
            Some(upstream) => self
                .raw()
                .graph_ahead_behind(local, upstream)
                .map_err(git_err),
            None => Ok((0, 0)),
        }
    }

    pub fn fetch(&self, token: Option<&str>) -> Result<()> {
        let repo = self.raw();
        let mut remote = repo.find_remote("origin").map_err(|_| {
            AppError::Unsupported("chưa cấu hình remote 'origin' cho vault này".into())
        })?;
        let mut options = FetchOptions::new();
        options.remote_callbacks(callbacks(token));
        options.download_tags(AutotagOption::None);
        remote
            .fetch(
                &["refs/heads/*:refs/remotes/origin/*"],
                Some(&mut options),
                None,
            )
            .map_err(git_err)
    }

    /// Chỉ tải ref về, **không** đụng working tree và không merge.
    ///
    /// Đây là thao tác duy nhất được phép chạy khi người dùng bấm "Kiểm tra bản mới".
    /// App **không bao giờ** tự gọi hàm này: không polling, không tự pull khi mở app.
    pub fn check_remote(&self, token: Option<&str>) -> Result<()> {
        self.fetch(token)
    }

    /// Fetch rồi: fast-forward nếu có thể, ngược lại merge và trả danh sách xung đột.
    pub fn pull(&self, token: Option<&str>) -> Result<SyncOutcome> {
        self.fetch(token)?;
        let repo = self.raw();
        let branch = self.current_branch()?;

        let Some(upstream) = self.upstream_oid()? else {
            return Ok(SyncOutcome {
                state: "local".into(),
                branch,
                ahead: 0,
                behind: 0,
                conflicts: Vec::new(),
                message: "remote chưa có nhánh này".into(),
            });
        };

        let local = repo
            .head()
            .map_err(git_err)?
            .target()
            .ok_or_else(|| AppError::Unsupported("HEAD chưa có commit".into()))?;
        let (ahead, behind) = repo.graph_ahead_behind(local, upstream).map_err(git_err)?;

        if behind == 0 {
            return Ok(SyncOutcome {
                state: "synced".into(),
                branch,
                ahead,
                behind,
                conflicts: Vec::new(),
                message: if ahead > 0 {
                    format!("{ahead} commit local chưa push")
                } else {
                    "đã là mới nhất".into()
                },
            });
        }

        if ahead == 0 && self.status()?.changed == 0 {
            // Fast-forward an toàn: worktree sạch, không mất gì.
            let object = repo.find_object(upstream, None).map_err(git_err)?;
            let mut checkout = CheckoutBuilder::new();
            checkout.force();
            repo.checkout_tree(&object, Some(&mut checkout))
                .map_err(git_err)?;
            let refname = format!("refs/heads/{branch}");
            repo.reference(&refname, upstream, true, "coopnote: fast-forward")
                .map_err(git_err)?;
            repo.set_head(&refname).map_err(git_err)?;
            return Ok(SyncOutcome {
                state: "synced".into(),
                branch,
                ahead: 0,
                behind: 0,
                conflicts: Vec::new(),
                message: "đã cập nhật từ remote".into(),
            });
        }

        let annotated = repo.find_annotated_commit(upstream).map_err(git_err)?;
        let mut merge_options = MergeOptions::new();
        let mut checkout = CheckoutBuilder::new();
        checkout.safe();
        repo.merge(&[&annotated], Some(&mut merge_options), Some(&mut checkout))
            .map_err(git_err)?;

        if repo.index().map_err(git_err)?.has_conflicts() {
            let conflicts = self.conflicts()?;
            return Ok(SyncOutcome {
                state: "conflict".into(),
                branch,
                ahead,
                behind,
                message: format!("{} file xung đột", conflicts.len()),
                conflicts,
            });
        }

        // Merge sạch: libgit2 KHÔNG ghi MERGE_HEAD (chỉ ghi khi có xung đột),
        // nên phải tạo merge commit trực tiếp từ oid upstream.
        let message = format!("merge origin/{branch} vào {branch}");
        self.commit_merge(&message, upstream)?;
        Ok(SyncOutcome {
            state: "synced".into(),
            branch,
            ahead: 0,
            behind: 0,
            conflicts: Vec::new(),
            message: "đã merge từ remote".into(),
        })
    }

    pub fn push(&self, token: Option<&str>) -> Result<()> {
        let repo = self.raw();
        let branch = self.current_branch()?;
        let mut remote = repo.find_remote("origin").map_err(|_| {
            AppError::Unsupported("chưa cấu hình remote 'origin' cho vault này".into())
        })?;
        let mut options = PushOptions::new();
        options.remote_callbacks(callbacks(token));
        let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
        remote
            .push(&[refspec.as_str()], Some(&mut options))
            .map_err(|err| {
                let message = err.message();
                if message.contains("non-fast-forward")
                    || message.contains("failed to push")
                    || message.contains("not present locally")
                {
                    AppError::Unsupported("remote có commit mới: cần pull trước khi push".into())
                } else {
                    AppError::Unsupported(format!("git push: {message}"))
                }
            })
    }

    pub fn conflicts(&self) -> Result<Vec<ConflictInfo>> {
        let repo = self.raw();
        let index = repo.index().map_err(git_err)?;
        let mut out = Vec::new();
        let conflicts = index.conflicts().map_err(git_err)?;

        for item in conflicts {
            let conflict = item.map_err(git_err)?;
            let path = conflict
                .our
                .as_ref()
                .or(conflict.their.as_ref())
                .or(conflict.ancestor.as_ref())
                .map(|entry| String::from_utf8_lossy(&entry.path).to_string())
                .unwrap_or_default();

            let read = |entry: &Option<git2::IndexEntry>| -> String {
                entry
                    .as_ref()
                    .and_then(|value| repo.find_blob(value.id).ok())
                    .map(|blob| String::from_utf8_lossy(blob.content()).to_string())
                    .unwrap_or_default()
            };
            let base = if conflict.ancestor.is_some() {
                Some(read(&conflict.ancestor))
            } else {
                None
            };

            out.push(ConflictInfo {
                path,
                ours: read(&conflict.our),
                theirs: read(&conflict.their),
                base,
            });
        }
        Ok(out)
    }

    /// Giải quyết 1 file: lấy bản ours/theirs, hoặc nội dung người dùng sửa tay.
    pub fn resolve_conflict(
        &self,
        rel: &str,
        resolution: Resolution,
        custom: Option<&str>,
    ) -> Result<()> {
        let repo = self.raw();
        let workdir = repo
            .workdir()
            .ok_or_else(|| AppError::Unsupported("repo không có worktree".into()))?;
        let abs = crate::vault::fs::resolve_in_root(workdir, rel)?;

        let index = repo.index().map_err(git_err)?;
        let mut picked: Option<String> = None;
        let mut found = false;

        let conflicts = index.conflicts().map_err(git_err)?;
        for item in conflicts {
            let conflict = item.map_err(git_err)?;
            let path = conflict
                .our
                .as_ref()
                .or(conflict.their.as_ref())
                .or(conflict.ancestor.as_ref())
                .map(|entry| String::from_utf8_lossy(&entry.path).to_string())
                .unwrap_or_default();
            if path != rel {
                continue;
            }
            found = true;
            let chosen = match resolution {
                Resolution::Ours => conflict.our.as_ref().map(|e| e.id),
                Resolution::Theirs => conflict.their.as_ref().map(|e| e.id),
                Resolution::Custom => None,
            };
            if let Some(oid) = chosen {
                let blob = repo.find_blob(oid).map_err(git_err)?;
                picked = Some(String::from_utf8_lossy(blob.content()).to_string());
            }
            break;
        }

        if !found {
            return Err(AppError::NotFound(format!(
                "{rel} không nằm trong danh sách xung đột"
            )));
        }

        let content = match resolution {
            Resolution::Custom => custom
                .ok_or_else(|| AppError::InvalidInput("thiếu nội dung cho bản tự sửa".into()))?
                .to_string(),
            _ => picked.ok_or_else(|| {
                AppError::Unsupported(format!("{rel} không có bản tương ứng (bị xoá?)"))
            })?,
        };

        crate::vault::fs::atomic_write(&abs, content.as_bytes())?;
        let mut index = repo.index().map_err(git_err)?;
        index.add_path(std::path::Path::new(rel)).map_err(git_err)?;
        index.write().map_err(git_err)?;
        Ok(())
    }

    /// Kết thúc merge sau khi người dùng giải quyết xong xung đột.
    pub fn finish_merge(&self, message: &str) -> Result<String> {
        let repo = self.raw();
        if repo.index().map_err(git_err)?.has_conflicts() {
            return Err(AppError::Unsupported(
                "còn file xung đột chưa giải quyết".into(),
            ));
        }

        // MERGE_HEAD là file (không phải ref) — đọc trực tiếp, không cần &mut Repository.
        let merge_head_path = repo.path().join("MERGE_HEAD");
        let text = std::fs::read_to_string(&merge_head_path).map_err(|_| {
            AppError::Unsupported("không có merge đang dở (thiếu MERGE_HEAD)".into())
        })?;
        let theirs_id = Oid::from_str(text.lines().next().unwrap_or("").trim())
            .map_err(|_| AppError::Unsupported("MERGE_HEAD không hợp lệ".into()))?;

        self.commit_merge(message, theirs_id)
    }

    /// Tạo merge commit từ index hiện tại, parent thứ hai là `theirs_id`.
    ///
    /// Dùng cho cả merge sạch (libgit2 không ghi MERGE_HEAD) và merge sau khi
    /// người dùng giải quyết xung đột (đọc MERGE_HEAD rồi gọi đây).
    fn commit_merge(&self, message: &str, theirs_id: Oid) -> Result<String> {
        let repo = self.raw();
        let head = repo
            .head()
            .map_err(git_err)?
            .peel_to_commit()
            .map_err(git_err)?;
        let theirs = repo.find_commit(theirs_id).map_err(git_err)?;

        let mut index = repo.index().map_err(git_err)?;
        let tree_id = index.write_tree().map_err(git_err)?;
        let tree = repo.find_tree(tree_id).map_err(git_err)?;
        let signature = self.signature()?;
        let parents = [&head, &theirs];

        let oid = repo
            .commit(
                Some("HEAD"),
                &signature,
                &signature,
                message,
                &tree,
                &parents,
            )
            .map_err(git_err)?;
        repo.cleanup_state().map_err(git_err)?;
        Ok(oid.to_string())
    }

    /// Huỷ merge. ĐÂY LÀ ĐƯỜNG DUY NHẤT dùng reset cứng, và chỉ khi người dùng chọn.
    pub fn abort_merge(&self) -> Result<()> {
        let repo = self.raw();
        if !self.merge_in_progress() {
            return Err(AppError::Unsupported("không có merge nào đang dở".into()));
        }
        let head = repo
            .head()
            .map_err(git_err)?
            .peel_to_commit()
            .map_err(git_err)?;
        // Force checkout: trên Windows, reset với checkout mặc định (SAFE) không ghi đè
        // file đang có conflict marker → phải ép. Vẫn chỉ trong đường abort do người dùng bấm.
        let mut checkout = CheckoutBuilder::new();
        checkout.force();
        repo.reset(head.as_object(), ResetType::Hard, Some(&mut checkout))
            .map_err(git_err)?;
        repo.cleanup_state().map_err(git_err)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(dir: &std::path::Path, rel: &str, content: &str) {
        let path = dir.join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("mkdir");
        }
        fs::write(path, content).expect("write");
    }

    struct Fixture {
        _root: tempfile::TempDir,
        origin: std::path::PathBuf,
        a: std::path::PathBuf,
        b: std::path::PathBuf,
    }

    /// Dựng: bare origin + clone A + clone B, có README ban đầu.
    fn fixture() -> Fixture {
        let root = tempfile::tempdir().expect("tempdir");
        let origin = root.path().join("origin.git");
        git2::Repository::init_bare(&origin).expect("init bare");

        let seed = root.path().join("seed");
        fs::create_dir_all(&seed).expect("mkdir seed");
        let repo = GitRepo::open_or_init(&seed).expect("init seed");
        repo.set_remote(origin.to_string_lossy().as_ref())
            .expect("remote");
        write(&seed, "shared.md", "# Gốc\n");
        repo.commit_all("gốc").expect("commit").expect("có");
        repo.push(None).expect("push đầu");

        // Bare repo mới init có HEAD trỏ refs/heads/master; đảm bảo trỏ đúng branch
        // vừa push để clone không báo "remote HEAD refers to nonexistent ref".
        let branch = repo.current_branch().expect("branch");
        let bare = git2::Repository::open_bare(&origin).expect("open bare");
        bare.set_head(&format!("refs/heads/{branch}"))
            .expect("set head");

        let a = root.path().join("a");
        let b = root.path().join("b");
        let url = origin.to_string_lossy().to_string();
        GitRepo::clone_from(&url, &a, None).expect("clone a");
        GitRepo::clone_from(&url, &b, None).expect("clone b");

        Fixture {
            _root: root,
            origin,
            a,
            b,
        }
    }

    fn open(path: &std::path::Path) -> GitRepo {
        GitRepo::open(path).expect("open")
    }

    /// Bất biến sản phẩm: kiểm tra remote chỉ tải ref, KHÔNG merge, KHÔNG đụng file.
    /// Nhờ vậy thành viên team không nhận bản mới ngoài ý muốn.
    #[test]
    fn check_remote_only_fetches_refs() {
        let f = fixture();
        let a = open(&f.a);
        write(&f.a, "moi.md", "# Mới\n");
        a.commit_all("them moi").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        // Chưa kiểm tra → chưa biết remote có gì.
        assert_eq!(b.ahead_behind().expect("ahead_behind").1, 0);
        assert!(!f.b.join("moi.md").exists());

        b.check_remote(None).expect("check");

        // Đã biết mình behind 1...
        assert_eq!(b.ahead_behind().expect("ahead_behind").1, 1);
        // ...nhưng file vẫn chưa xuất hiện, working tree vẫn sạch.
        assert!(
            !f.b.join("moi.md").exists(),
            "check_remote không được merge"
        );
        assert_eq!(b.status().expect("status").changed, 0);

        // Chỉ khi người dùng pull thì thay đổi mới được áp dụng.
        let outcome = b.pull(None).expect("pull");
        assert_eq!(outcome.state, "synced");
        assert!(f.b.join("moi.md").exists());
    }

    #[test]
    fn fast_forward_when_no_local_changes() {
        let f = fixture();
        write(&f.a, "moi.md", "# Mới\n");
        let a = open(&f.a);
        a.commit_all("thêm mới").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        let outcome = b.pull(None).expect("pull");
        assert_eq!(outcome.state, "synced");
        assert!(f.b.join("moi.md").exists(), "phải fast-forward có file mới");
    }

    #[test]
    fn divergent_changes_merge_without_conflict() {
        let f = fixture();
        let a = open(&f.a);
        write(&f.a, "a.md", "# A\n");
        a.commit_all("a thêm a.md").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        write(&f.b, "b.md", "# B\n");
        b.commit_all("b thêm b.md").expect("commit").expect("có");

        let outcome = b.pull(None).expect("pull");
        assert_eq!(outcome.state, "synced", "message: {}", outcome.message);
        assert!(f.b.join("a.md").exists());
        assert!(f.b.join("b.md").exists());
        // Merge commit có 2 parent.
        let head = b
            .raw()
            .head()
            .expect("head")
            .peel_to_commit()
            .expect("commit");
        assert_eq!(head.parent_count(), 2);
    }

    #[test]
    fn conflict_detected_resolved_ours_then_push() {
        let f = fixture();
        let a = open(&f.a);
        write(&f.a, "shared.md", "# Bản của A\n");
        a.commit_all("a sửa").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        write(&f.b, "shared.md", "# Bản của B\n");
        b.commit_all("b sửa").expect("commit").expect("có");

        let outcome = b.pull(None).expect("pull");
        assert_eq!(outcome.state, "conflict");
        assert_eq!(outcome.conflicts.len(), 1);
        assert_eq!(outcome.conflicts[0].path, "shared.md");
        assert!(outcome.conflicts[0].ours.contains("Bản của B"));
        assert!(outcome.conflicts[0].theirs.contains("Bản của A"));

        b.resolve_conflict("shared.md", Resolution::Ours, None)
            .expect("resolve");
        b.finish_merge("giải quyết theo bản của B").expect("finish");

        let content = fs::read_to_string(f.b.join("shared.md")).expect("read");
        assert!(content.contains("Bản của B"));
        b.push(None).expect("push sau merge");
    }

    #[test]
    fn abort_merge_restores_local_version() {
        let f = fixture();
        let a = open(&f.a);
        write(&f.a, "shared.md", "# A\n");
        a.commit_all("a").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        write(&f.b, "shared.md", "# B\n");
        b.commit_all("b").expect("commit").expect("có");
        let outcome = b.pull(None).expect("pull");
        assert_eq!(outcome.state, "conflict");

        b.abort_merge().expect("abort");
        assert!(!b.merge_in_progress());
        let content = fs::read_to_string(f.b.join("shared.md")).expect("read");
        // Windows runner có core.autocrlf → nội dung checkout là CRLF.
        assert_eq!(
            content.replace("\r\n", "\n"),
            "# B\n",
            "phải quay về bản local trước merge"
        );
        assert_eq!(b.status().expect("status").changed, 0);
    }

    #[test]
    fn merge_in_progress_detected_after_reopen() {
        let f = fixture();
        let a = open(&f.a);
        write(&f.a, "shared.md", "# A\n");
        a.commit_all("a").expect("commit").expect("có");
        a.push(None).expect("push");

        let b = open(&f.b);
        write(&f.b, "shared.md", "# B\n");
        b.commit_all("b").expect("commit").expect("có");
        assert_eq!(b.pull(None).expect("pull").state, "conflict");
        drop(b);

        // Mô phỏng app bị tắt giữa lúc merge.
        let reopened = open(&f.b);
        assert!(reopened.merge_in_progress(), "phải phát hiện merge dở");
        assert_eq!(reopened.conflicts().expect("conflicts").len(), 1);
    }

    #[test]
    fn push_rejected_when_remote_is_ahead() {
        let f = fixture();
        let a = open(&f.a);
        let b = open(&f.b);

        write(&f.a, "a.md", "# A\n");
        a.commit_all("a").expect("commit").expect("có");
        write(&f.b, "b.md", "# B\n");
        b.commit_all("b").expect("commit").expect("có");
        a.push(None).expect("a push");

        let err = b.push(None).expect_err("b phải bị chặn");
        assert!(err.to_string().contains("cần pull"), "err: {err}");
        assert!(f.origin.exists());
    }

    #[test]
    fn no_remote_is_reported_not_crash() {
        let dir = tempfile::tempdir().expect("tempdir");
        let repo = GitRepo::open_or_init(dir.path()).expect("init");
        fs::write(dir.path().join("a.md"), "a\n").expect("write");
        repo.commit_all("x").expect("commit").expect("có");

        let err = repo.pull(None).expect_err("phải báo lỗi");
        assert!(err.to_string().contains("remote"));
    }
}
