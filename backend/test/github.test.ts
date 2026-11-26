import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { privateKeyToPkcs8, repoNameFor, repoNameForUser, signInstallState, signUserInstallState } from "../src/lib/github";
import { call, env, resetDb } from "./harness";

const PASSWORD = "mat-khau-du-dai-123";

async function post(path: string, body: unknown, token?: string): Promise<Response> {
  return call(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function get(path: string, token?: string): Promise<Response> {
  return call(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
}

async function tokenFromMail(to: string, subjectLike: string): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT body FROM dev_emails WHERE to_email = ? AND subject LIKE ? ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(to, subjectLike)
    .first<{ body: string }>();
  const match = row?.body.match(/:\s*([A-Za-z0-9_-]{16,})/);
  if (!match?.[1]) throw new Error(`không có token ${subjectLike} cho ${to}`);
  return match[1];
}

interface Session {
  access: string;
  userId: string;
  publicId: string;
  email: string;
}

async function signup(email: string): Promise<Session> {
  await post("/auth/register", { email, password: PASSWORD });
  const token = await tokenFromMail(email, "Xác nhận email%");
  await post("/auth/verify", { token });
  const res = await post("/auth/login", { email, password: PASSWORD });
  const body = (await res.json()) as { accessToken: string; user: { id: string; publicId: string; email: string } };
  return {
    access: body.accessToken,
    userId: body.user.id,
    publicId: body.user.publicId,
    email: body.user.email,
  };
}

async function createTeam(owner: Session): Promise<string> {
  const res = await post("/teams", { name: "Nhóm Test" }, owner.access);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function addMember(teamId: string, owner: Session, email: string, role: "editor" | "viewer") {
  // Luồng mới: mời bằng ID tài khoản, người được mời nhận thông báo trong app.
  const member = await signup(email);
  await post(`/teams/${teamId}/invites`, { publicId: member.publicId, role }, owner.access);
  const inbox = (await (await get("/me/invites", member.access)).json()) as {
    invites: { id: string }[];
  };
  const inviteId = inbox.invites[0]?.id;
  if (!inviteId) throw new Error("không thấy lời mời trong tài khoản");
  await post(`/me/invites/${inviteId}/accept`, {}, member.access);
  return member;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubGithub(handler: (url: string, init: RequestInit | undefined) => Response) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    return handler(String(input), init);
  }));
}

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GitHub App — luồng cài", () => {
  it("owner nhận link cài; editor bị chặn", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    const res = await get(`/github/install-url?teamId=${teamId}`, owner.access);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string };
    expect(body.url).toContain("https://github.com/apps/coopnote-app/installations/new");
    expect(body.url).toContain("state=");

    const editor = await addMember(teamId, owner, "editor@example.com", "editor");
    expect((await get(`/github/install-url?teamId=${teamId}`, editor.access)).status).toBe(403);
  });

  it("setup với state hợp lệ lưu installation vào đúng team", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    const state = await signInstallState(env.AUTH_SECRET, teamId);

    stubGithub((url) => {
      if (url.endsWith("/app/installations/123")) {
        return jsonResponse({ id: 123, account: { login: "phamminhtienluidev", type: "User" }, repository_selection: "all" });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const res = await call(`/github/setup?installation_id=123&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("coopnote://github/ok");

    const installation = await env.DB.prepare(
      "SELECT installation_id, account_login FROM github_installations",
    ).first<{ installation_id: string; account_login: string }>();
    expect(installation?.installation_id).toBe("123");
    expect(installation?.account_login).toBe("phamminhtienluidev");

    const link = await env.DB.prepare(
      "SELECT team_id, user_id FROM installation_links WHERE installation_id = '123'",
    ).first<{ team_id: string; user_id: string | null }>();
    expect(link?.team_id).toBe(teamId);
    expect(link?.user_id).toBeNull();
  });

  it("setup với state sai/hết hạn bị từ chối, không gọi GitHub", async () => {
    stubGithub(() => jsonResponse({}, 500));
    const res = await call("/github/setup?installation_id=123&state=gia-mao");
    expect(res.status).toBe(400);
  });
});

describe("GitHub App — tạo repo và mint token", () => {
  async function connectInstallation(teamId: string, accountType = "User", installationId = "123") {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO github_installations (installation_id, account_login, account_type, created_at)
       VALUES (?, 'phamminhtienluidev', ?, 1700000000)`,
    )
      .bind(installationId, accountType)
      .run();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO installation_links (id, installation_id, team_id, user_id, created_at)
       VALUES (?, ?, ?, NULL, 1700000000)`,
    )
      .bind(`link-${teamId}`, installationId, teamId)
      .run();
  }

  it("chưa kết nối GitHub → không tạo được repo", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    const res = await post(`/teams/${teamId}/repo`, {}, owner.access);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("github_not_connected");
  });

  it("user account: không tạo tự động được, trả createUrl + tên gợi ý", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId); // account_type = User

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-25T13:00:00Z" });
      }
      if (url.includes("/installation/repositories")) {
        return jsonResponse({ total_count: 0, repositories: [] });
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const res = await post(`/teams/${teamId}/repo`, {}, owner.access);
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: string;
      suggestedName: string;
      createUrl: string;
    };
    expect(body.error).toBe("manual_repo_required");
    expect(body.createUrl).toContain("https://github.com/new?name=");
    expect(body.suggestedName).toBe(repoNameFor("Nhóm Test", teamId));
  });

  it("user account: tự dò repo owner vừa tạo cùng tên và bind", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);

    const name = repoNameFor("Nhóm Test", teamId);
    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-25T13:00:00Z" });
      }
      if (url.includes("/installation/repositories")) {
        return jsonResponse({
          total_count: 1,
          repositories: [
            {
              full_name: `phamminhtienluidev/${name}`,
              default_branch: "main",
              private: true,
              clone_url: `https://github.com/phamminhtienluidev/${name}.git`,
              html_url: `https://github.com/phamminhtienluidev/${name}`,
            },
          ],
        });
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const res = await post(`/teams/${teamId}/repo`, {}, owner.access);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { repo: { fullName: string } }).repo.fullName).toBe(
      `phamminhtienluidev/${name}`,
    );
  });

  it("GET setup: chưa kết nối → có installUrl cho owner", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    const res = await get(`/teams/${teamId}/repo/setup`, owner.access);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      githubConnected: boolean;
      installUrl: string | null;
      repo: unknown;
      suggestedName: string;
      createUrl: string;
    };
    expect(body.githubConnected).toBe(false);
    expect(body.installUrl).toContain("/installations/new?state=");
    expect(body.repo).toBeNull();
    expect(body.createUrl).toContain(body.suggestedName);
  });

  it("GET setup: đã kết nối + đã có repo → trả repo, không có installUrl", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);
    await env.DB.prepare(
      `INSERT INTO repos (id, team_id, installation_id, full_name, default_branch, created_at)
       VALUES ('repo-setup', ?, '123', 'phamminhtienluidev/ghi-chu', 'main', 1700000000)`,
    ).bind(teamId).run();

    const res = await get(`/teams/${teamId}/repo/setup`, owner.access);
    const body = (await res.json()) as {
      githubConnected: boolean;
      installUrl: string | null;
      repo: { fullName: string } | null;
      accountType: string;
    };
    expect(body.githubConnected).toBe(true);
    expect(body.installUrl).toBeNull();
    expect(body.repo?.fullName).toBe("phamminhtienluidev/ghi-chu");
    expect(body.accountType).toBe("User");
  });

  it("bind repo owner đã tạo tay; gắn lần 2 bị 409", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-25T13:00:00Z" });
      }
      if (url.endsWith("/repos/phamminhtienluidev/coopnote-smoke-test")) {
        return jsonResponse({
          full_name: "phamminhtienluidev/coopnote-smoke-test",
          default_branch: "main",
          private: true,
          clone_url: "https://github.com/phamminhtienluidev/coopnote-smoke-test.git",
          html_url: "https://github.com/phamminhtienluidev/coopnote-smoke-test",
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const bound = await post(
      `/teams/${teamId}/repo`,
      { fullName: "phamminhtienluidev/coopnote-smoke-test" },
      owner.access,
    );
    expect(bound.status).toBe(201);
    const boundBody = (await bound.json()) as { repo: { fullName: string; defaultBranch: string } };
    expect(boundBody.repo.fullName).toBe("phamminhtienluidev/coopnote-smoke-test");
    expect(boundBody.repo.defaultBranch).toBe("main");

    const row = await env.DB.prepare("SELECT full_name, team_id FROM repos").first<{
      full_name: string;
      team_id: string;
    }>();
    expect(row?.team_id).toBe(teamId);

    const again = await post(
      `/teams/${teamId}/repo`,
      { fullName: "phamminhtienluidev/coopnote-smoke-test" },
      owner.access,
    );
    expect(again.status).toBe(409);
  });

  it("bind repo không nằm trong installation → 400", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-25T13:00:00Z" });
      }
      return jsonResponse({ message: "Not Found" }, 404);
    });

    const res = await post(
      `/teams/${teamId}/repo`,
      { fullName: "ai-do/repo-la" },
      owner.access,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("repo_not_found");
  });

  it("organization: tạo repo tự động vẫn chạy", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await env.DB.prepare(
      `INSERT INTO github_installations (installation_id, account_login, account_type, created_at)
       VALUES ('123', 'my-org', 'Organization', 1700000000)`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO installation_links (id, installation_id, team_id, user_id, created_at)
       VALUES ('link-org', '123', ?, NULL, 1700000000)`,
    ).bind(teamId).run();

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_test", expires_at: "2026-11-25T13:00:00Z" });
      }
      if (url.endsWith("/orgs/my-org/repos")) {
        return jsonResponse({
          full_name: "my-org/coopnote-nhom-test-ab12cd",
          default_branch: "main",
          private: true,
          clone_url: "https://github.com/my-org/x.git",
          html_url: "https://github.com/my-org/x",
        }, 201);
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const created = await post(`/teams/${teamId}/repo`, {}, owner.access);
    expect(created.status).toBe(201);
    expect(((await created.json()) as { repo: { fullName: string } }).repo.fullName).toContain("my-org/");
  });

  it("editor không tạo được repo", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);
    const editor = await addMember(teamId, owner, "editor@example.com", "editor");

    const res = await post(`/teams/${teamId}/repo`, {}, editor.access);
    expect(res.status).toBe(403);
  });

  it("mint token: member được, người ngoài 404, và chỉ xin đúng 1 repo", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await connectInstallation(teamId);

    await env.DB.prepare(
      `INSERT INTO repos (id, team_id, installation_id, full_name, default_branch, created_at)
       VALUES ('repo1', ?, '123', 'phamminhtienluidev/ghi-chu', 'main', 1700000000)`,
    )
      .bind(teamId)
      .run();

    const captured: { body?: { repositories?: string[] } } = {};
    stubGithub((url, init) => {
      if (url.endsWith("/access_tokens")) {
        captured.body = JSON.parse(String(init?.body ?? "{}")) as { repositories?: string[] };
        return jsonResponse({ token: "ghs_scoped", expires_at: "2026-11-25T13:00:00Z" });
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const ok = await post("/repos/repo1/token", {}, owner.access);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { token: string; repo: { fullName: string } };
    expect(body.token).toBe("ghs_scoped");
    expect(body.repo.fullName).toBe("phamminhtienluidev/ghi-chu");
    expect(captured.body?.repositories).toEqual(["ghi-chu"]);

    const stranger = await signup("ngoai@example.com");
    expect((await post("/repos/repo1/token", {}, stranger.access)).status).toBe(404);
  });
});

describe("GitHub App — webhook", () => {
  function sign(raw: string): string {
    return `sha256=${createHmac("sha256", "test-webhook-secret").update(raw).digest("hex")}`;
  }

  it("chữ ký sai → 401, không đụng dữ liệu", async () => {
    const res = await call("/github/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "installation", "x-hub-signature-256": "sha256=deadbeef" },
      body: JSON.stringify({ action: "deleted", installation: { id: 123 } }),
    });
    expect(res.status).toBe(401);
  });

  it("installation.deleted → đánh dấu installation + repo mất kết nối", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await env.DB.prepare(
      `INSERT INTO github_installations (installation_id, account_login, account_type, created_at)
       VALUES ('123', 'x', 'User', 1700000000)`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO installation_links (id, installation_id, team_id, user_id, created_at)
       VALUES ('link-webhook', '123', ?, NULL, 1700000000)`,
    ).bind(teamId).run();
    await env.DB.prepare(
      `INSERT INTO repos (id, team_id, installation_id, full_name, default_branch, created_at)
       VALUES ('repo1', ?, '123', 'x/y', 'main', 1700000000)`,
    ).bind(teamId).run();

    const raw = JSON.stringify({ action: "deleted", installation: { id: 123 } });
    const res = await call("/github/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "installation", "x-hub-signature-256": sign(raw) },
      body: raw,
    });
    expect(res.status).toBe(202);

    const inst = await env.DB.prepare("SELECT removed_at FROM github_installations").first<{ removed_at: number | null }>();
    expect(inst?.removed_at).not.toBeNull();
    const repo = await env.DB.prepare("SELECT disconnected_at FROM repos").first<{ disconnected_at: number | null }>();
    expect(repo?.disconnected_at).not.toBeNull();
  });
});
describe("M6c — repo cá nhân", () => {
  async function connectUserInstallation(userId: string, installationId = "123") {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO github_installations (installation_id, account_login, account_type, created_at)
       VALUES (?, 'phamminhtienluidev', 'User', 1700000000)`,
    )
      .bind(installationId)
      .run();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO installation_links (id, installation_id, team_id, user_id, created_at)
       VALUES (?, ?, NULL, ?, 1700000000)`,
    )
      .bind(`ulink-${userId}`, installationId, userId)
      .run();
  }

  it("setup cá nhân: chưa kết nối → có installUrl + tên gợi ý deterministic", async () => {
    const owner = await signup("me@example.com");
    const res = await get("/me/repo/setup", owner.access);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      githubConnected: boolean;
      installUrl: string | null;
      repo: unknown;
      suggestedName: string;
      createUrl: string;
    };
    expect(body.githubConnected).toBe(false);
    expect(body.installUrl).toContain("/installations/new?state=");
    expect(body.repo).toBeNull();
    expect(body.suggestedName).toBe(repoNameForUser(owner.userId));
    expect(body.createUrl).toContain(body.suggestedName);
  });

  it("cài App cho user: state user lưu link user, không phải team", async () => {
    const owner = await signup("me@example.com");
    const state = await signUserInstallState(env.AUTH_SECRET, owner.userId);

    stubGithub((url) => {
      if (url.endsWith("/app/installations/123")) {
        return jsonResponse({
          id: 123,
          account: { login: "phamminhtienluidev", type: "User" },
          repository_selection: "all",
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const res = await call(
      `/github/setup?installation_id=123&state=${encodeURIComponent(state)}`,
    );
    expect(res.status).toBe(302);

    const link = await env.DB.prepare(
      "SELECT user_id, team_id FROM installation_links WHERE installation_id = '123'",
    ).first<{ user_id: string | null; team_id: string | null }>();
    expect(link?.user_id).toBe(owner.userId);
    expect(link?.team_id).toBeNull();
  });

  it("một installation phục vụ cả team và cá nhân (không ghi đè nhau)", async () => {
    const owner = await signup("me@example.com");
    const teamId = await createTeam(owner);
    await env.DB.prepare(
      `INSERT INTO github_installations (installation_id, account_login, account_type, created_at)
       VALUES ('123', 'phamminhtienluidev', 'User', 1700000000)`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO installation_links (id, installation_id, team_id, user_id, created_at)
       VALUES ('link-team', '123', ?, NULL, 1700000000)`,
    ).bind(teamId).run();
    await connectUserInstallation(owner.userId); // cùng installation 123, link user

    const teamSetup = await get(`/teams/${teamId}/repo/setup`, owner.access);
    expect(((await teamSetup.json()) as { githubConnected: boolean }).githubConnected).toBe(true);

    const personalSetup = await get("/me/repo/setup", owner.access);
    expect(((await personalSetup.json()) as { githubConnected: boolean }).githubConnected).toBe(
      true,
    );

    const links = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM installation_links WHERE installation_id = '123'",
    ).first<{ n: number }>();
    expect(links?.n).toBe(2);
  });

  it("bind repo cá nhân; lần 2 bị 409", async () => {
    const owner = await signup("me@example.com");
    await connectUserInstallation(owner.userId);

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-26T10:00:00Z" });
      }
      if (url.endsWith("/repos/phamminhtienluidev/ghi-chu-ca-nhan")) {
        return jsonResponse({
          full_name: "phamminhtienluidev/ghi-chu-ca-nhan",
          default_branch: "main",
          private: true,
          clone_url: "https://github.com/phamminhtienluidev/ghi-chu-ca-nhan.git",
          html_url: "https://github.com/phamminhtienluidev/ghi-chu-ca-nhan",
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const bound = await post(
      "/me/repo",
      { fullName: "phamminhtienluidev/ghi-chu-ca-nhan" },
      owner.access,
    );
    expect(bound.status).toBe(201);

    const row = await env.DB.prepare("SELECT user_id, team_id, full_name FROM repos").first<{
      user_id: string | null;
      team_id: string | null;
      full_name: string;
    }>();
    expect(row?.user_id).toBe(owner.userId);
    expect(row?.team_id).toBeNull();
    expect(row?.full_name).toBe("phamminhtienluidev/ghi-chu-ca-nhan");

    const again = await post(
      "/me/repo",
      { fullName: "phamminhtienluidev/ghi-chu-ca-nhan" },
      owner.access,
    );
    expect(again.status).toBe(409);
  });

  it("tự dò repo cá nhân theo tên gợi ý", async () => {
    const owner = await signup("me@example.com");
    await connectUserInstallation(owner.userId);
    const name = repoNameForUser(owner.userId);

    stubGithub((url) => {
      if (url.endsWith("/access_tokens")) {
        return jsonResponse({ token: "ghs_read", expires_at: "2026-11-26T10:00:00Z" });
      }
      if (url.includes("/installation/repositories")) {
        return jsonResponse({
          total_count: 1,
          repositories: [
            {
              full_name: `phamminhtienluidev/${name}`,
              default_branch: "main",
              private: true,
              clone_url: `https://github.com/phamminhtienluidev/${name}.git`,
              html_url: `https://github.com/phamminhtienluidev/${name}`,
            },
          ],
        });
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const res = await post("/me/repo", {}, owner.access);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { repo: { fullName: string } }).repo.fullName).toBe(
      `phamminhtienluidev/${name}`,
    );
  });

  it("token repo cá nhân: chủ sở hữu được, người khác 404", async () => {
    const owner = await signup("me@example.com");
    const other = await signup("khac@example.com");
    await connectUserInstallation(owner.userId);
    await env.DB.prepare(
      `INSERT INTO repos (id, team_id, user_id, installation_id, full_name, default_branch, created_at)
       VALUES ('repo-me', NULL, ?, '123', 'phamminhtienluidev/ghi-chu', 'main', 1700000000)`,
    )
      .bind(owner.userId)
      .run();

    let sentRepos: string[] | undefined;
    stubGithub((url, init) => {
      if (url.endsWith("/access_tokens")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { repositories?: string[] };
        sentRepos = body.repositories;
        return jsonResponse({ token: "ghs_scoped", expires_at: "2026-11-26T10:00:00Z" });
      }
      return jsonResponse({ message: "unexpected" }, 500);
    });

    const ok = await post("/repos/repo-me/token", {}, owner.access);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { token: string }).token).toBe("ghs_scoped");
    expect(sentRepos).toEqual(["ghi-chu"]);

    expect((await post("/repos/repo-me/token", {}, other.access)).status).toBe(404);
  });
});
describe("App private key", () => {
  it("GitHub phát PKCS#1 → chuyển được sang PKCS#8 cho jose", async () => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    expect(privateKey).toContain("BEGIN RSA PRIVATE KEY");

    const pkcs8 = privateKeyToPkcs8(privateKey);
    expect(pkcs8).toContain("BEGIN PRIVATE KEY");
    expect(pkcs8).not.toContain("RSA PRIVATE KEY");

    const { importPKCS8 } = await import("jose");
    await expect(importPKCS8(pkcs8, "RS256")).resolves.toBeTruthy();
  });

  it("PKCS#8 giữ nguyên, không chuyển lại", () => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    expect(privateKeyToPkcs8(privateKey)).toBe(privateKey);
  });
});