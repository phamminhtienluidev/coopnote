import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { applyMigrations } from "../src/db/migrate";
import { openSqlite } from "../src/db/sqlite";
import type { Env } from "../src/env";
import { app } from "../src/app";

/**
 * Test chạy trên **adapter SQLite production** (`src/db/sqlite.ts`), không còn
 * shim riêng: 57 ca hiện có vì thế kiểm tra đúng lớp DB sẽ dùng trên VPS —
 * gồm `batch()` transaction thật và `PRAGMA foreign_keys = ON`.
 *
 * DB trong RAM: nhanh, không để lại file, mỗi lần chạy sạch.
 */

const opened = openSqlite(":memory:");
applyMigrations(opened.raw, join(process.cwd(), "migrations"));

const { privateKey: TEST_APP_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

export function createEnv(): Env {
  return {
    DB: opened.db,
    AUTH_SECRET: "test-secret-not-for-production",
    ENVIRONMENT: "test",
    ACCESS_TTL_SECONDS: "900",
    REFRESH_TTL_SECONDS: "2592000",
    GITHUB_APP_ID: "5920848",
    GITHUB_APP_PRIVATE_KEY: TEST_APP_KEY,
    GITHUB_APP_SLUG: "coopnote-app",
    GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
    GOOGLE_CLIENT_ID: "test-google-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    APP_DEEP_LINK: "coopnote://github/ok",
  };
}

export const env = createEnv();

/** Truy cập SQLite thô cho test cần kiểm tra schema/transaction. */
export const rawDb = opened.raw;

export async function resetDb(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dev_emails"),
    env.DB.prepare("DELETE FROM installation_links"),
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
