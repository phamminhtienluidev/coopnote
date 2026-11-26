/**
 * Backup DB an toàn khi server đang chạy.
 *
 * Dùng `VACUUM INTO` của SQLite: tạo file mới đã nhất quán, không cần dừng
 * server, không copy sai giữa lúc WAL đang ghi (copy file .sqlite trần có thể
 * ra bản thiếu dữ liệu).
 *
 *   npm run backup                 → ./backups/coopnote-<thời gian>.sqlite
 *   npm run backup -- D:\backup    → thư mục tuỳ chọn
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const source = resolve(process.env.COOPNOTE_DB ?? "./data/coopnote.sqlite");
const targetDir = resolve(process.argv[2] ?? "./backups");
mkdirSync(targetDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const target = join(targetDir, `coopnote-${stamp}.sqlite`);

const db = new DatabaseSync(source, { readOnly: true });
try {
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

console.log(`đã backup ${source}`);
console.log(`         → ${target}`);
