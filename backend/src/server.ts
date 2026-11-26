import { serve } from "@hono/node-server";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { applyMigrations } from "./db/migrate";
import { openSqlite } from "./db/sqlite";
import type { Env } from "./env";
import { app } from "./app";
import { scheduled } from "./jobs/prune";

/**
 * Entrypoint cho Node — dùng khi chạy backend trên VPS hoặc chính máy dev.
 * Cùng một `app` Hono với bản Workers: route/middleware không biết mình đang
 * chạy ở đâu, chỉ thấy `DB` (adapter SQLite) và các biến môi trường.
 *
 *   npm run build:node && npm start
 *
 * Biến môi trường:
 *   AUTH_SECRET        bắt buộc, ≥ 32 ký tự          (không có default)
 *   COOPNOTE_DB        mặc định ./data/coopnote.sqlite
 *   MIGRATIONS_DIR     mặc định ./migrations
 *   HOST               mặc định 127.0.0.1 (đổi 0.0.0.0 nếu cần máy khác truy cập)
 *   PORT               mặc định 8787
 *   ENVIRONMENT        mặc định development (development → mã xác nhận ghi vào dev_emails)
 *   EMAIL_WEBHOOK_URL  bắt buộc khi ENVIRONMENT=production
 *   ACCESS_TTL_SECONDS / REFRESH_TTL_SECONDS
 *   GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY / GITHUB_APP_SLUG / GITHUB_WEBHOOK_SECRET
 *   APP_DEEP_LINK
 */

const DAY_MS = 24 * 3600 * 1000;

function fail(message: string): never {
  console.error(`[coopnote] ${message}`);
  process.exit(1);
}

function envOr(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value ? value : fallback;
}

const secret = process.env.AUTH_SECRET?.trim() ?? "";
if (secret.length < 32) {
  fail(
    "AUTH_SECRET thiếu hoặc ngắn hơn 32 ký tự. Sinh bằng: " +
      `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"`,
  );
}

const environment = envOr("ENVIRONMENT", "development");
if (environment === "production" && !process.env.EMAIL_WEBHOOK_URL) {
  fail("ENVIRONMENT=production nhưng chưa có EMAIL_WEBHOOK_URL → verify/reset sẽ không gửi được.");
}

const dbPath = resolve(envOr("COOPNOTE_DB", "./data/coopnote.sqlite"));
if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });

const migrationsDir = resolve(envOr("MIGRATIONS_DIR", "./migrations"));
if (!existsSync(migrationsDir)) {
  fail(`không thấy thư mục migration: ${migrationsDir} (chạy lệnh từ thư mục backend/)`);
}

const opened = openSqlite(dbPath);
const migration = applyMigrations(opened.raw, migrationsDir);
if (migration.applied.length > 0) {
  console.log(`[coopnote] migration đã chạy: ${migration.applied.join(", ")}`);
}

const env: Env = {
  DB: opened.db,
  AUTH_SECRET: secret,
  ENVIRONMENT: environment,
  ACCESS_TTL_SECONDS: process.env.ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS: process.env.REFRESH_TTL_SECONDS,
  EMAIL_WEBHOOK_URL: process.env.EMAIL_WEBHOOK_URL,
  EMAIL_WEBHOOK_TOKEN: process.env.EMAIL_WEBHOOK_TOKEN,
  GITHUB_APP_ID: process.env.GITHUB_APP_ID,
  GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
  GITHUB_APP_SLUG: process.env.GITHUB_APP_SLUG,
  GITHUB_WEBHOOK_SECRET: process.env.GITHUB_WEBHOOK_SECRET,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  APP_DEEP_LINK: process.env.APP_DEEP_LINK,
};

const hostname = envOr("HOST", "127.0.0.1");
const port = Number.parseInt(envOr("PORT", "8787"), 10);
if (!Number.isFinite(port) || port <= 0 || port > 65535) fail(`PORT không hợp lệ: ${port}`);

if (hostname === "0.0.0.0" && environment === "production") {
  console.warn(
    "[coopnote] HOST=0.0.0.0 mà không có TLS phía trước → mật khẩu/token đi dạng plain HTTP. " +
      "Đặt Caddy/nginx làm reverse proxy và chỉ mở cổng 443.",
  );
}

const server = serve(
  {
    fetch: (request) => app.fetch(request, env),
    hostname,
    port,
  },
  (info) => {
    console.log(`[coopnote] nghe tại http://${info.address}:${info.port}`);
    console.log(`[coopnote] db: ${dbPath}`);
    console.log(`[coopnote] ENVIRONMENT=${environment}`);
    if (environment !== "production") {
      console.log(
        `[coopnote] mã xác nhận ghi vào bảng dev_emails — đọc bằng: npm run dev:code -- <email>`,
      );
    }
  },
);

/** Dọn dữ liệu hết hạn: chạy 1 lần lúc khởi động rồi mỗi 24h (thay Cron Trigger). */
async function prune(): Promise<void> {
  try {
    await scheduled(env);
    console.log("[coopnote] đã dọn token/rate limit/invite hết hạn");
  } catch (error) {
    // Không được để job dọn dẹp làm sập server.
    console.error("[coopnote] dọn dẹp thất bại:", error instanceof Error ? error.message : error);
  }
}
setTimeout(() => void prune(), 1_000);
const pruneTimer = setInterval(() => void prune(), DAY_MS);

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[coopnote] nhận ${signal}, đóng server…`);
  clearInterval(pruneTimer);
  server.close(() => {
    opened.raw.close();
    console.log("[coopnote] đã đóng DB, thoát.");
    process.exit(0);
  });
  // Có request treo thì vẫn phải thoát.
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
