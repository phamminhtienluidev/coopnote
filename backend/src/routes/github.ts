import { Hono } from "hono";
import { nowSec, type AppEnv } from "../env";
import {
  createRepo,
  findInstallationRepo,
  getInstallation,
  getRepo,
  repoNameFor,
  mintRepoToken,
  signInstallState,
  verifyInstallState,
  verifyWebhookSignature,
} from "../lib/github";
import { newId } from "../lib/ids";
import { requireAuth } from "../middleware/auth";

interface MembershipRow {
  role: "owner" | "editor" | "viewer";
  status: string;
}

interface RepoRow {
  id: string;
  team_id: string;
  installation_id: string;
  full_name: string;
  default_branch: string;
}

const github = new Hono<AppEnv>();

async function membership(
  env: AppEnv["Bindings"],
  teamId: string,
  userId: string,
): Promise<MembershipRow | null> {
  return env.DB.prepare(
    "SELECT role, status FROM memberships WHERE team_id = ? AND user_id = ?",
  )
    .bind(teamId, userId)
    .first<MembershipRow>();
}

function repoDto(row: RepoRow) {
  return {
    id: row.id,
    fullName: row.full_name,
    defaultBranch: row.default_branch,
  };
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

/**
 * GET /github/setup?installation_id=…&state=… — GitHub redirect về đây sau khi cài.
 * Không yêu cầu đăng nhập: state đã ký và ngắn hạn, chứng minh thành viên team khởi tạo.
 */
github.get("/github/setup", async (c) => {
  const installationId = c.req.query("installation_id");
  const state = c.req.query("state");
  if (!installationId || !state) return c.json({ error: "invalid_setup" }, 400);

  const teamId = await verifyInstallState(c.env.AUTH_SECRET, state);
  if (!teamId) return c.json({ error: "invalid_state" }, 400);

  const team = await c.env.DB.prepare("SELECT id FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ id: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const installation = await getInstallation(c.env, installationId);

  await c.env.DB.prepare(
    `INSERT INTO github_installations
       (installation_id, account_login, account_type, team_id, created_at, removed_at)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT(installation_id) DO UPDATE SET
       account_login = excluded.account_login,
       account_type = excluded.account_type,
       team_id = excluded.team_id,
       removed_at = NULL`,
  )
    .bind(
      String(installation.id),
      installation.account.login,
      installation.account.type,
      teamId,
      nowSec(),
    )
    .run();

  return c.redirect(c.env.APP_DEEP_LINK ?? "coopnote://github/ok", 302);
});

/** GET /teams/:id/repo — repo hiện tại của team (thành viên nào cũng xem). */
github.get("/teams/:id/repo", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

  const repo = await c.env.DB.prepare(
    `SELECT id, team_id, installation_id, full_name, default_branch
     FROM repos WHERE team_id = ? AND disconnected_at IS NULL`,
  )
    .bind(teamId)
    .first<RepoRow>();

  return c.json({ repo: repo ? repoDto(repo) : null });
});

/**
 * GET /teams/:id/repo/setup — trạng thái để UI hiện đúng nút.
 * Không trả token; chỉ trả thông tin điều hướng (link cài, link tạo repo).
 */
github.get("/teams/:id/repo/setup", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

  const team = await c.env.DB.prepare("SELECT id, name FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ id: string; name: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const installation = await c.env.DB.prepare(
    `SELECT installation_id, account_login, account_type FROM github_installations
     WHERE team_id = ? AND removed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(teamId)
    .first<{ installation_id: string; account_login: string; account_type: string }>();

  const repo = await c.env.DB.prepare(
    `SELECT id, full_name, default_branch FROM repos
     WHERE team_id = ? AND disconnected_at IS NULL`,
  )
    .bind(teamId)
    .first<{ id: string; full_name: string; default_branch: string }>();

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
    repo: repo
      ? { id: repo.id, fullName: repo.full_name, defaultBranch: repo.default_branch }
      : null,
    suggestedName,
    createUrl: `https://github.com/new?name=${encodeURIComponent(suggestedName)}&visibility=private`,
  });
});

/**
 * POST /teams/:id/repo — gắn repo của team.
 *
 * GitHub KHÔNG cho installation token tạo repo trong **user account** (403 "Rate Limit
 * Exceeded" dù còn quota — đã test thật 2026-11-25). Vì vậy:
 * - `{ fullName }` → verify repo tồn tại + nằm trong installation rồi bind.
 * - không có `fullName` + account Organization → tạo tự động.
 * - không có `fullName` + account User → trả `manual_repo_required` kèm `createUrl`.
 */
github.post("/teams/:id/repo", requireAuth, async (c) => {
  const teamId = c.req.param("id");
  const self = await membership(c.env, teamId, c.get("userId"));
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);
  if (self.role !== "owner") return c.json({ error: "forbidden" }, 403);

  const existing = await c.env.DB.prepare(
    "SELECT id FROM repos WHERE team_id = ? AND disconnected_at IS NULL",
  )
    .bind(teamId)
    .first<{ id: string }>();
  if (existing) return c.json({ error: "team_already_has_repo" }, 409);

  const installation = await c.env.DB.prepare(
    `SELECT installation_id, account_login, account_type FROM github_installations
     WHERE team_id = ? AND removed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(teamId)
    .first<{ installation_id: string; account_login: string; account_type: string }>();
  if (!installation) return c.json({ error: "github_not_connected" }, 400);

  const team = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(teamId)
    .first<{ name: string }>();
  if (!team) return c.json({ error: "not_found" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const requested = typeof body["fullName"] === "string" ? body["fullName"].trim() : "";
  const suggestedName = repoNameFor(team.name, teamId);

  let repo: { full_name: string; default_branch: string; clone_url?: string; html_url?: string };

  if (requested) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(requested)) {
      return c.json({ error: "invalid_repo_name" }, 400);
    }
    try {
      repo = await getRepo(c.env, installation.installation_id, requested);
    } catch {
      return c.json({ error: "repo_not_found" }, 400);
    }
  } else if (installation.account_type !== "Organization") {
    // User account: GitHub cấm App tạo repo. Thử tự dò repo owner vừa tạo cùng tên.
    const detected = await findInstallationRepo(
      c.env,
      installation.installation_id,
      suggestedName,
    ).catch(() => null);

    if (!detected) {
      return c.json(
        {
          error: "manual_repo_required",
          suggestedName,
          createUrl: `https://github.com/new?name=${encodeURIComponent(suggestedName)}&visibility=private`,
        },
        400,
      );
    }
    repo = detected;
  } else {
    repo = await createRepo(
      c.env,
      installation.installation_id,
      { login: installation.account_login, type: installation.account_type },
      suggestedName,
      `Ghi chú của team "${team.name}" (coopnote)`,
    );
  }

  const repoId = newId();
  await c.env.DB.prepare(
    `INSERT INTO repos (id, team_id, installation_id, full_name, default_branch, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(repoId, teamId, installation.installation_id, repo.full_name, repo.default_branch, nowSec())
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
});

/** POST /repos/:id/token — mint installation token ≤1h, đúng 1 repo, chỉ cho member. */
github.post("/repos/:id/token", requireAuth, async (c) => {
  const repoId = c.req.param("id");
  const userId = c.get("userId");

  const repo = await c.env.DB.prepare(
    `SELECT id, team_id, installation_id, full_name, default_branch
     FROM repos WHERE id = ? AND disconnected_at IS NULL`,
  )
    .bind(repoId)
    .first<RepoRow>();
  if (!repo) return c.json({ error: "not_found" }, 404);

  const self = await membership(c.env, repo.team_id, userId);
  if (!self || self.status !== "active") return c.json({ error: "not_found" }, 404);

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
  };

  const installationId = payload.installation?.id ? String(payload.installation.id) : null;
  if (!installationId) return c.json({ ok: true, ignored: true }, 202);

  const now = nowSec();

  if (event === "installation" && (payload.action === "deleted" || payload.action === "suspend")) {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE github_installations SET removed_at = ? WHERE installation_id = ?").bind(
        now,
        installationId,
      ),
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
