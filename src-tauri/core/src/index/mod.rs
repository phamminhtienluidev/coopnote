//! Index SQLite — **bản dẫn xuất** từ file `.md`, không phải nguồn sự thật (ADR-002/003).
//!
//! Quy tắc: xoá `index.sqlite` thì rebuild lại 100% từ vault, không mất gì.
//! Index nằm NGOÀI vault (`%APPDATA%/coopnote/vaults/<hash>/index.sqlite`).

use crate::error::{AppError, Result};
use crate::vault::Vault;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS notes(
  id      TEXT PRIMARY KEY,
  path    TEXT UNIQUE NOT NULL,
  mtime   INTEGER NOT NULL,
  size    INTEGER NOT NULL,
  hash    TEXT NOT NULL,
  title   TEXT NOT NULL,
  status  TEXT,
  body    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS props(
  note_id TEXT NOT NULL,
  key     TEXT NOT NULL,
  value   TEXT NOT NULL,
  PRIMARY KEY (note_id, key)
);
CREATE INDEX IF NOT EXISTS idx_props_key ON props(key, value);
CREATE TABLE IF NOT EXISTS links(
  src_id  TEXT NOT NULL,
  dst_raw TEXT NOT NULL,
  dst_id  TEXT,
  PRIMARY KEY (src_id, dst_raw)
);
CREATE INDEX IF NOT EXISTS idx_links_dst ON links(dst_id);
"#;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStats {
    pub scanned: usize,
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRow {
    pub id: String,
    pub path: String,
    pub title: String,
    pub status: Option<String>,
    pub props: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub total: usize,
    pub rows: Vec<NoteRow>,
}

fn row_to_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteRow> {
    Ok(NoteRow {
        id: row.get(0)?,
        path: row.get(1)?,
        title: row.get(2)?,
        status: row.get(3)?,
        props: Default::default(),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub id: String,
    pub path: String,
    pub title: String,
    pub status: Option<String>,
}

pub struct Index {
    conn: Connection,
}

impl Index {
    /// Mở (và tạo nếu chưa có) index tại đường dẫn bất kỳ.
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(AppError::Io)?;
        }
        let conn = Connection::open(db_path).map_err(db_err)?;
        Self::from_conn(conn)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self> {
        // WAL: đọc không chặn ghi; temp_store MEMORY cho sort/group nhỏ.
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");
        let _ = conn.pragma_update(None, "foreign_keys", "ON");
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Ok(Self { conn })
    }

    pub fn note_count(&self) -> Result<usize> {
        let n: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
            .map_err(db_err)?;
        Ok(n as usize)
    }

    /// Toàn bộ path đã index, sắp xếp — dùng để dựng cây file không cần quét đĩa.
    pub fn paths(&self) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path FROM notes ORDER BY path")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_err)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(db_err)
    }

    pub fn note_meta(&self, path: &str) -> Result<Option<NoteMeta>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, path, title, status FROM notes WHERE path = ?1")
            .map_err(db_err)?;
        let mut rows = stmt.query(params![path]).map_err(db_err)?;
        match rows.next().map_err(db_err)? {
            Some(row) => Ok(Some(NoteMeta {
                id: row.get(0).map_err(db_err)?,
                path: row.get(1).map_err(db_err)?,
                title: row.get(2).map_err(db_err)?,
                status: row.get(3).map_err(db_err)?,
            })),
            None => Ok(None),
        }
    }

    pub fn by_status(&self, status: &str) -> Result<Vec<NoteMeta>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, path, title, status FROM notes WHERE status = ?1 ORDER BY title COLLATE NOCASE")
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![status], |row| {
                Ok(NoteMeta {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    title: row.get(2)?,
                    status: row.get(3)?,
                })
            })
            .map_err(db_err)?;

        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(db_err)
    }

    /// Đồng bộ index với vault: thêm/sửa/xoá theo `mtime` + `size`.
    /// `scanned` = số note quét; `updated` chỉ tính file thực sự đổi.
    pub fn sync(&mut self, vault: &Vault) -> Result<SyncStats> {
        let mut stats = SyncStats::default();
        let paths = vault.notes()?;
        stats.scanned = paths.len();

        let tx = self.conn.transaction().map_err(db_err)?;
        {
            let mut existing = std::collections::HashMap::<String, (String, i64, i64)>::new();
            {
                let mut stmt = tx
                    .prepare("SELECT path, id, mtime, size FROM notes")
                    .map_err(db_err)?;
                let rows = stmt
                    .query_map([], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, i64>(2)?,
                            row.get::<_, i64>(3)?,
                        ))
                    })
                    .map_err(db_err)?;
                for row in rows {
                    let (path, id, mtime, size) = row.map_err(db_err)?;
                    existing.insert(path, (id, mtime, size));
                }
            }

            for rel in &paths {
                let abs = vault.root().join(rel);
                let meta = std::fs::metadata(&abs).map_err(AppError::Io)?;
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let size = meta.len() as i64;

                if let Some((_, old_mtime, old_size)) = existing.get(rel) {
                    if *old_mtime == mtime && *old_size == size {
                        continue;
                    }
                }

                let doc = match vault.read_for_index(rel) {
                    Ok(d) => d,
                    Err(_) => continue, // file đang bị ghi dở / không đọc được → bỏ qua, lần sau
                };

                let is_update = existing.contains_key(rel);
                tx.execute(
                    "DELETE FROM props WHERE note_id = (SELECT id FROM notes WHERE path = ?1)",
                    params![rel],
                )
                .map_err(db_err)?;
                tx.execute(
                    "DELETE FROM links WHERE src_id = (SELECT id FROM notes WHERE path = ?1)",
                    params![rel],
                )
                .map_err(db_err)?;
                tx.execute("DELETE FROM notes WHERE path = ?1", params![rel])
                    .map_err(db_err)?;

                tx.execute(
                    "INSERT INTO notes(id, path, mtime, size, hash, title, status, body)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        doc.id,
                        doc.path,
                        mtime,
                        size,
                        crate::vault::fs::content_hash(doc.body.as_bytes()),
                        doc.title,
                        doc.props.get("status"),
                        doc.body
                    ],
                )
                .map_err(db_err)?;

                for (key, value) in &doc.props {
                    if key == "id" {
                        continue;
                    }
                    tx.execute(
                        "INSERT OR REPLACE INTO props(note_id, key, value) VALUES (?1, ?2, ?3)",
                        params![doc.id, key, value],
                    )
                    .map_err(db_err)?;
                }

                if is_update {
                    stats.updated += 1;
                } else {
                    stats.added += 1;
                }
            }

            let keep: std::collections::HashSet<&String> = paths.iter().collect();
            for path in existing.keys() {
                if !keep.contains(path) {
                    tx.execute(
                        "DELETE FROM props WHERE note_id = (SELECT id FROM notes WHERE path = ?1)",
                        params![path],
                    )
                    .map_err(db_err)?;
                    tx.execute("DELETE FROM notes WHERE path = ?1", params![path])
                        .map_err(db_err)?;
                    stats.removed += 1;
                }
            }
        }
        tx.commit().map_err(db_err)?;
        Ok(stats)
    }

    /// Xoá sạch rồi dựng lại từ đầu. Đây là thao tác phải luôn thành công
    /// (test gate M2: xoá DB → rebuild → cùng kết quả).
    pub fn rebuild(&mut self, vault: &Vault) -> Result<SyncStats> {
        self.conn
            .execute_batch("DELETE FROM props; DELETE FROM links; DELETE FROM notes;")
            .map_err(db_err)?;
        self.sync(vault)
    }

    /// Cập nhật index cho **một** file (dùng sau khi kéo thẻ / sửa prop).
    /// Không quét cả vault → phản hồi nhanh trên vault 10k.
    pub fn sync_one(&mut self, vault: &Vault, rel: &str) -> Result<()> {
        let abs = vault.root().join(rel);
        let meta = match std::fs::metadata(&abs) {
            Ok(m) => m,
            Err(_) => {
                // File đã bị xoá → gỡ khỏi index.
                self.conn
                    .execute(
                        "DELETE FROM props WHERE note_id = (SELECT id FROM notes WHERE path = ?1)",
                        params![rel],
                    )
                    .map_err(db_err)?;
                self.conn
                    .execute("DELETE FROM notes WHERE path = ?1", params![rel])
                    .map_err(db_err)?;
                return Ok(());
            }
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let size = meta.len() as i64;

        let old: Option<(i64, i64)> = self
            .conn
            .query_row(
                "SELECT mtime, size FROM notes WHERE path = ?1",
                params![rel],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok();
        if old == Some((mtime, size)) {
            return Ok(());
        }

        let doc = vault.read_for_index(rel)?;
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute(
            "DELETE FROM props WHERE note_id = (SELECT id FROM notes WHERE path = ?1)",
            params![rel],
        )
        .map_err(db_err)?;
        tx.execute(
            "DELETE FROM links WHERE src_id = (SELECT id FROM notes WHERE path = ?1)",
            params![rel],
        )
        .map_err(db_err)?;
        tx.execute("DELETE FROM notes WHERE path = ?1", params![rel])
            .map_err(db_err)?;
        tx.execute(
            "INSERT INTO notes(id, path, mtime, size, hash, title, status, body)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                doc.id,
                doc.path,
                mtime,
                size,
                crate::vault::fs::content_hash(doc.body.as_bytes()),
                doc.title,
                doc.props.get("status"),
                doc.body
            ],
        )
        .map_err(db_err)?;
        for (key, value) in &doc.props {
            if key == "id" {
                continue;
            }
            tx.execute(
                "INSERT OR REPLACE INTO props(note_id, key, value) VALUES (?1, ?2, ?3)",
                params![doc.id, key, value],
            )
            .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    /// Một trang dữ liệu cho Table/Kanban. `status = Some(..)` để lọc theo cột.
    pub fn page(
        &self,
        status: Option<&str>,
        offset: usize,
        limit: usize,
        sort: &str,
    ) -> Result<Page> {
        let order = match sort {
            "updated" => "mtime DESC",
            _ => "title COLLATE NOCASE ASC",
        };

        let total: i64 = match status {
            Some(s) => self
                .conn
                .query_row(
                    "SELECT COUNT(*) FROM notes WHERE status = ?1",
                    params![s],
                    |row| row.get(0),
                )
                .map_err(db_err)?,
            None => self
                .conn
                .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
                .map_err(db_err)?,
        };

        let sql = match status {
            Some(_) => format!(
                "SELECT id, path, title, status FROM notes WHERE status = ?1 ORDER BY {order} LIMIT ?2 OFFSET ?3"
            ),
            None => format!(
                "SELECT id, path, title, status FROM notes ORDER BY {order} LIMIT ?1 OFFSET ?2"
            ),
        };

        let mut stmt = self.conn.prepare(&sql).map_err(db_err)?;
        let mut rows: Vec<NoteRow> = Vec::new();

        {
            let mapped = match status {
                Some(s) => stmt.query_map(params![s, limit as i64, offset as i64], row_to_row),
                None => stmt.query_map(params![limit as i64, offset as i64], row_to_row),
            }
            .map_err(db_err)?;

            for row in mapped {
                rows.push(row.map_err(db_err)?);
            }
        }

        // Nạp props cho đúng trang này (1 query, không N+1).
        if !rows.is_empty() {
            let ids: Vec<String> = rows.iter().map(|r| r.id.clone()).collect();
            let placeholders = vec!["?"; ids.len()].join(",");
            let sql =
                format!("SELECT note_id, key, value FROM props WHERE note_id IN ({placeholders})");
            let mut stmt = self.conn.prepare(&sql).map_err(db_err)?;
            let mapped = stmt
                .query_map(rusqlite::params_from_iter(ids.iter()), |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .map_err(db_err)?;

            let mut by_id: std::collections::HashMap<
                String,
                std::collections::BTreeMap<String, String>,
            > = std::collections::HashMap::new();
            for item in mapped {
                let (id, key, value) = item.map_err(db_err)?;
                by_id.entry(id).or_default().insert(key, value);
            }
            for row in &mut rows {
                if let Some(props) = by_id.remove(&row.id) {
                    row.props = props;
                }
            }
        }

        Ok(Page {
            total: total as usize,
            rows,
        })
    }

    /// Toàn bộ cặp (key, value) của một note — dùng cho Table/Kanban (M3).
    pub fn props(&self, note_id: &str) -> Result<Vec<(String, String)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM props WHERE note_id = ?1 ORDER BY key")
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![note_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(db_err)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(db_err)
    }
}

fn db_err(err: rusqlite::Error) -> AppError {
    AppError::Database(err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn vault_with(files: &[(&str, &str)]) -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().expect("tempdir");
        for (rel, content) in files {
            let path = dir.path().join(rel);
            fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
            fs::write(path, content).expect("write");
        }
        let vault = Vault::open(dir.path()).expect("open vault");
        (dir, vault)
    }

    #[test]
    fn rebuild_indexes_every_note() {
        let (_dir, vault) = vault_with(&[
            ("a.md", "---\nstatus: todo\n---\n# A\n"),
            ("notes/b.md", "---\nstatus: doing\ntags: [x]\n---\n# B\n"),
            ("notes/c.md", "# C\n"),
        ]);

        let mut index = Index::open_in_memory().expect("open index");
        let stats = index.rebuild(&vault).expect("rebuild");

        assert_eq!(stats.scanned, 3);
        assert_eq!(stats.added, 3);
        assert_eq!(index.note_count().expect("count"), 3);

        let b = index
            .note_meta("notes/b.md")
            .expect("query")
            .expect("phải có");
        assert_eq!(b.title, "B");
        assert_eq!(b.status.as_deref(), Some("doing"));

        let props = index.props(&b.id).expect("props");
        assert!(
            props.contains(&("tags".to_string(), "x".to_string())),
            "props = {props:?}"
        );
    }

    #[test]
    fn rebuild_after_delete_gives_same_result() {
        let (dir, vault) = vault_with(&[("a.md", "# A\n"), ("b.md", "# B\n")]);
        let db = dir.path().join("cache/index.sqlite");

        {
            let mut index = Index::open(&db).expect("open");
            index.rebuild(&vault).expect("rebuild 1");
            assert_eq!(index.note_count().expect("count"), 2);
        }

        fs::remove_file(&db).expect("xoá index");

        let mut fresh = Index::open(&db).expect("mở lại");
        assert_eq!(fresh.note_count().expect("count mới"), 0);
        let stats = fresh.rebuild(&vault).expect("rebuild 2");
        assert_eq!(stats.added, 2);
        assert_eq!(fresh.note_count().expect("count"), 2);
    }

    #[test]
    fn sync_is_incremental() {
        let (_dir, vault) = vault_with(&[("a.md", "# A\n"), ("b.md", "# B\n")]);
        let mut index = Index::open_in_memory().expect("open");

        let first = index.sync(&vault).expect("sync 1");
        assert_eq!((first.added, first.updated, first.removed), (2, 0, 0));

        // Không đổi gì → không update
        let second = index.sync(&vault).expect("sync 2");
        assert_eq!((second.added, second.updated), (0, 0));

        // Sửa 1 file
        std::thread::sleep(std::time::Duration::from_millis(10));
        fs::write(vault.root().join("a.md"), "# A mới\n").expect("write");
        let third = index.sync(&vault).expect("sync 3");
        assert_eq!((third.added, third.updated), (0, 1));
        assert_eq!(
            index.note_meta("a.md").expect("q").expect("có").title,
            "A mới"
        );
    }

    #[test]
    fn sync_removes_deleted_files() {
        let (_dir, vault) = vault_with(&[("a.md", "# A\n"), ("b.md", "# B\n")]);
        let mut index = Index::open_in_memory().expect("open");
        index.sync(&vault).expect("sync");

        fs::remove_file(vault.root().join("b.md")).expect("xoá file");
        let stats = index.sync(&vault).expect("sync lại");
        assert_eq!(stats.removed, 1);
        assert_eq!(index.note_count().expect("count"), 1);
    }

    #[test]
    fn page_paginates_and_filters() {
        let (_dir, vault) = vault_with(&[
            ("a.md", "---\nstatus: todo\nassignee: [lan]\n---\n# A\n"),
            ("b.md", "---\nstatus: todo\n---\n# B\n"),
            ("c.md", "---\nstatus: doing\n---\n# C\n"),
            ("d.md", "---\nstatus: done\n---\n# D\n"),
        ]);
        let mut index = Index::open_in_memory().expect("open");
        index.rebuild(&vault).expect("rebuild");

        let page = index.page(None, 0, 2, "title").expect("page 1");
        assert_eq!(page.total, 4);
        assert_eq!(page.rows.len(), 2);
        assert_eq!(page.rows[0].title, "A");
        assert_eq!(page.rows[1].title, "B");
        assert_eq!(
            page.rows[0].props.get("assignee").map(String::as_str),
            Some("lan")
        );

        let page2 = index.page(None, 2, 2, "title").expect("page 2");
        assert_eq!(page2.rows.len(), 2);
        assert_eq!(page2.rows[0].title, "C");

        let todo = index.page(Some("todo"), 0, 10, "title").expect("todo");
        assert_eq!(todo.total, 2);
        assert!(todo
            .rows
            .iter()
            .all(|r| r.status.as_deref() == Some("todo")));
    }

    #[test]
    fn sync_one_updates_single_note() {
        let (_dir, vault) =
            vault_with(&[("a.md", "---\nstatus: todo\n---\n# A\n"), ("b.md", "# B\n")]);
        let mut index = Index::open_in_memory().expect("open");
        index.rebuild(&vault).expect("rebuild");

        std::thread::sleep(std::time::Duration::from_millis(10));
        vault.set_prop("a.md", "status", "done").expect("set_prop");
        index.sync_one(&vault, "a.md").expect("sync_one");

        let meta = index.note_meta("a.md").expect("q").expect("có");
        assert_eq!(meta.status.as_deref(), Some("done"));

        // note khác không bị đụng
        assert!(index.note_meta("b.md").expect("q").is_some());
    }

    #[test]
    fn sync_one_removes_deleted_note() {
        let (_dir, vault) = vault_with(&[("a.md", "# A\n")]);
        let mut index = Index::open_in_memory().expect("open");
        index.rebuild(&vault).expect("rebuild");
        assert_eq!(index.note_count().expect("count"), 1);

        fs::remove_file(vault.root().join("a.md")).expect("xoá");
        index.sync_one(&vault, "a.md").expect("sync_one");
        assert_eq!(index.note_count().expect("count"), 0);
    }

    #[test]
    fn by_status_groups_notes() {
        let (_dir, vault) = vault_with(&[
            ("a.md", "---\nstatus: todo\n---\n# A\n"),
            ("b.md", "---\nstatus: todo\n---\n# B\n"),
            ("c.md", "---\nstatus: done\n---\n# C\n"),
        ]);
        let mut index = Index::open_in_memory().expect("open");
        index.rebuild(&vault).expect("rebuild");

        let todo = index.by_status("todo").expect("query");
        assert_eq!(todo.len(), 2);
        assert_eq!(todo[0].title, "A");
    }
}
