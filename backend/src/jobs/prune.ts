import type { Db } from "../db/types";
import { nowSec, type Env } from "../env";

/**
 * Dọn dữ liệu hết hạn. Chạy bằng Cron Trigger (xem `wrangler.toml`).
 *
 * Không trả số liệu: D1 batch không đảm bảo trả `changes` giống nhau giữa
 * local và production, nên test kiểm tra trạng thái DB sau khi chạy.
 */
export async function pruneExpired(db: Db, now = nowSec()): Promise<void> {
  const day = 24 * 3600;
  await db.batch([
    // Cửa sổ rate limit cũ hơn 1 ngày: không còn tác dụng chặn.
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now - day),
    // Lời mời hết hạn quá 30 ngày, hoặc đã dùng xong quá 30 ngày.
    db
      .prepare(
        "DELETE FROM invites WHERE expires_at < ? OR (accepted_at IS NOT NULL AND accepted_at < ?)",
      )
      .bind(now - 30 * day, now - 30 * day),
    // Token verify/reset hết hạn hoặc đã dùng quá 30 ngày.
    db
      .prepare(
        "DELETE FROM auth_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)",
      )
      .bind(now - 30 * day, now - 30 * day),
  ]);
}

export async function scheduled(env: Env): Promise<void> {
  await pruneExpired(env.DB);
}
