import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppEnv } from "../env";
import { subscribe } from "../lib/events";
import { requireAuth } from "../middleware/auth";

const events = new Hono<AppEnv>();

/**
 * GET /events — SSE: server đẩy sự kiện khi đồng đội push.
 *
 * Không có polling: client giữ một kết nối, server chỉ ghi khi có việc.
 * Heartbeat 20 giây để proxy không cắt kết nối im lặng (và để vòng đọc phía
 * client có điểm kiểm tra cờ dừng).
 */
events.get("/events", requireAuth, async (c) => {
  const userId = c.get("userId");

  const rows = await c.env.DB.prepare(
    `SELECT r.full_name AS full_name
       FROM repos r
       JOIN memberships m
         ON m.team_id = r.team_id AND m.user_id = ? AND m.status = 'active'
      WHERE r.disconnected_at IS NULL AND r.team_id IS NOT NULL
     UNION
     SELECT r.full_name AS full_name
       FROM repos r
      WHERE r.user_id = ? AND r.disconnected_at IS NULL`,
  )
    .bind(userId, userId)
    .all<{ full_name: string }>();

  const repos = new Set((rows.results ?? []).map((row) => row.full_name.toLowerCase()));

  return streamSSE(c, async (stream) => {
    let closed = false;
    const unsubscribe = subscribe({
      userId,
      repos,
      send: (event) => {
        void stream.writeSSE({ event: "push", data: JSON.stringify(event) });
      },
    });

    stream.onAbort(() => {
      closed = true;
      unsubscribe();
    });

    try {
      while (!closed) {
        await stream.sleep(20_000);
        if (closed) break;
        await stream.writeSSE({ event: "ping", data: "1" });
      }
    } finally {
      unsubscribe();
    }
  });
});

export default events;
