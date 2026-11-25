import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { app } from "../src/index";
import type { Env } from "../src/env";

/**
 * D1 giả lập chạy trên SQLite thật của Node (`node:sqlite`) — không cần workerd,
 * không cần native build. Chỉ implement phần API mà server dùng
 * (prepare/bind/first/all/run/batch) để test chạy nhanh và ổn định.
 */

type SqlValue = string | number | null | Uint8Array;

function toSql(values: unknown[]): SqlValue[] {
  return values.map((value) => {
    if (value === undefined) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    return value as SqlValue;
  });
}

class FakeStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): FakeStatement {
    return new FakeStatement(this.db, this.sql, values);
  }

  async first<T>(colName?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...toSql(this.params)) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    if (colName) return (row[colName] as T | undefined) ?? null;
    return row as T;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const rows = this.db.prepare(this.sql).all(...toSql(this.params)) as T[];
    return { results: rows };
  }

  async run(): Promise<{ success: true }> {
    this.db.prepare(this.sql).run(...toSql(this.params));
    return { success: true };
  }
}

class FakeD1 {
  constructor(private readonly db: DatabaseSync) {}

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this.db, sql);
  }

  async batch(statements: FakeStatement[]): Promise<{ success: true }[]> {
    const out: { success: true }[] = [];
    for (const statement of statements) {
      out.push(await statement.run());
    }
    return out;
  }

  async exec(sql: string): Promise<{ count: number }> {
    this.db.exec(sql);
    return { count: 0 };
  }
}

function applyMigrations(db: DatabaseSync): void {
  const dir = join(process.cwd(), "migrations");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    db.exec(readFileSync(join(dir, file), "utf8"));
  }
}

const { privateKey: TEST_APP_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

export function createEnv(): Env {
  const db = new DatabaseSync(":memory:");
  applyMigrations(db);
  return {
    DB: new FakeD1(db) as unknown as D1Database,
    AUTH_SECRET: "test-secret-not-for-production",
    ENVIRONMENT: "test",
    ACCESS_TTL_SECONDS: "900",
    REFRESH_TTL_SECONDS: "2592000",
    GITHUB_APP_ID: "5920848",
    GITHUB_APP_PRIVATE_KEY: TEST_APP_KEY,
    GITHUB_APP_SLUG: "coopnote-app",
    GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
    APP_DEEP_LINK: "coopnote://github/ok",
  };
}

export const env = createEnv();

export async function resetDb(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dev_emails"),
    env.DB.prepare("DELETE FROM repos"),
    env.DB.prepare("DELETE FROM github_installations"),
    env.DB.prepare("DELETE FROM invites"),
    env.DB.prepare("DELETE FROM memberships"),
    env.DB.prepare("DELETE FROM teams"),
    env.DB.prepare("DELETE FROM auth_tokens"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare("DELETE FROM rate_limits"),
  ] as never);
}

/** Gọi API đúng đường đi thật: Request → Hono → Response. */
export async function call(path: string, init?: RequestInit): Promise<Response> {
  return app.fetch(new Request(`https://api.test${path}`, init), env);
}
