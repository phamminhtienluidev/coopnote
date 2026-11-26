/**
 * Phần API database tối thiểu mà route/middleware dùng.
 *
 * Trước đây đây là type `D1Database` của Cloudflare. Sau khi bỏ đường Workers,
 * interface được khai báo ngay trong repo để code không phụ thuộc
 * `@cloudflare/workers-types` nữa — adapter SQLite (`./sqlite.ts`) là bản duy nhất
 * triển khai nó.
 */

export interface DbMeta {
  changes: number;
  last_row_id: number;
  duration: number;
}

export interface DbStatement {
  bind(...values: unknown[]): DbStatement;
  /** `colName` để lấy đúng một cột của dòng đầu tiên (giống API cũ). */
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: true; meta: DbMeta }>;
  run(): Promise<{ success: true; meta: DbMeta }>;
  raw<T = unknown>(): Promise<T[][]>;
}

export interface Db {
  prepare(sql: string): DbStatement;
  /** Transaction: sai một câu là huỷ tất cả. */
  batch(statements: DbStatement[]): Promise<{ success: true; meta: DbMeta }[]>;
  exec(sql: string): Promise<{ count: number; duration: number }>;
}
