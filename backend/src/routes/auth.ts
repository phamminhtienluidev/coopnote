import { Hono, type Context } from "hono";
import {
  intVar,
  nowSec,
  type AppEnv,
  type Env,
} from "../env";
import { sendAuthMail, type AuthMailKind } from "../lib/email";
import { exchangeGoogleCode, type GoogleIdentity } from "../lib/google-auth";
import { newId, newPublicId, newSecret, sha256Hex, timingSafeEqual } from "../lib/ids";
import { signAccessToken } from "../lib/jwt";
import {
  burnPasswordTime,
  hasPassword,
  hashPassword,
  NO_PASSWORD_HASH,
  verifyPassword,
} from "../lib/password";
import { checkRateLimit } from "../lib/rate-limit";
import {
  clientIp,
  parseDisplayName,
  parseEmail,
  parsePassword,
  parseToken,
} from "../lib/validate";

const VERIFY_TTL = 24 * 3600;
const RESET_TTL = 60 * 60;

const auth = new Hono<AppEnv>();

interface UserRow {
  id: string;
  email: string;
  email_verified_at: number | null;
  password_hash: string;
  display_name: string | null;
  created_at: number;
  /** ID công khai để mời vào team (migration 0006). */
  public_id?: string | null;
  /** Chỉ có ở tài khoản đăng nhập Google (migration 0005). */
  google_sub?: string | null;
}

interface SessionRow {
  id: string;
  user_id: string;
  family_id: string;
  refresh_hash: string;
  expires_at: number;
  revoked_at: number | null;
}

function userDto(row: UserRow) {
  return {
    id: row.id,
    publicId: row.public_id ?? null,
    email: row.email,
    displayName: row.display_name,
    verified: row.email_verified_at !== null,
    createdAt: row.created_at,
  };
}

function tooMany(c: Context<AppEnv>, remaining: number) {
  c.header("retry-after", "900");
  return c.json({ error: "rate_limited", remaining }, 429);
}

async function issueToken(
  env: Env,
  userId: string,
  kind: AuthMailKind,
  ttlSeconds: number,
  email: string,
): Promise<void> {
  const secret = newSecret(24);
  await env.DB.prepare(
    `INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(newId(), userId, kind, await sha256Hex(secret), nowSec() + ttlSeconds, nowSec())
    .run();
  await sendAuthMail(env, kind, email, secret);
}

/** Tạo session mới: refresh token dạng `<sessionId>.<secret>`, DB chỉ giữ hash của secret. */
async function createSession(
  env: Env,
  userId: string,
  deviceName: string | null,
  familyId?: string,
): Promise<{ sessionId: string; refreshToken: string }> {
  const sessionId = newId();
  const secret = newSecret(32);
  const now = nowSec();
  const ttl = intVar(env.REFRESH_TTL_SECONDS, 30 * 24 * 3600);

  await env.DB.prepare(
    `INSERT INTO sessions
       (id, user_id, family_id, refresh_hash, device_name, created_at, last_used_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      sessionId,
      userId,
      familyId ?? sessionId,
      await sha256Hex(secret),
      deviceName,
      now,
      now,
      now + ttl,
    )
    .run();

  return { sessionId, refreshToken: `${sessionId}.${secret}` };
}

/** POST /auth/register — luôn trả 202 để không tiết lộ email đã tồn tại. */
auth.post("/register", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const ipLimit = await checkRateLimit(c.env.DB, `register:ip:${ip}`, 20, 3600);
  if (!ipLimit.allowed) return tooMany(c, ipLimit.remaining);

  const body = await c.req.json().catch(() => ({}));
  const email = parseEmail((body as Record<string, unknown>)["email"]);
  const password = parsePassword((body as Record<string, unknown>)["password"]);
  if (!email || !password) {
    return c.json({ error: "invalid_email_or_password" }, 400);
  }

  const emailLimit = await checkRateLimit(c.env.DB, `register:email:${email}`, 5, 3600);
  if (!emailLimit.allowed) return tooMany(c, emailLimit.remaining);

  const displayName = parseDisplayName((body as Record<string, unknown>)["displayName"]);
  const existing = await c.env.DB.prepare(
    "SELECT id, email, email_verified_at FROM users WHERE email = ?",
  )
    .bind(email)
    .first<Pick<UserRow, "id" | "email" | "email_verified_at">>();

  if (existing) {
    // Chưa verify → gửi lại mã; đã verify → im lặng (tránh enumeration).
    if (existing.email_verified_at === null) {
      await issueToken(c.env, existing.id, "verify", VERIFY_TTL, existing.email);
    }
    return c.json({ status: "pending_verification" }, 202);
  }

  const userId = newId();
  await c.env.DB.prepare(
    `INSERT INTO users
       (id, public_id, email, email_verified_at, password_hash, display_name, created_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?)`,
  )
    .bind(userId, newPublicId(), email, await hashPassword(password), displayName, nowSec())
    .run();

  await issueToken(c.env, userId, "verify", VERIFY_TTL, email);
  return c.json({ status: "pending_verification" }, 202);
});

/** POST /auth/verify — token dùng 1 lần, 24h. */
auth.post("/verify", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const limited = await checkRateLimit(c.env.DB, `verify:ip:${ip}`, 30, 900);
  if (!limited.allowed) return tooMany(c, limited.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const token = parseToken(body["token"]);
  if (!token) return c.json({ error: "invalid_token" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, user_id, expires_at, used_at FROM auth_tokens
     WHERE token_hash = ? AND kind = 'verify'`,
  )
    .bind(await sha256Hex(token))
    .first<{ id: string; user_id: string; expires_at: number; used_at: number | null }>();

  if (!row || row.used_at !== null || row.expires_at <= nowSec()) {
    return c.json({ error: "invalid_token" }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE auth_tokens SET used_at = ? WHERE id = ?").bind(nowSec(), row.id),
    c.env.DB.prepare("UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL").bind(
      nowSec(),
      row.user_id,
    ),
  ]);

  return c.json({ verified: true });
});

/** POST /auth/login — lỗi luôn giống nhau cho email sai và mật khẩu sai. */
auth.post("/login", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const ipLimit = await checkRateLimit(c.env.DB, `login:ip:${ip}`, 60, 900);
  if (!ipLimit.allowed) return tooMany(c, ipLimit.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = parseEmail(body["email"]);
  const password = parsePassword(body["password"]);
  if (!email || !password) return c.json({ error: "invalid_credentials" }, 401);

  const attemptLimit = await checkRateLimit(c.env.DB, `login:attempt:${email}`, 10, 900);
  if (!attemptLimit.allowed) return tooMany(c, attemptLimit.remaining);

  const user = await c.env.DB.prepare(
    "SELECT id, email, email_verified_at, password_hash, display_name, created_at, public_id FROM users WHERE email = ?",
  )
    .bind(email)
    .first<UserRow>();

  if (!user) {
    // Vẫn tiêu tốn thời gian như một lần verify thật.
    await burnPasswordTime(password);
    return c.json({ error: "invalid_credentials" }, 401);
  }

  if (!hasPassword(user.password_hash)) {
    // Tài khoản chỉ đăng nhập Google: vẫn tốn thời gian như một lần verify thật
    // để không tiết lộ loại tài khoản qua thời gian phản hồi.
    await burnPasswordTime(password);
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) return c.json({ error: "invalid_credentials" }, 401);

  const deviceName = parseDisplayName(body["deviceName"]);
  const { sessionId, refreshToken } = await createSession(c.env, user.id, deviceName);
  const accessToken = await signAccessToken(
    c.env.AUTH_SECRET,
    { sub: user.id, sid: sessionId },
    intVar(c.env.ACCESS_TTL_SECONDS, 900),
  );

  return c.json({ accessToken, refreshToken, user: userDto(user) });
});

/**
 * POST /auth/google — đổi authorization code (PKCE) thành phiên của coopnote.
 *
 * Google chỉ chứng minh danh tính; access/refresh token vẫn do server này cấp nên
 * team/invite/GitHub không phải đổi gì.
 */
auth.post("/google", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const limited = await checkRateLimit(c.env.DB, `google:ip:${ip}`, 60, 900);
  if (!limited.allowed) return tooMany(c, limited.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const readText = (key: string, max: number): string | null => {
    const value = body[key];
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length === 0 || trimmed.length > max ? null : trimmed;
  };

  const code = readText("code", 2048);
  const codeVerifier = readText("codeVerifier", 128);
  const redirectUri = readText("redirectUri", 300);
  const nonce = readText("nonce", 128);
  if (!code || !codeVerifier || !redirectUri || !nonce) {
    return c.json({ error: "invalid_google_request" }, 400);
  }
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return c.json({ error: "google_not_configured" }, 400);
  }

  let identity: GoogleIdentity;
  try {
    identity = await exchangeGoogleCode(c.env, { code, codeVerifier, redirectUri, nonce });
  } catch {
    // Không trả chi tiết (cấu hình? Google lỗi? token sai?) — tránh dò thông tin.
    return c.json({ error: "google_auth_failed" }, 401);
  }
  if (!identity.emailVerified) {
    return c.json({ error: "google_email_unverified" }, 403);
  }

  const now = nowSec();
  const columns =
    "id, email, email_verified_at, password_hash, display_name, created_at, google_sub";

  let user = await c.env.DB.prepare(`SELECT ${columns} FROM users WHERE google_sub = ?`)
    .bind(identity.sub)
    .first<UserRow>();

  if (!user) {
    const byEmail = await c.env.DB.prepare(`SELECT ${columns} FROM users WHERE email = ?`)
      .bind(identity.email)
      .first<UserRow>();

    if (byEmail) {
      // Google đã chứng minh quyền sở hữu email này.
      // Nếu tài khoản cũ CHƯA xác nhận → xoá mật khẩu của người đăng ký trước,
      // tránh kịch bản đăng ký trước email người khác rồi chiếm tài khoản.
      const nextHash =
        byEmail.email_verified_at === null ? NO_PASSWORD_HASH : byEmail.password_hash;
      await c.env.DB.prepare(
        `UPDATE users
            SET google_sub = ?,
                email_verified_at = COALESCE(email_verified_at, ?),
                password_hash = ?
          WHERE id = ?`,
      )
        .bind(identity.sub, now, nextHash, byEmail.id)
        .run();
      user = {
        ...byEmail,
        google_sub: identity.sub,
        email_verified_at: byEmail.email_verified_at ?? now,
        password_hash: nextHash,
      };
    } else {
      const userId = newId();
      await c.env.DB.prepare(
        `INSERT INTO users
           (id, public_id, email, email_verified_at, password_hash, display_name, created_at, google_sub)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          userId,
          newPublicId(),
          identity.email,
          now,
          NO_PASSWORD_HASH,
          identity.displayName,
          now,
          identity.sub,
        )
        .run();
      user = {
        id: userId,
        email: identity.email,
        email_verified_at: now,
        password_hash: NO_PASSWORD_HASH,
        display_name: identity.displayName,
        created_at: now,
        google_sub: identity.sub,
      };
    }
  }

  const deviceName = parseDisplayName(body["deviceName"]);
  const { sessionId, refreshToken } = await createSession(c.env, user.id, deviceName);
  const accessToken = await signAccessToken(
    c.env.AUTH_SECRET,
    { sub: user.id, sid: sessionId },
    intVar(c.env.ACCESS_TTL_SECONDS, 900),
  );

  return c.json({ accessToken, refreshToken, user: userDto(user) });
});

/** POST /auth/refresh — rotate; dùng lại token cũ → thu hồi cả họ. */
auth.post("/refresh", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const limited = await checkRateLimit(c.env.DB, `refresh:ip:${ip}`, 120, 900);
  if (!limited.allowed) return tooMany(c, limited.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const raw = body["refreshToken"];
  if (typeof raw !== "string") return c.json({ error: "invalid_token" }, 401);

  const dot = raw.indexOf(".");
  if (dot <= 0) return c.json({ error: "invalid_token" }, 401);
  const sessionId = raw.slice(0, dot);
  const secret = raw.slice(dot + 1);

  const session = await c.env.DB.prepare(
    "SELECT id, user_id, family_id, refresh_hash, expires_at, revoked_at FROM sessions WHERE id = ?",
  )
    .bind(sessionId)
    .first<SessionRow>();

  const now = nowSec();
  if (!session || session.revoked_at !== null || session.expires_at <= now) {
    return c.json({ error: "invalid_token" }, 401);
  }

  const presented = await sha256Hex(secret);
  if (!timingSafeEqual(presented, session.refresh_hash)) {
    // Token của phiên này đã được rotate (hoặc bị đánh cắp) → thu hồi toàn bộ họ.
    await c.env.DB.prepare(
      "UPDATE sessions SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL",
    )
      .bind(now, session.family_id)
      .run();
    return c.json({ error: "token_reuse" }, 401);
  }

  const nextSecret = newSecret(32);
  await c.env.DB.prepare(
    "UPDATE sessions SET refresh_hash = ?, last_used_at = ? WHERE id = ?",
  )
    .bind(await sha256Hex(nextSecret), now, session.id)
    .run();

  const accessToken = await signAccessToken(
    c.env.AUTH_SECRET,
    { sub: session.user_id, sid: session.id },
    intVar(c.env.ACCESS_TTL_SECONDS, 900),
  );

  return c.json({ accessToken, refreshToken: `${session.id}.${nextSecret}` });
});

/** POST /auth/password/forgot — luôn 202. */
auth.post("/password/forgot", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const ipLimit = await checkRateLimit(c.env.DB, `forgot:ip:${ip}`, 10, 3600);
  if (!ipLimit.allowed) return tooMany(c, ipLimit.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = parseEmail(body["email"]);
  if (!email) return c.json({ status: "sent" }, 202);

  const emailLimit = await checkRateLimit(c.env.DB, `forgot:email:${email}`, 3, 3600);
  if (!emailLimit.allowed) return tooMany(c, emailLimit.remaining);

  const user = await c.env.DB.prepare("SELECT id, email FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string; email: string }>();

  if (user) {
    await issueToken(c.env, user.id, "reset", RESET_TTL, user.email);
  }
  return c.json({ status: "sent" }, 202);
});

/** POST /auth/password/reset — đổi mật khẩu + thu hồi mọi session. */
auth.post("/password/reset", async (c) => {
  const ip = clientIp(c.req.raw.headers);
  const limited = await checkRateLimit(c.env.DB, `reset:ip:${ip}`, 20, 900);
  if (!limited.allowed) return tooMany(c, limited.remaining);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const token = parseToken(body["token"]);
  const password = parsePassword(body["password"]);
  if (!token || !password) return c.json({ error: "invalid_token" }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, user_id, expires_at, used_at FROM auth_tokens
     WHERE token_hash = ? AND kind = 'reset'`,
  )
    .bind(await sha256Hex(token))
    .first<{ id: string; user_id: string; expires_at: number; used_at: number | null }>();

  const now = nowSec();
  if (!row || row.used_at !== null || row.expires_at <= now) {
    return c.json({ error: "invalid_token" }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(
      await hashPassword(password),
      row.user_id,
    ),
    c.env.DB.prepare("UPDATE auth_tokens SET used_at = ? WHERE id = ?").bind(now, row.id),
    c.env.DB.prepare(
      "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
    ).bind(now, row.user_id),
  ]);

  return c.json({ ok: true });
});

export default auth;
