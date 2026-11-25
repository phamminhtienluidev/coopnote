import { Hono, type Context } from "hono";
import { nowSec, type AppEnv } from "../env";
import { sendInviteMail } from "../lib/email";
import { newId, newSecret, sha256Hex } from "../lib/ids";
import { checkRateLimit } from "../lib/rate-limit";
import { clientIp, parseEmail, parseToken } from "../lib/validate";
import { requireAuth } from "../middleware/auth";

const INVITE_TTL = 7 * 24 * 3600;
const MAX_PENDING_INVITES = 50;
const ROLES = ["owner", "editor", "viewer"] as const;
type Role = (typeof ROLES)[number];

interface MembershipRow {
  team_id: string;
  user_id: string;
  role: Role;
  status: string;
}

interface TeamRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
}

const teams = new Hono<AppEnv>();
// Chỉ áp requireAuth cho route của router này — KHÔNG dùng "*" vì router được
// mount ở "/" và sẽ chặn nhầm /github/webhook, /github/setup của router khác.
teams.use("/teams/*", requireAuth);
teams.use("/invites/*", requireAuth);

function tooMany(c: Context<AppEnv>) {
  c.header("retry-after", "3600");
  return c.json({ error: "rate_limited" }, 429);
}

async function currentUser(env: AppEnv["Bindings"], userId: string) {
  return env.DB.prepare("SELECT id, email, email_verified_at, display_name FROM users WHERE id = ?")
    .bind(userId)
    .first<{
      id: string;
      email: string;
      email_verified_at: number | null;
      display_name: string | null;
    }>();
}

async function membership(
  env: AppEnv["Bindings"],
  teamId: string,
  userId: string,
): Promise<MembershipRow | null> {
  return env.DB.prepare(
    "SELECT team_id, user_id, role, status FROM memberships WHERE team_id = ? AND user_id = ?",
  )
    .bind(teamId, userId)
    .first<MembershipRow>();
}

function parseRole(input: unknown): Role | null {
  return typeof input === "string" && (ROLES as readonly string[]).includes(input)
    ? (input as Role)
    : null;
}

function teamName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name.length === 0 ? null : name.slice(0, 80);
}

/** GET /teams — chỉ team mình còn là thành viên. */
teams.get("/teams", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.owner_id, t.created_at, m.role
     FROM memberships m JOIN teams t ON t.id = m.team_id
     WHERE m.user_id = ? AND m.status = 'active'
     ORDER BY t.created_at DESC`,
  )
    .bind(c.get("userId"))
    .all<TeamRow & { role: Role }>();

  return c.json({
    teams: (rows.results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      ownerId: row.owner_id,
      role: row.role,
      createdAt: row.created_at,
    })),
  });
});

/** POST /teams — bắt buộc email đã xác nhận (B2: verify chặn tạo team/share). */
teams.post("/teams", async (c) => {
  const user = await currentUser(c.env, c.get("userId"));
  if (!user) return c.json({ error: "unauthorized" }, 401);
  if (user.email_verified_at === null) {
    return c.json({ error: "email_not_verified" }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = teamName(body["name"]);
  if (!name) return c.json({ error: "invalid_name" }, 400);

  const teamId = newId();
  const now = nowSec();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(
      teamId,
      name,
      user.id,
      now,
    ),
    c.env.DB.prepare(
      "INSERT INTO memberships (team_id, user_id, role, status, created_at) VALUES (?, ?, 'owner', 'active', ?)",
    ).bind(teamId, user.id, now),
  ]);

  return c.json(
    { id: teamId, name, ownerId: user.id, role: "owner", createdAt: now },
    201,
  );
});

/** GET /teams/:id — không phải thành viên → 404 (không lộ team tồn tại). */
teams.get("/teams/:id", async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

  const team = await c.env.DB.prepare("SELECT id, name, owner_id, created_at FROM teams WHERE id = ?")
    .bind(teamId)
    .first<TeamRow>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const members = await c.env.DB.prepare(
    `SELECT m.user_id, m.role, u.email, u.display_name
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.team_id = ? AND m.status = 'active'
     ORDER BY m.created_at ASC`,
  )
    .bind(teamId)
    .all<{ user_id: string; role: Role; email: string; display_name: string | null }>();

  return c.json({
    id: team.id,
    name: team.name,
    ownerId: team.owner_id,
    role: self.role,
    createdAt: team.created_at,
    members: (members.results ?? []).map((row) => ({
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
    })),
  });
});

/** POST /teams/:id/invites — owner/editor; vai trò mời chỉ editor|viewer. */
teams.post("/teams/:id/invites", async (c) => {
  const teamId = c.req.param("id");
  const userId = c.get("userId");

  const self = await membership(c.env, teamId, userId);
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner" && self.role !== "editor") {
    return c.json({ error: "forbidden" }, 403);
  }

  const user = await currentUser(c.env, userId);
  if (!user || user.email_verified_at === null) {
    return c.json({ error: "email_not_verified" }, 403);
  }

  const limit = await checkRateLimit(
    c.env.DB,
    `invite:ip:${clientIp(c.req.raw.headers)}`,
    30,
    3600,
  );
  if (!limit.allowed) return tooMany(c);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = parseEmail(body["email"]);
  const role = parseRole(body["role"]);
  if (!email || !role || role === "owner") {
    return c.json({ error: "invalid_invite" }, 400);
  }

  const team = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ name: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const token = newSecret(24);
  const now = nowSec();
  const tokenHash = await sha256Hex(token);

  // Mời lại cùng email khi lời mời cũ còn hạn → cập nhật (tránh 2 mã cùng sống).
  const existing = await c.env.DB.prepare(
    `SELECT id FROM invites
     WHERE team_id = ? AND email = ? AND accepted_at IS NULL AND expires_at > ?`,
  )
    .bind(teamId, email, now)
    .first<{ id: string }>();

  if (existing) {
    await c.env.DB.prepare(
      "UPDATE invites SET role = ?, token_hash = ?, invited_by = ?, expires_at = ? WHERE id = ?",
    )
      .bind(role, tokenHash, userId, now + INVITE_TTL, existing.id)
      .run();
  } else {
    const pending = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM invites
       WHERE team_id = ? AND accepted_at IS NULL AND expires_at > ?`,
    )
      .bind(teamId, now)
      .first<{ n: number }>();

    if ((pending?.n ?? 0) >= MAX_PENDING_INVITES) {
      return c.json({ error: "too_many_pending_invites" }, 400);
    }

    await c.env.DB.prepare(
      `INSERT INTO invites (id, team_id, email, role, token_hash, invited_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(newId(), teamId, email, role, tokenHash, userId, now + INVITE_TTL, now)
      .run();
  }

  await sendInviteMail(c.env, email, token, team.name, role);
  return c.json({ status: "invited" }, 202);
});

/** GET /teams/:id/invites — danh sách lời mời còn chờ (owner/editor). */
teams.get("/teams/:id/invites", async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner" && self.role !== "editor") {
    return c.json({ error: "forbidden" }, 403);
  }

  const rows = await c.env.DB.prepare(
    `SELECT id, email, role, expires_at, created_at FROM invites
     WHERE team_id = ? AND accepted_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC`,
  )
    .bind(teamId, nowSec())
    .all<{ id: string; email: string; role: Role; expires_at: number; created_at: number }>();

  return c.json({
    invites: (rows.results ?? []).map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    })),
  });
});

/** DELETE /teams/:id/invites/:inviteId — huỷ lời mời (owner/editor). */
teams.delete("/teams/:id/invites/:inviteId", async (c) => {
  const teamId = c.req.param("id");
  const inviteId = c.req.param("inviteId");

  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner" && self.role !== "editor") {
    return c.json({ error: "forbidden" }, 403);
  }

  await c.env.DB.prepare("DELETE FROM invites WHERE id = ? AND team_id = ?")
    .bind(inviteId, teamId)
    .run();

  return c.json({ ok: true });
});

/** GET /invites/:token — xem trước; chỉ trả email đã che để tránh lộ. */
teams.get("/invites/:token", async (c) => {
  const token = parseToken(c.req.param("token"));
  if (!token) return c.json({ error: "invalid_invite" }, 400);

  const invite = await c.env.DB.prepare(
    `SELECT i.email, i.role, i.expires_at, i.accepted_at, t.name AS team_name
     FROM invites i JOIN teams t ON t.id = i.team_id
     WHERE i.token_hash = ?`,
  )
    .bind(await sha256Hex(token))
    .first<{
      email: string;
      role: Role;
      expires_at: number;
      accepted_at: number | null;
      team_name: string;
    }>();

  if (!invite || invite.accepted_at !== null || invite.expires_at <= nowSec()) {
    return c.json({ error: "invalid_invite" }, 400);
  }

  const me = await currentUser(c.env, c.get("userId"));
  return c.json({
    teamName: invite.team_name,
    role: invite.role,
    email: invite.email,
    matches: me?.email === invite.email,
  });
});

/** POST /invites/:token/accept — B3: phải đúng email được mời. */
teams.post("/invites/:token/accept", async (c) => {
  const token = parseToken(c.req.param("token"));
  if (!token) return c.json({ error: "invalid_invite" }, 400);

  const user = await currentUser(c.env, c.get("userId"));
  if (!user) return c.json({ error: "unauthorized" }, 401);
  if (user.email_verified_at === null) {
    return c.json({ error: "email_not_verified" }, 403);
  }

  const invite = await c.env.DB.prepare(
    "SELECT id, team_id, email, role, expires_at, accepted_at FROM invites WHERE token_hash = ?",
  )
    .bind(await sha256Hex(token))
    .first<{
      id: string;
      team_id: string;
      email: string;
      role: Role;
      expires_at: number;
      accepted_at: number | null;
    }>();

  if (!invite || invite.accepted_at !== null || invite.expires_at <= nowSec()) {
    return c.json({ error: "invalid_invite" }, 400);
  }
  if (invite.email !== user.email) {
    return c.json({ error: "invite_email_mismatch" }, 403);
  }

  const now = nowSec();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO memberships (team_id, user_id, role, status, created_at)
       VALUES (?, ?, ?, 'active', ?)
       ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role, status = 'active'`,
    ).bind(invite.team_id, user.id, invite.role, now),
    c.env.DB.prepare("UPDATE invites SET accepted_at = ? WHERE id = ?").bind(now, invite.id),
  ]);

  return c.json({ teamId: invite.team_id, role: invite.role });
});

/** DELETE /teams/:id/members/:uid — owner xoá người khác; tự rời nếu không phải owner. */
teams.delete("/teams/:id/members/:uid", async (c) => {
  const teamId = c.req.param("id");
  const targetId = c.req.param("uid");
  const selfId = c.get("userId");

  const self = await membership(c.env, teamId, selfId);
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

  const target = await membership(c.env, teamId, targetId);
  if (!target || target.status !== "active") return c.json({ error: "not_found" }, 404);
  if (target.role === "owner") {
    // Owner phải chuyển quyền trước khi rời/xoá.
    return c.json({ error: "transfer_owner_first" }, 400);
  }
  if (self.role !== "owner" && selfId !== targetId) {
    return c.json({ error: "forbidden" }, 403);
  }

  await c.env.DB.prepare(
    "UPDATE memberships SET status = 'removed' WHERE team_id = ? AND user_id = ?",
  )
    .bind(teamId, targetId)
    .run();

  return c.json({ ok: true });
});

/** PATCH /teams/:id/members/:uid — owner đổi vai trò (không đụng owner). */
teams.patch("/teams/:id/members/:uid", async (c) => {
  const teamId = c.req.param("id");
  const targetId = c.req.param("uid");

  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner") return c.json({ error: "forbidden" }, 403);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const role = parseRole(body["role"]);
  if (!role || role === "owner") return c.json({ error: "invalid_role" }, 400);

  const target = await membership(c.env, teamId, targetId);
  if (!target || target.status !== "active") return c.json({ error: "not_found" }, 404);
  if (target.role === "owner") return c.json({ error: "cannot_change_owner" }, 400);

  await c.env.DB.prepare(
    "UPDATE memberships SET role = ? WHERE team_id = ? AND user_id = ?",
  )
    .bind(role, teamId, targetId)
    .run();

  return c.json({ ok: true, role });
});

/** POST /teams/:id/owner — chuyển owner cho một thành viên (owner hiện tại → editor). */
teams.post("/teams/:id/owner", async (c) => {
  const teamId = c.req.param("id");

  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active" || self.role !== "owner") {
    return c.json({ error: "forbidden" }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const targetId = body["userId"];
  if (typeof targetId !== "string" || targetId === self.user_id) {
    return c.json({ error: "invalid_target" }, 400);
  }

  const target = await membership(c.env, teamId, targetId);
  if (!target || target.status !== "active") return c.json({ error: "not_found" }, 404);

  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE teams SET owner_id = ? WHERE id = ?").bind(targetId, teamId),
    c.env.DB.prepare(
      "UPDATE memberships SET role = 'owner' WHERE team_id = ? AND user_id = ?",
    ).bind(teamId, targetId),
    c.env.DB.prepare(
      "UPDATE memberships SET role = 'editor' WHERE team_id = ? AND user_id = ?",
    ).bind(teamId, self.user_id),
  ]);

  return c.json({ ok: true, ownerId: targetId });
});

export default teams;
