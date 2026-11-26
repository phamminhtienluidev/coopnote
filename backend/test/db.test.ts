import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../src/db/migrate";
import { openSqlite, type OpenedDatabase } from "../src/db/sqlite";

/**
 * Test cho tầng DB dùng trên VPS. Ba thứ dễ sai nhất khi rời D1:
 * 1. `batch()` có thật sự atomic không (D1: có).
 * 2. Khoá ngoại có được bật không (SQLite: mặc định TẮT, D1: bật).
 * 3. Migration có chạy lại file cũ không (0004 drop bảng → chạy lại là mất dữ liệu).
 */

const MIGRATIONS = join(process.cwd(), "migrations");

function freshDb(): OpenedDatabase {
  const opened = openSqlite(":memory:");
  applyMigrations(opened.raw, MIGRATIONS);
  return opened;
}

let seq = 0;
function insertUser(opened: OpenedDatabase, id = `u${++seq}`): string {
  opened.raw
    .prepare(
      `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
       VALUES (?, ?, NULL, 'x', NULL, 1700000000)`,
    )
    .run(id, `${id}@test.local`);
  return id;
}

describe("adapter SQLite ↔ D1", () => {
  it("batch() atomic: câu thứ hai lỗi thì câu thứ nhất không được ghi", async () => {
    const opened = freshDb();
    insertUser(opened, "u1");

    await expect(
      opened.db.batch([
        opened.db
          .prepare(
            `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
             VALUES ('u2', 'u2@test.local', NULL, 'x', NULL, 1700000000)`,
          ),
        // Trùng khoá chính → cả transaction phải huỷ.
        opened.db
          .prepare(
            `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
             VALUES ('u2', 'u2b@test.local', NULL, 'x', NULL, 1700000000)`,
          ),
      ]),
    ).rejects.toThrow();

    const row = await opened.db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(row?.n).toBe(1);
    const leaked = await opened.db
      .prepare("SELECT id FROM users WHERE id = 'u2'")
      .first<{ id: string }>();
    expect(leaked).toBeNull();

    // Transaction đã đóng: câu lệnh sau vẫn chạy được (không kẹt BEGIN).
    await opened.db
      .prepare(
        `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
         VALUES ('u3', 'u3@test.local', NULL, 'x', NULL, 1700000000)`,
      )
      .run();
  });

  it("batch() commit tất cả khi mọi câu thành công", async () => {
    const opened = freshDb();
    await opened.db.batch([
      opened.db
        .prepare(
          `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
           VALUES ('a1', 'a1@test.local', NULL, 'x', NULL, 1700000000)`,
        ),
      opened.db
        .prepare(
          `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
           VALUES ('a2', 'a2@test.local', NULL, 'x', NULL, 1700000000)`,
        ),
    ]);
    const row = await opened.db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(row?.n).toBe(2);
  });

  it("batch([]) không mở transaction", async () => {
    const opened = freshDb();
    await expect(opened.db.batch([])).resolves.toEqual([]);
    await opened.db.prepare("SELECT 1 AS one").first();
  });

  it("bật foreign key: membership trỏ tới team không tồn tại bị từ chối", async () => {
    const opened = freshDb();
    const userId = insertUser(opened);

    await expect(
      opened.db
        .prepare(
          `INSERT INTO memberships (team_id, user_id, role, status, created_at)
           VALUES ('khong-co-team', ?, 'owner', 'active', 1700000000)`,
        )
        .bind(userId)
        .run(),
    ).rejects.toThrow();

    // Và FK thật sự được bật (không phải vô tình fail vì lý do khác).
    const pragma = opened.raw.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
    expect(pragma.foreign_keys).toBe(1);
  });

  it("bind undefined → NULL, boolean → 0/1 (giống D1)", async () => {
    const opened = freshDb();
    const userId = insertUser(opened);
    await opened.db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET count = excluded.count`,
      )
      .bind(undefined, true, 1)
      .run();
    const row = await opened.db
      .prepare("SELECT key, window_start, count FROM rate_limits")
      .first<{ key: string | null; window_start: number; count: number }>();
    expect(row?.key).toBeNull();
    expect(row?.window_start).toBe(1);
    expect(row?.count).toBe(1);
    expect(userId).toBeTruthy();
  });

  it("run() trả meta.changes; first(col) trả đúng một cột", async () => {
    const opened = freshDb();
    insertUser(opened, "m1");
    const result = await opened.db
      .prepare("UPDATE users SET display_name = ? WHERE id = ?")
      .bind("An", "m1")
      .run();
    expect(result.meta.changes).toBe(1);

    const name = await opened.db
      .prepare("SELECT display_name FROM users WHERE id = ?")
      .bind("m1")
      .first<string>("display_name");
    expect(name).toBe("An");

    const missing = await opened.db
      .prepare("SELECT display_name FROM users WHERE id = ?")
      .bind("khong-co")
      .first<string>("display_name");
    expect(missing).toBeNull();
  });
});

describe("migration runner", () => {
  it("chạy lại không áp dụng file cũ (0004 drop bảng nên tuyệt đối không được chạy 2 lần)", () => {
    const opened = openSqlite(":memory:");
    const first = applyMigrations(opened.raw, MIGRATIONS);
    expect(first.applied.length).toBeGreaterThanOrEqual(4);

    const second = applyMigrations(opened.raw, MIGRATIONS);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(first.applied);
  });

  it("SQL lỗi: huỷ cả file và không ghi nhận đã chạy", () => {
    const dir = mkdtempSync(join(tmpdir(), "coopnote-mig-"));
    try {
      writeFileSync(
        join(dir, "0001_bad.sql"),
        "CREATE TABLE tam (x INTEGER);\nINSERT INTO khong_ton_tai (x) VALUES (1);\n",
      );
      const opened = openSqlite(":memory:");

      expect(() => applyMigrations(opened.raw, dir)).toThrow(/0001_bad\.sql/);

      const table = opened.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tam'")
        .get();
      expect(table).toBeUndefined();
      const recorded = opened.raw
        .prepare("SELECT COUNT(*) AS n FROM schema_migrations")
        .get() as { n: number };
      expect(recorded.n).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("file mới được áp dụng theo thứ tự tên", () => {
    const dir = mkdtempSync(join(tmpdir(), "coopnote-mig-"));
    try {
      writeFileSync(join(dir, "0002_hai.sql"), "CREATE TABLE hai (x INTEGER);\n");
      writeFileSync(join(dir, "0001_mot.sql"), "CREATE TABLE mot (x INTEGER);\n");
      const opened = openSqlite(":memory:");
      const result = applyMigrations(opened.raw, dir);
      expect(result.applied).toEqual(["0001_mot.sql", "0002_hai.sql"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
