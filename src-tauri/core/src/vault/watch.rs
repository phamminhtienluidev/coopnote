//! Theo dõi thay đổi file trong vault (ADR: nguồn sự thật là file).
//!
//! Lõi chỉ phát sự kiện qua channel; tầng Tauri chuyển thành event cho UI.
//! Nhờ vậy core vẫn không phụ thuộc Tauri và test được bằng thư mục tạm.

use crate::error::{AppError, Result};
use notify::RecursiveMode;
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use std::path::Path;
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

const DEBOUNCE: Duration = Duration::from_millis(400);

pub struct VaultWatcher {
    // Giữ debouncer sống cùng watcher; drop là dừng theo dõi.
    _debouncer: Debouncer<notify::RecommendedWatcher, RecommendedCache>,
    events: Option<Receiver<Vec<String>>>,
}

impl VaultWatcher {
    pub fn start(root: &Path) -> Result<Self> {
        let root_owned = root.to_path_buf();
        let (tx, rx) = channel::<Vec<String>>();

        let mut debouncer = new_debouncer(DEBOUNCE, None, move |result: DebounceEventResult| {
            let Ok(events) = result else { return };

            let mut changed: Vec<String> = Vec::new();
            for ev in events {
                for path in ev.paths.iter() {
                    if let Some(rel) = relevant(path, &root_owned) {
                        if !changed.contains(&rel) {
                            changed.push(rel);
                        }
                    }
                }
            }

            if !changed.is_empty() {
                // Người nhận đã drop (app đóng / đổi vault) thì bỏ qua, không panic.
                let _ = tx.send(changed);
            }
        })
        .map_err(|e| AppError::Unsupported(format!("không tạo được watcher: {e}")))?;

        debouncer
            .watch(root, RecursiveMode::Recursive)
            .map_err(|e| AppError::Unsupported(format!("không theo dõi được vault: {e}")))?;

        Ok(Self {
            _debouncer: debouncer,
            events: Some(rx),
        })
    }

    /// Lấy receiver một lần duy nhất (thread khác sẽ đọc sự kiện).
    pub fn take_events(&mut self) -> Option<Receiver<Vec<String>>> {
        self.events.take()
    }
}

/// Chỉ quan tâm file `.md`, bỏ thư mục ẩn và thư mục build.
fn relevant(path: &Path, root: &Path) -> Option<String> {
    if !path.is_file() {
        return None;
    }
    let name = path.file_name()?.to_string_lossy().to_string();
    if name.starts_with('.') || !name.to_lowercase().ends_with(".md") {
        return None;
    }

    let rel = path.strip_prefix(root).ok()?;
    for component in rel.components() {
        let part = component.as_os_str().to_string_lossy();
        if part.starts_with('.') || matches!(part.as_ref(), "node_modules" | "target" | "dist") {
            return None;
        }
    }

    Some(rel.to_string_lossy().replace('\\', "/"))
}

/// Đường dẫn tuyệt đối → tương đối (dùng cho payload sự kiện).
pub fn to_rel(path: &Path, root: &Path) -> Option<String> {
    path.strip_prefix(root)
        .ok()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, Instant};

    fn wait_for_event(rx: &Receiver<Vec<String>>, timeout: Duration) -> Option<Vec<String>> {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if let Ok(v) = rx.recv_timeout(Duration::from_millis(100)) {
                return Some(v);
            }
        }
        None
    }

    #[test]
    fn detects_new_markdown_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut watcher = VaultWatcher::start(dir.path()).expect("start watcher");
        let rx = watcher.take_events().expect("events");

        fs::write(dir.path().join("moi.md"), "# Mới\n").expect("write");

        let events = wait_for_event(&rx, Duration::from_secs(5)).expect("phải có event");
        assert!(events.iter().any(|p| p == "moi.md"), "events = {events:?}");
    }

    #[test]
    fn ignores_non_markdown_and_hidden() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut watcher = VaultWatcher::start(dir.path()).expect("start watcher");
        let rx = watcher.take_events().expect("events");

        fs::write(dir.path().join("a.txt"), "x").expect("write txt");
        fs::write(dir.path().join(".hidden.md"), "x").expect("write hidden");

        // Không có event nào trong 1.2s (debounce 400ms)
        assert!(wait_for_event(&rx, Duration::from_millis(1200)).is_none());
    }
}
