import { DatabaseSync } from "node:sqlite";

/**
 * Adapter D1 → SQLite thật của Node (`node:sqlite`).
 *
 * Vì sao cần: backend viết cho Cloudflare D1 (`prepare/bind/first/all/run/batch/exec`).
 * Để chạy được trên VPS/máy dev mà **không sửa một dòng route nào**, lớp này giả
 * lập đúng phần API mà app dùng.
 *
 * Khác biệt có chủ ý so với bản test cũ:
 * - `batch()` chạy trong **một transaction thật** (D1 cũng vậy). Bản cũ chạy
 *   từng câu rời nhau → statement thứ 2 lỗi thì statement 1 đã ghi.
 * - Bật `PRAGMA foreign_keys = ON` (D1 bật sẵn; SQLite mặc định TẮT) để test
 *   phát hiện được lỗi khoá ngoại thay vì che mất.
 * - `undefined` khi bind → NULL (giống D1), boolean → 0/1.
 */

type SqlValue = string | number | bigint | null | Uint8Array;

export interface D1Meta {
  changes: number;
  last_row_id: number;
  duration: number;
}

function toSqlValue(value: unknown): SqlValue {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value as SqlValue;
}

class SqliteStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): SqliteStatement {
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
    meta: D1Meta;
  }> {
    const started = performance.now();
    const results = this.db.prepare(this.sql).all(...this.params.map(toSqlValue)) as T[];
    return {
      results,
      success: true,
      meta: { changes: 0, last_row_id: 0, duration: performance.now() - started },
    };
  }

  async run(): Promise<{ success: true; meta: D1Meta }> {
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

  /** D1 trả mảng các mảng giá trị; chỉ implement vì đủ dùng, không route nào cần. */
  async raw<T = unknown>(): Promise<T[][]> {
    const rows = this.db.prepare(this.sql).all(...this.params.map(toSqlValue)) as Record<
      string,
      unknown
    >[];
    return rows.map((row) => Object.values(row)) as T[][];
  }
}

export class SqliteD1 {
  constructor(private readonly db: DatabaseSync) {}

  prepare(sql: string): SqliteStatement {
    return new SqliteStatement(this.db, sql);
  }

  /**
   * D1: tất cả statement trong một transaction, sai một câu là huỷ hết.
   * Route dựa vào đây: chuyển owner team, thu hồi họ refresh token, webhook.
   */
  async batch(statements: SqliteStatement[]): Promise<{ success: true; meta: D1Meta }[]> {
    if (statements.length === 0) return [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results: { success: true; meta: D1Meta }[] = [];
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
  readonly db: D1Database;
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
  return { db: new SqliteD1(raw) as unknown as D1Database, raw, path };
}
