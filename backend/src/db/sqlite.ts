import { DatabaseSync } from "node:sqlite";
import type { Db, DbMeta, DbStatement } from "./types";

/**
 * Adapter SQLite thật của Node (`node:sqlite`) cho interface `Db`.
 *
 * Route/middleware trước đây viết cho Cloudflare D1 (`prepare/bind/first/all/run/batch/exec`);
 * lớp này triển khai đúng phần API đó nên **không route nào phải sửa** khi đổi runtime.
 *
 * Các điểm cần đúng ngữ nghĩa:
 * - `batch()` chạy trong **một transaction** (sai một câu là huỷ hết) — dùng cho chuyển owner,
 *   thu hồi họ refresh token, webhook.
 * - `PRAGMA foreign_keys = ON`: D1 bật sẵn, SQLite mặc định TẮT.
 * - `undefined` khi bind → NULL, boolean → 0/1 (giống D1).
 */

type SqlValue = string | number | bigint | null | Uint8Array;

function toSqlValue(value: unknown): SqlValue {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value as SqlValue;
}

class SqliteStatement implements DbStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): DbStatement {
    return new SqliteStatement(this.db, this.sql, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params.map(toSqlValue)) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    if (colName !== undefined) return (row[colName] ?? null) as T | null;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{
    results: T[];
    success: true;
    meta: DbMeta;
  }> {
    const started = performance.now();
    const results = this.db.prepare(this.sql).all(...this.params.map(toSqlValue)) as T[];
    return {
      results,
      success: true,
      meta: { changes: 0, last_row_id: 0, duration: performance.now() - started },
    };
  }

  async run(): Promise<{ success: true; meta: DbMeta }> {
    const started = performance.now();
    const info = this.db.prepare(this.sql).run(...this.params.map(toSqlValue));
    return {
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        duration: performance.now() - started,
      },
    };
  }

  async raw<T = unknown>(): Promise<T[][]> {
    const rows = this.db.prepare(this.sql).all(...this.params.map(toSqlValue)) as Record<
      string,
      unknown
    >[];
    return rows.map((row) => Object.values(row)) as T[][];
  }
}

export class SqliteDb implements Db {
  constructor(private readonly db: DatabaseSync) {}

  prepare(sql: string): DbStatement {
    return new SqliteStatement(this.db, sql);
  }

  async batch(statements: DbStatement[]): Promise<{ success: true; meta: DbMeta }[]> {
    if (statements.length === 0) return [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results: { success: true; meta: DbMeta }[] = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Transaction có thể đã bị SQLite tự huỷ; lỗi gốc mới là thứ cần báo.
      }
      throw error;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
}

export interface OpenedDatabase {
  /** Dùng cho app (route/middleware). */
  readonly db: Db;
  /** Dùng cho migration, backup, kiểm tra — không đưa vào route. */
  readonly raw: DatabaseSync;
  readonly path: string;
}

/**
 * Mở DB và bật các PRAGMA cần thiết. `:memory:` dùng cho test.
 * WAL: đọc không chặn ghi, và sống sót qua crash tốt hơn journal mặc định.
 */
export function openSqlite(path: string): OpenedDatabase {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") {
    raw.exec("PRAGMA journal_mode = WAL");
    raw.exec("PRAGMA synchronous = NORMAL");
  }
  return { db: new SqliteDb(raw), raw, path };
}
