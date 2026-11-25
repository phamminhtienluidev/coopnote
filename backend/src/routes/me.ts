import { Hono } from "hono";
import { nowSec, type AppEnv } from "../env";
import { requireAuth } from "../middleware/auth";

const me = new Hono<AppEnv>();

me.use("/me", requireAuth);
me.use("/me/devices", requireAuth);

me.get("/me", async (c) => {
  const user = await c.env.DB.prepare(
    `SELECT id, email, display_name, email_verified_at, created_at
     FROM users WHERE id = ?`,
  )
    .bind(c.get("userId"))
    .first<{
      id: string;
      email: string;
      display_name: string | null;
      email_verified_at: number | null;
      created_at: number;
    }>();

  if (!user) return c.json({ error: "unauthorized" }, 401);

  return c.json({
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    verified: user.email_verified_at !== null,
    createdAt: user.created_at,
  });
});

interface DeviceRow {
  id: string;
  device_name: string | null;
  created_at: number;
  last_used_at: number;
  expires_at: number;
}

me.get("/me/devices", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT id, device_name, created_at, last_used_at, expires_at
     FROM sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
     ORDER BY last_used_at DESC`,
  )
    .bind(c.get("userId"), nowSec())
    .all<DeviceRow>();

  const current = c.get("sessionId");
  return c.json({
    devices: (rows.results ?? []).map((row) => ({
      id: row.id,
      deviceName: row.device_name,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      expiresAt: row.expires_at,
      current: row.id === current,
    })),
  });
});

me.post("/auth/logout", requireAuth, async (c) => {
  await c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(nowSec(), c.get("sessionId"))
    .run();
  return c.json({ ok: true });
});

export default me;
