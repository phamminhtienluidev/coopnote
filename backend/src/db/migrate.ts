import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

/**
 * Chạy migration cho SQLite của Node — thay cho `wrangler d1 migrations apply`.
 *
 * Phải có bảng theo dõi: các file `.sql` KHÔNG idempotent (0004 drop/reraise
 * bảng), nên chạy lại toàn bộ mỗi lần khởi động sẽ hỏng dữ liệu.
 *
 * Mỗi file chạy trong một transaction cùng với việc ghi tên file vào
 * `schema_migrations` → không bao giờ ghi nhận "đã chạy" khi SQL thất bại.
 */
export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function applyMigrations(raw: DatabaseSync, dir: string): MigrationResult {
  raw.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );

  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  const applied: string[] = [];
  const skipped: string[] = [];
  const isApplied = raw.prepare("SELECT 1 AS hit FROM schema_migrations WHERE name = ?");

  for (const file of files) {
    if (isApplied.get(file)) {
      skipped.push(file);
      continue;
    }

    const sql = readFileSync(join(dir, file), "utf8");
    raw.exec("BEGIN IMMEDIATE");
    try {
      raw.exec(sql);
      raw
        .prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)")
        .run(file, Math.floor(Date.now() / 1000));
      raw.exec("COMMIT");
      applied.push(file);
    } catch (error) {
      try {
        raw.exec("ROLLBACK");
      } catch {
        // Bỏ qua: lỗi gốc bên dưới mới cần biết.
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`migration ${file} thất bại: ${reason}`);
    }
  }

  return { applied, skipped };
}
