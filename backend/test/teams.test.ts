import { beforeEach, describe, expect, it } from "vitest";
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

async function remove(path: string, token: string): Promise<Response> {
  return call(path, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
}

async function tokenFromMail(to: string, subjectLike: string): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT body FROM dev_emails
     WHERE to_email = ? AND subject LIKE ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  )
    .bind(to, subjectLike)
    .first<{ body: string }>();
  const match = row?.body.match(/:\s*([A-Za-z0-9_-]{16,})/);
  if (!match?.[1]) throw new Error(`không tìm thấy token "${subjectLike}" cho ${to}`);
  return match[1];
}

interface Session {
  access: string;
  userId: string;
  email: string;
}

async function signup(email: string, verify = true): Promise<Session> {
  await post("/auth/register", { email, password: PASSWORD });
  if (verify) {
    const token = await tokenFromMail(email, "Xác nhận email%");
    expect((await post("/auth/verify", { token })).status).toBe(200);
  }
  const res = await post("/auth/login", { email, password: PASSWORD });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    accessToken: string;
    user: { id: string; email: string };
  };
  return { access: body.accessToken, userId: body.user.id, email: body.user.email };
}

async function createTeam(owner: Session, name = "Nhóm A"): Promise<string> {
  const res = await post("/teams", { name }, owner.access);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function invite(
  teamId: string,
  by: Session,
  email: string,
  role: "editor" | "viewer",
): Promise<Response> {
  return post(`/teams/${teamId}/invites`, { email, role }, by.access);
}

beforeEach(async () => {
  await resetDb();
});

describe("tạo team", () => {
  it("người tạo thành owner và team xuất hiện trong /teams", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    const res = await get("/teams", owner.access);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { teams: { id: string; role: string }[] };
    expect(body.teams).toHaveLength(1);
    expect(body.teams[0]?.id).toBe(teamId);
    expect(body.teams[0]?.role).toBe("owner");
  });

  it("chưa xác nhận email thì không tạo được team (B2)", async () => {
    const unverified = await signup("chua-verify@example.com", false);
    const res = await post("/teams", { name: "Nhóm" }, unverified.access);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("email_not_verified");
  });

  it("tên rỗng bị từ chối", async () => {
    const owner = await signup("owner2@example.com");
    expect((await post("/teams", { name: "   " }, owner.access)).status).toBe(400);
  });
});

describe("lời mời", () => {
  it("mời + nhận đúng email; mã chỉ dùng một lần", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    expect((await invite(teamId, owner, "member@example.com", "editor")).status).toBe(202);
    const token = await tokenFromMail("member@example.com", "Lời mời%");

    const member = await signup("member@example.com");
    const accepted = await post(`/invites/${token}/accept`, {}, member.access);
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as { role: string }).role).toBe("editor");

    // Vào team với vai trò editor
    const team = await get(`/teams/${teamId}`, member.access);
    expect(team.status).toBe(200);
    expect(((await team.json()) as { role: string }).role).toBe("editor");

    // Dùng lại mã → chết
    expect((await post(`/invites/${token}/accept`, {}, member.access)).status).toBe(400);
  });

  it("sai email thì bị từ chối và không vào team", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "dung-email@example.com", "editor");
    const token = await tokenFromMail("dung-email@example.com", "Lời mời%");

    const stranger = await signup("nguoi-khac@example.com");
    const res = await post(`/invites/${token}/accept`, {}, stranger.access);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("invite_email_mismatch");

    const teams = await get("/teams", stranger.access);
    expect(((await teams.json()) as { teams: unknown[] }).teams).toHaveLength(0);
  });

  it("xem trước lời mời: matches đúng theo email", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "xem-truoc@example.com", "viewer");
    const token = await tokenFromMail("xem-truoc@example.com", "Lời mời%");

    const right = await signup("xem-truoc@example.com");
    const other = await signup("khac@example.com");

    const mine = await get(`/invites/${token}`, right.access);
    expect(mine.status).toBe(200);
    const mineBody = (await mine.json()) as { matches: boolean; teamName: string };
    expect(mineBody.matches).toBe(true);
    expect(mineBody.teamName).toBe("Nhóm A");

    const theirs = await get(`/invites/${token}`, other.access);
    expect(((await theirs.json()) as { matches: boolean }).matches).toBe(false);
  });

  it("viewer không mời được người khác", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "viewer@example.com", "viewer");
    const token = await tokenFromMail("viewer@example.com", "Lời mời%");

    const viewer = await signup("viewer@example.com");
    await post(`/invites/${token}/accept`, {}, viewer.access);

    const res = await invite(teamId, viewer, "ai-do@example.com", "viewer");
    expect(res.status).toBe(403);
  });

  it("không mời được với vai trò owner", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    const res = await invite(teamId, owner, "x@example.com", "owner" as "editor");
    expect(res.status).toBe(400);
  });

  it("lời mời hết hạn bị từ chối", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "het-han@example.com", "editor");
    const token = await tokenFromMail("het-han@example.com", "Lời mời%");

    await env.DB.prepare("UPDATE invites SET expires_at = ?").bind(1).run();

    const member = await signup("het-han@example.com");
    expect((await post(`/invites/${token}/accept`, {}, member.access)).status).toBe(400);
  });
});

describe("quyền và vòng đời thành viên", () => {
  it("người ngoài không xem được team (404, không lộ tồn tại)", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    const stranger = await signup("ngoai@example.com");

    expect((await get(`/teams/${teamId}`, stranger.access)).status).toBe(404);
  });

  it("owner xoá member → member mất quyền", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "bi-xoa@example.com", "editor");
    const token = await tokenFromMail("bi-xoa@example.com", "Lời mời%");
    const member = await signup("bi-xoa@example.com");
    await post(`/invites/${token}/accept`, {}, member.access);

    expect((await remove(`/teams/${teamId}/members/${member.userId}`, owner.access)).status).toBe(200);
    expect((await get(`/teams/${teamId}`, member.access)).status).toBe(404);
  });

  it("owner không thể tự rời: phải chuyển owner trước", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    const res = await remove(`/teams/${teamId}/members/${owner.userId}`, owner.access);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("transfer_owner_first");
  });

  it("chuyển owner: owner cũ thành editor, owner mới toàn quyền", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "moi@example.com", "editor");
    const token = await tokenFromMail("moi@example.com", "Lời mời%");
    const next = await signup("moi@example.com");
    await post(`/invites/${token}/accept`, {}, next.access);

    const res = await post(`/teams/${teamId}/owner`, { userId: next.userId }, owner.access);
    expect(res.status).toBe(200);

    const asOld = (await (await get(`/teams/${teamId}`, owner.access)).json()) as {
      role: string;
      ownerId: string;
    };
    expect(asOld.role).toBe("editor");
    expect(asOld.ownerId).toBe(next.userId);

    const asNew = (await (await get(`/teams/${teamId}`, next.access)).json()) as { role: string };
    expect(asNew.role).toBe("owner");
  });

  it("member không đổi được vai trò người khác", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "editor@example.com", "editor");
    const token = await tokenFromMail("editor@example.com", "Lời mời%");
    const editor = await signup("editor@example.com");
    await post(`/invites/${token}/accept`, {}, editor.access);

    const res = await call(`/teams/${teamId}/members/${editor.userId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", authorization: `Bearer ${editor.access}` },
      body: JSON.stringify({ role: "viewer" }),
    });
    expect(res.status).toBe(403);
  });
});
describe("lời mời đang chờ", () => {
  it("mời lại cùng email chỉ giữ 1 lời mời; mã cũ chết, mã mới sống", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    await invite(teamId, owner, "lai@example.com", "editor");
    const first = await tokenFromMail("lai@example.com", "Lời mời%");
    await invite(teamId, owner, "lai@example.com", "viewer");
    const second = await tokenFromMail("lai@example.com", "Lời mời%");
    expect(second).not.toBe(first);

    const pending = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM invites WHERE team_id = ? AND accepted_at IS NULL",
    )
      .bind(teamId)
      .first<{ n: number }>();
    expect(pending?.n).toBe(1);

    const member = await signup("lai@example.com");
    expect((await post(`/invites/${first}/accept`, {}, member.access)).status).toBe(400);
    const ok = await post(`/invites/${second}/accept`, {}, member.access);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { role: string }).role).toBe("viewer");
  });

  it("chặn khi đã có 50 lời mời chờ", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    // Nạp thẳng 50 lời mời chờ (không qua API để khỏi chạm rate limit).
    const statements = Array.from({ length: 50 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO invites (id, team_id, email, role, token_hash, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(`seed-${i}`, teamId, `seed${i}@example.com`, "editor", `h${i}`, owner.userId, 2_000_000_000, 1_700_000_000),
    );
    await env.DB.batch(statements as never);

    const res = await invite(teamId, owner, "them@example.com", "editor");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("too_many_pending_invites");
  });

  it("owner xem được danh sách chờ, viewer thì không", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "cho@example.com", "editor");

    const list = await get(`/teams/${teamId}/invites`, owner.access);
    expect(list.status).toBe(200);
    const body = (await list.json()) as { invites: { email: string; role: string }[] };
    expect(body.invites).toHaveLength(1);
    expect(body.invites[0]?.email).toBe("cho@example.com");

    await invite(teamId, owner, "viewer@example.com", "viewer");
    const token = await tokenFromMail("viewer@example.com", "Lời mời%");
    const viewer = await signup("viewer@example.com");
    await post(`/invites/${token}/accept`, {}, viewer.access);

    expect((await get(`/teams/${teamId}/invites`, viewer.access)).status).toBe(403);
  });

  it("huỷ lời mời: biến khỏi danh sách và mã không dùng được", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, "huy@example.com", "editor");
    const token = await tokenFromMail("huy@example.com", "Lời mời%");

    const list = (await (await get(`/teams/${teamId}/invites`, owner.access)).json()) as {
      invites: { id: string }[];
    };
    const inviteId = list.invites[0]?.id;
    expect(inviteId).toBeTruthy();

    expect((await remove(`/teams/${teamId}/invites/${inviteId}`, owner.access)).status).toBe(200);
    expect(((await (await get(`/teams/${teamId}/invites`, owner.access)).json()) as {
      invites: unknown[];
    }).invites).toHaveLength(0);

    const member = await signup("huy@example.com");
    expect((await post(`/invites/${token}/accept`, {}, member.access)).status).toBe(400);
  });
});