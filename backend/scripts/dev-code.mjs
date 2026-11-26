/**
 * Đọc mã xác nhận / mã đặt lại mật khẩu trong bảng `dev_emails`.
 * Chỉ dùng ở môi trường development (ENVIRONMENT != production), khi chưa có
 * webhook email.
 *
 *   npm run dev:code -- me@example.com
 *   npm run dev:code -- me@example.com --all
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!email) {
  console.error("dùng: npm run dev:code -- <email> [--all]");
  process.exit(1);
}
const all = process.argv.includes("--all");

const dbPath = resolve(process.env.COOPNOTE_DB ?? "./data/coopnote.sqlite");
if (!existsSync(dbPath)) {
  console.error(`chưa có DB tại ${dbPath} — chạy backend trước (npm start).`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db
  .prepare(
    `SELECT subject, body, created_at FROM dev_emails
     WHERE lower(to_email) = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT ${all ? 20 : 1}`,
  )
  .all(email);

if (rows.length === 0) {
  console.log(`không có email nào cho ${email}.`);
} else {
  for (const row of rows) {
    const at = new Date(Number(row.created_at) * 1000).toISOString();
    console.log(`--- ${at} · ${row.subject} ---`);
    console.log(row.body);
    console.log("");
  }
}
db.close();
