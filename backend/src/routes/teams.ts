import { Hono, type Context } from "hono";
import { nowSec, type AppEnv } from "../env";
import { isPublicId, newId } from "../lib/ids";
import { checkRateLimit } from "../lib/rate-limit";
import { clientIp } from "../lib/validate";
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
teams.use("/me/invites", requireAuth);
teams.use("/me/invites/*", requireAuth);

function tooMany(c: Context<AppEnv>) {
  c.header("retry-after", "3600");
  return c.json({ error: "rate_limited" }, 429);
}

async function currentUser(env: AppEnv["Bindings"], userId: string) {
  return env.DB.prepare(
    "SELECT id, email, email_verified_at, display_name, public_id FROM users WHERE id = ?",
  )
    .bind(userId)
    .first<{
      id: string;
      email: string;
      email_verified_at: number | null;
      display_name: string | null;
      public_id: string | null;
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
    `SELECT m.user_id, m.role, u.email, u.display_name, u.public_id
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.team_id = ? AND m.status = 'active'
     ORDER BY m.created_at ASC`,
  )
    .bind(teamId)
    .all<{
      user_id: string;
      role: Role;
      email: string;
      display_name: string | null;
      public_id: string | null;
    }>();

  return c.json({
    id: team.id,
    name: team.name,
    ownerId: team.owner_id,
    role: self.role,
    createdAt: team.created_at,
    members: (members.results ?? []).map((row) => ({
      userId: row.user_id,
      publicId: row.public_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
    })),
  });
});

/** POST /teams/:id/invites — mời bằng ID tài khoản (không gửi email). */
teams.post("/teams/:id/invites", async (c) => {
  const teamId = c.req.param("id");
  const userId = c.get("userId");

  const self = await membership(c.env, teamId, userId);
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner" && self.role !== "editor") {
    return c.json({ error: "forbidden" }, 403);
  }

  const limit = await checkRateLimit(
    c.env.DB,
    `invite:ip:${clientIp(c.req.raw.headers)}`,
    30,
    3600,
  );
  if (!limit.allowed) return tooMany(c);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const publicId = typeof body["publicId"] === "string" ? body["publicId"].trim().toLowerCase() : "";
  const role = parseRole(body["role"]);
  if (!isPublicId(publicId) || !role || role === "owner") {
    return c.json({ error: "invalid_invite" }, 400);
  }

  const target = await c.env.DB.prepare("SELECT id FROM users WHERE public_id = ?")
    .bind(publicId)
    .first<{ id: string }>();
  if (!target) return c.json({ error: "user_not_found" }, 404);
  if (target.id === userId) return c.json({ error: "cannot_invite_self" }, 400);

  const already = await membership(c.env, teamId, target.id);
  if (already && already.status === "active") return c.json({ error: "already_member" }, 409);

  const now = nowSec();
  // Mời lại cùng người khi lời mời cũ còn hạn → cập nhật, tránh 2 lời mời cùng sống.
  const existing = await c.env.DB.prepare(
    `SELECT id FROM invites
     WHERE team_id = ? AND invitee_id = ? AND accepted_at IS NULL AND declined_at IS NULL
       AND expires_at > ?`,
  )
    .bind(teamId, target.id, now)
    .first<{ id: string }>();

  if (existing) {
    await c.env.DB.prepare(
      "UPDATE invites SET role = ?, invited_by = ?, expires_at = ? WHERE id = ?",
    )
      .bind(role, userId, now + INVITE_TTL, existing.id)
      .run();
  } else {
    const pending = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM invites
       WHERE team_id = ? AND accepted_at IS NULL AND declined_at IS NULL AND expires_at > ?`,
    )
      .bind(teamId, now)
      .first<{ n: number }>();

    if ((pending?.n ?? 0) >= MAX_PENDING_INVITES) {
      return c.json({ error: "too_many_pending_invites" }, 400);
    }

    await c.env.DB.prepare(
      `INSERT INTO invites (id, team_id, invitee_id, role, invited_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(newId(), teamId, target.id, role, userId, now + INVITE_TTL, now)
      .run();
  }

  return c.json({ status: "invited" }, 202);
});

/** GET /teams/:id/invites — lời mời còn chờ (owner/editor). */
teams.get("/teams/:id/invites", async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner" && self.role !== "editor") {
    return c.json({ error: "forbidden" }, 403);
  }

  const rows = await c.env.DB.prepare(
    `SELECT i.id, i.role, i.expires_at, i.created_at, u.public_id, u.display_name
     FROM invites i JOIN users u ON u.id = i.invitee_id
     WHERE i.team_id = ? AND i.accepted_at IS NULL AND i.declined_at IS NULL AND i.expires_at > ?
     ORDER BY i.created_at DESC`,
  )
    .bind(teamId, nowSec())
    .all<{
      id: string;
      role: Role;
      expires_at: number;
      created_at: number;
      public_id: string | null;
      display_name: string | null;
    }>();

  return c.json({
    invites: (rows.results ?? []).map((row) => ({
      id: row.id,
      publicId: row.public_id,
      displayName: row.display_name,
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

/**
 * GET /me/invites — thông báo trong tài khoản: lời mời đang chờ cho chính tôi.
 * Đây là đường duy nhất để biết mình được mời; không gửi email.
 */
teams.get("/me/invites", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT i.id, i.role, i.expires_at, i.created_at,
            t.id AS team_id, t.name AS team_name,
            u.display_name AS inviter_name, u.public_id AS inviter_public_id
     FROM invites i
     JOIN teams t ON t.id = i.team_id
     JOIN users u ON u.id = i.invited_by
     WHERE i.invitee_id = ? AND i.accepted_at IS NULL AND i.declined_at IS NULL
       AND i.expires_at > ?
     ORDER BY i.created_at DESC`,
  )
    .bind(c.get("userId"), nowSec())
    .all<{
      id: string;
      role: Role;
      expires_at: number;
      created_at: number;
      team_id: string;
      team_name: string;
      inviter_name: string | null;
      inviter_public_id: string | null;
    }>();

  return c.json({
    invites: (rows.results ?? []).map((row) => ({
      id: row.id,
      teamId: row.team_id,
      teamName: row.team_name,
      role: row.role,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      invitedBy: { publicId: row.inviter_public_id, displayName: row.inviter_name },
    })),
  });
});

/** POST /me/invites/:id/accept — vào team ngay trong app. */
teams.post("/me/invites/:inviteId/accept", async (c) => {
  const userId = c.get("userId");
  const invite = await c.env.DB.prepare(
    `SELECT id, team_id, role, expires_at, accepted_at, declined_at
     FROM invites WHERE id = ? AND invitee_id = ?`,
  )
    .bind(c.req.param("inviteId"), userId)
    .first<{
      id: string;
      team_id: string;
      role: Role;
      expires_at: number;
      accepted_at: number | null;
      declined_at: number | null;
    }>();

  if (
    !invite ||
    invite.accepted_at !== null ||
    invite.declined_at !== null ||
    invite.expires_at <= nowSec()
  ) {
    return c.json({ error: "invalid_invite" }, 400);
  }

  const now = nowSec();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO memberships (team_id, user_id, role, status, created_at)
       VALUES (?, ?, ?, 'active', ?)
       ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role, status = 'active'`,
    ).bind(invite.team_id, userId, invite.role, now),
    c.env.DB.prepare("UPDATE invites SET accepted_at = ? WHERE id = ?").bind(now, invite.id),
  ]);

  return c.json({ teamId: invite.team_id, role: invite.role });
});

/** POST /me/invites/:id/decline — từ chối; owner có thể mời lại sau. */
teams.post("/me/invites/:inviteId/decline", async (c) => {
  const userId = c.get("userId");
  const result = await c.env.DB.prepare(
    `UPDATE invites SET declined_at = ?
     WHERE id = ? AND invitee_id = ? AND accepted_at IS NULL AND declined_at IS NULL`,
  )
    .bind(nowSec(), c.req.param("inviteId"), userId)
    .run();

  if (result.meta.changes === 0) return c.json({ error: "invalid_invite" }, 400);
  return c.json({ ok: true });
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
