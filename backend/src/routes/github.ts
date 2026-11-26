import { Hono, type Context } from "hono";
import { nowSec, type AppEnv, type Env } from "../env";
import {
  createRepo,
  findInstallationRepo,
  getInstallation,
  getRepo,
  mintRepoToken,
  repoNameFor,
  repoNameForUser,
  signInstallState,
  signUserInstallState,
  verifyInstallState,
  verifyUserInstallState,
  verifyWebhookSignature,
} from "../lib/github";
import { parseAccountId, parseMachineId, publishPush } from "../lib/events";
import { newId } from "../lib/ids";
import { requireAuth } from "../middleware/auth";

interface MembershipRow {
  role: "owner" | "editor" | "viewer";
  status: string;
}

interface RepoRow {
  id: string;
  team_id: string | null;
  user_id: string | null;
  installation_id: string;
  full_name: string;
  default_branch: string;
}

interface InstallationRow {
  installation_id: string;
  account_login: string;
  account_type: string;
}

const github = new Hono<AppEnv>();

async function membership(env: Env, teamId: string, userId: string): Promise<MembershipRow | null> {
  return env.DB.prepare(
    "SELECT role, status FROM memberships WHERE team_id = ? AND user_id = ?",
  )
    .bind(teamId, userId)
    .first<MembershipRow>();
}

function repoDto(row: RepoRow) {
  return { id: row.id, fullName: row.full_name, defaultBranch: row.default_branch };
}

function createUrlFor(name: string): string {
  return `https://github.com/new?name=${encodeURIComponent(name)}&visibility=private`;
}

async function teamInstallation(env: Env, teamId: string): Promise<InstallationRow | null> {
  return env.DB.prepare(
    `SELECT i.installation_id, i.account_login, i.account_type
     FROM installation_links l
     JOIN github_installations i ON i.installation_id = l.installation_id
     WHERE l.team_id = ? AND i.removed_at IS NULL
     ORDER BY l.created_at DESC LIMIT 1`,
  )
    .bind(teamId)
    .first<InstallationRow>();
}

async function userInstallation(env: Env, userId: string): Promise<InstallationRow | null> {
  return env.DB.prepare(
    `SELECT i.installation_id, i.account_login, i.account_type
     FROM installation_links l
     JOIN github_installations i ON i.installation_id = l.installation_id
     WHERE l.user_id = ? AND i.removed_at IS NULL
     ORDER BY l.created_at DESC LIMIT 1`,
  )
    .bind(userId)
    .first<InstallationRow>();
}

async function teamRepo(env: Env, teamId: string): Promise<RepoRow | null> {
  return env.DB.prepare(
    `SELECT id, team_id, user_id, installation_id, full_name, default_branch
     FROM repos WHERE team_id = ? AND disconnected_at IS NULL`,
  )
    .bind(teamId)
    .first<RepoRow>();
}

async function userRepo(env: Env, userId: string): Promise<RepoRow | null> {
  return env.DB.prepare(
    `SELECT id, team_id, user_id, installation_id, full_name, default_branch
     FROM repos WHERE user_id = ? AND disconnected_at IS NULL`,
  )
    .bind(userId)
    .first<RepoRow>();
}

/** GET /github/install-url?teamId=… — owner mở link cài App cho team. */
github.get("/github/install-url", requireAuth, async (c) => {
  const teamId = c.req.query("teamId");
  if (!teamId) return c.json({ error: "missing_team" }, 400);

  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner") return c.json({ error: "forbidden" }, 403);

  const state = await signInstallState(c.env.AUTH_SECRET, teamId);
  const slug = c.env.GITHUB_APP_SLUG ?? "coopnote-app";
  return c.json({
    url: `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`,
  });
});

/** GET /github/install-url/personal — cài App cho repo cá nhân. */
github.get("/github/install-url/personal", requireAuth, async (c) => {
  const state = await signUserInstallState(c.env.AUTH_SECRET, c.get("userId"));
  const slug = c.env.GITHUB_APP_SLUG ?? "coopnote-app";
  return c.json({
    url: `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`,
  });
});

/**
 * GET /github/setup?installation_id=…&state=… — GitHub redirect về sau khi cài.
 * Không yêu cầu đăng nhập: state đã ký và ngắn hạn.
 */
github.get("/github/setup", async (c) => {
  const installationId = c.req.query("installation_id");
  const state = c.req.query("state");
  if (!installationId || !state) return c.json({ error: "invalid_setup" }, 400);

  const teamId = await verifyInstallState(c.env.AUTH_SECRET, state);
  const userId = teamId ? null : await verifyUserInstallState(c.env.AUTH_SECRET, state);
  if (!teamId && !userId) return c.json({ error: "invalid_state" }, 400);

  if (teamId) {
    const team = await c.env.DB.prepare("SELECT id FROM teams WHERE id = ?")
      .bind(teamId)
      .first<{ id: string }>();
    if (!team) return c.json({ error: "not_found" }, 404);
  }
  if (userId) {
    const user = await c.env.DB.prepare("SELECT id FROM users WHERE id = ?")
      .bind(userId)
      .first<{ id: string }>();
    if (!user) return c.json({ error: "not_found" }, 404);
  }

  const installation = await getInstallation(c.env, installationId);
  const now = nowSec();

  await c.env.DB.prepare(
    `INSERT INTO github_installations
       (installation_id, account_login, account_type, created_at, removed_at)
     VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(installation_id) DO UPDATE SET
       account_login = excluded.account_login,
       account_type = excluded.account_type,
       removed_at = NULL`,
  )
    .bind(String(installation.id), installation.account.login, installation.account.type, now)
    .run();

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO installation_links
       (id, installation_id, team_id, user_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(newId(), String(installation.id), teamId, userId, now)
    .run();

  return c.redirect(c.env.APP_DEEP_LINK ?? "coopnote://github/ok", 302);
});

// ---------------------------------------------------------------------------
// Repo của team
// ---------------------------------------------------------------------------

github.get("/teams/:id/repo", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  const repo = await teamRepo(c.env, teamId);
  return c.json({ repo: repo ? repoDto(repo) : null });
});

github.get("/teams/:id/repo/setup", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

  const team = await c.env.DB.prepare("SELECT id, name FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ id: string; name: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const installation = await teamInstallation(c.env, teamId);
  const repo = await teamRepo(c.env, teamId);
  const suggestedName = repoNameFor(team.name, team.id);
  const slug = c.env.GITHUB_APP_SLUG ?? "coopnote-app";

  let installUrl: string | null = null;
  if (!installation && self.role === "owner") {
    const state = await signInstallState(c.env.AUTH_SECRET, teamId);
    installUrl = `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  return c.json({
    role: self.role,
    githubConnected: Boolean(installation),
    accountLogin: installation?.account_login ?? null,
    accountType: installation?.account_type ?? null,
    installUrl,
    repo: repo ? repoDto(repo) : null,
    suggestedName,
    createUrl: createUrlFor(suggestedName),
  });
});

github.post("/teams/:id/repo", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner") return c.json({ error: "forbidden" }, 403);

  const existing = await teamRepo(c.env, teamId);
  if (existing) return c.json({ error: "team_already_has_repo" }, 409);

  const installation = await teamInstallation(c.env, teamId);
  if (!installation) return c.json({ error: "github_not_connected" }, 400);

  const team = await c.env.DB.prepare("SELECT id, name FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ id: string; name: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  return bindOrCreate(c, {
    installation,
    suggestedName: repoNameFor(team.name, team.id),
    description: `Ghi chú của team "${team.name}" (coopnote)`,
    teamId,
    userId: null,
  });
});

// ---------------------------------------------------------------------------
// Repo cá nhân (M6c)
// ---------------------------------------------------------------------------

github.get("/me/repo", requireAuth, async (c) => {
  const repo = await userRepo(c.env, c.get("userId"));
  return c.json({ repo: repo ? repoDto(repo) : null });
});

github.get("/me/repo/setup", requireAuth, async (c) => {
  const userId = c.get("userId");
  const installation = await userInstallation(c.env, userId);
  const repo = await userRepo(c.env, userId);
  const suggestedName = repoNameForUser(userId);
  const slug = c.env.GITHUB_APP_SLUG ?? "coopnote-app";

  let installUrl: string | null = null;
  if (!installation) {
    const state = await signUserInstallState(c.env.AUTH_SECRET, userId);
    installUrl = `https://github.com/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`;
  }

  return c.json({
    githubConnected: Boolean(installation),
    accountLogin: installation?.account_login ?? null,
    accountType: installation?.account_type ?? null,
    installUrl,
    repo: repo ? repoDto(repo) : null,
    suggestedName,
    createUrl: createUrlFor(suggestedName),
  });
});

github.post("/me/repo", requireAuth, async (c) => {
  const userId = c.get("userId");
  const existing = await userRepo(c.env, userId);
  if (existing) return c.json({ error: "already_has_repo" }, 409);

  const installation = await userInstallation(c.env, userId);
  if (!installation) return c.json({ error: "github_not_connected" }, 400);

  return bindOrCreate(c, {
    installation,
    suggestedName: repoNameForUser(userId),
    description: "Ghi chú cá nhân (coopnote)",
    teamId: null,
    userId,
  });
});

/**
 * Dùng chung cho team và cá nhân:
 * - có `fullName` → verify repo nằm trong installation rồi bind
 * - user account + không có fullName → tự dò repo cùng tên gợi ý, không có thì trả createUrl
 * - organization → tạo repo tự động
 */
async function bindOrCreate(
  c: Context<AppEnv>,
  target: {
    installation: InstallationRow;
    suggestedName: string;
    description: string;
    teamId: string | null;
    userId: string | null;
  },
) {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const requested = typeof body["fullName"] === "string" ? body["fullName"].trim() : "";

  let repo: {
    full_name: string;
    default_branch: string;
    clone_url?: string;
    html_url?: string;
  };

  if (requested) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(requested)) {
      return c.json({ error: "invalid_repo_name" }, 400);
    }
    try {
      repo = await getRepo(c.env, target.installation.installation_id, requested);
    } catch {
      return c.json({ error: "repo_not_found" }, 400);
    }
  } else if (target.installation.account_type !== "Organization") {
    const detected = await findInstallationRepo(
      c.env,
      target.installation.installation_id,
      target.suggestedName,
    ).catch(() => null);

    if (!detected) {
      return c.json(
        {
          error: "manual_repo_required",
          suggestedName: target.suggestedName,
          createUrl: createUrlFor(target.suggestedName),
        },
        400,
      );
    }
    repo = detected;
  } else {
    repo = await createRepo(
      c.env,
      target.installation.installation_id,
      {
        login: target.installation.account_login,
        type: target.installation.account_type,
      },
      target.suggestedName,
      target.description,
    );
  }

  const repoId = newId();
  await c.env.DB.prepare(
    `INSERT INTO repos (id, team_id, user_id, installation_id, full_name, default_branch, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      repoId,
      target.teamId,
      target.userId,
      target.installation.installation_id,
      repo.full_name,
      repo.default_branch,
      nowSec(),
    )
    .run();

  return c.json(
    {
      repo: {
        id: repoId,
        fullName: repo.full_name,
        defaultBranch: repo.default_branch,
        cloneUrl: repo.clone_url,
        htmlUrl: repo.html_url,
      },
    },
    201,
  );
}

/** POST /repos/:id/token — mint token ≤1h, đúng 1 repo, chỉ cho người có quyền. */
github.post("/repos/:id/token", requireAuth, async (c) => {
  const repoId = c.req.param("id");
  const userId = c.get("userId");

  const repo = await c.env.DB.prepare(
    `SELECT id, team_id, user_id, installation_id, full_name, default_branch
     FROM repos WHERE id = ? AND disconnected_at IS NULL`,
  )
    .bind(repoId)
    .first<RepoRow>();
  if (!repo) return c.json({ error: "not_found" }, 404);

  if (repo.team_id) {
    const self = await membership(c.env, repo.team_id, userId);
    if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  } else if (repo.user_id !== userId) {
    return c.json({ error: "not_found" }, 404);
  }

  const repoName = repo.full_name.split("/")[1] ?? repo.full_name;
  const minted = await mintRepoToken(c.env, repo.installation_id, repoName);

  return c.json({
    token: minted.token,
    expiresAt: minted.expires_at,
    repo: repoDto(repo),
  });
});

/**
 * POST /github/webhook — sự kiện App. `installation` và `installation_repositories`
 * luôn được GitHub gửi (không cần khai trong manifest).
 */
github.post("/github/webhook", async (c) => {
  const secret = c.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return c.json({ error: "webhook_not_configured" }, 500);

  const raw = await c.req.text();
  const ok = await verifyWebhookSignature(secret, raw, c.req.header("x-hub-signature-256") ?? null);
  if (!ok) return c.json({ error: "invalid_signature" }, 401);

  const event = c.req.header("x-github-event") ?? "";
  const payload = JSON.parse(raw) as {
    action?: string;
    installation?: { id?: number };
    repositories_removed?: { full_name?: string }[];
    repositories?: { full_name?: string }[];
    repository?: { full_name?: string };
    head_commit?: { message?: string };
    commits?: { message?: string }[];
  };

  // Push: báo cho client đang mở để họ kéo MỘT lần. Không cần installation_id.
  if (event === "push") {
    const repo = payload.repository?.full_name;
    if (repo) {
      const message = payload.head_commit?.message ?? payload.commits?.[0]?.message ?? null;
      const accountId = parseAccountId(message);
      let account: { id: string; name: string | null } | null = null;
      if (accountId) {
        const row = await c.env.DB.prepare(
          "SELECT display_name FROM users WHERE public_id = ?",
        )
          .bind(accountId)
          .first<{ display_name: string | null }>();
        if (row) account = { id: accountId, name: row.display_name };
      }
      publishPush({
        repo,
        machineId: parseMachineId(message),
        account,
        at: nowSec(),
      });
    }
    return c.json({ ok: true }, 202);
  }

  const installationId = payload.installation?.id ? String(payload.installation.id) : null;
  if (!installationId) return c.json({ ok: true, ignored: true }, 202);

  const now = nowSec();

  if (event === "installation" && (payload.action === "deleted" || payload.action === "suspend")) {
    await c.env.DB.batch([
      c.env.DB.prepare(
        "UPDATE github_installations SET removed_at = ? WHERE installation_id = ?",
      ).bind(now, installationId),
      c.env.DB.prepare(
        "UPDATE repos SET disconnected_at = ? WHERE installation_id = ? AND disconnected_at IS NULL",
      ).bind(now, installationId),
    ]);
  }

  if (event === "installation_repositories" && payload.action === "removed") {
    for (const removed of payload.repositories_removed ?? []) {
      if (!removed.full_name) continue;
      await c.env.DB.prepare(
        "UPDATE repos SET disconnected_at = ? WHERE full_name = ? AND installation_id = ? AND disconnected_at IS NULL",
      )
        .bind(now, removed.full_name, installationId)
        .run();
    }
  }

  return c.json({ ok: true }, 202);
});

export default github;
