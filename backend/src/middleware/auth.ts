import { createMiddleware } from "hono/factory";
import { nowSec, type AppEnv } from "../env";
import { verifyAccessToken } from "../lib/jwt";

interface SessionCheck {
  id: string;
  user_id: string;
  revoked_at: number | null;
  expires_at: number;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!token) return c.json({ error: "unauthorized" }, 401);

  const claims = await verifyAccessToken(c.env.AUTH_SECRET, token);
  if (!claims) return c.json({ error: "unauthorized" }, 401);

  const session = await c.env.DB.prepare(
    "SELECT id, user_id, revoked_at, expires_at FROM sessions WHERE id = ?",
  )
    .bind(claims.sid)
    .first<SessionCheck>();

  if (
    !session ||
    session.revoked_at !== null ||
    session.expires_at <= nowSec() ||
    session.user_id !== claims.sub
  ) {
    return c.json({ error: "unauthorized" }, 401);
  }

  c.set("userId", claims.sub);
  c.set("sessionId", claims.sid);
  await next();
});
