import type { Db } from "../db/types";
import { nowSec } from "../env";

export interface RateResult {
  allowed: boolean;
  remaining: number;
}

/**
 * Rate limit cửa sổ cố định trong D1 (không dùng KV: KV eventually consistent,
 * đếm sai ở thời điểm cần chặn nhất).
 *
 * `key` nên gồm cả loại hành động + IP/email, ví dụ `login:ip:1.2.3.4`.
 */
export async function checkRateLimit(
  db: Db,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateResult> {
  const now = nowSec();
  const windowStart = now - (now % windowSeconds);

  await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = ? THEN rate_limits.count + 1 ELSE 1 END,
         window_start = ?`,
    )
    .bind(key, windowStart, windowStart, windowStart)
    .run();

  const row = await db
    .prepare("SELECT count FROM rate_limits WHERE key = ?")
    .bind(key)
    .first<{ count: number }>();

  const count = row?.count ?? 1;
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

/** Dọn cửa sổ cũ — gọi định kỳ bằng cron, không cần cho request. */
export async function pruneRateLimits(db: Db, olderThanSeconds: number): Promise<void> {
  await db
    .prepare("DELETE FROM rate_limits WHERE window_start < ?")
    .bind(nowSec() - olderThanSeconds)
    .run();
}
