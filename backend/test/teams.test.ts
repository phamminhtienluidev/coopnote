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
  publicId: string;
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
    user: { id: string; publicId: string; email: string };
  };
  expect(body.user.publicId).toMatch(/^[2-9a-hjkmnp-z]{6,12}$/);
  return {
    access: body.accessToken,
    userId: body.user.id,
    publicId: body.user.publicId,
    email: body.user.email,
  };
}

async function createTeam(owner: Session, name = "Nhóm A"): Promise<string> {
  const res = await post("/teams", { name }, owner.access);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function invite(
  teamId: string,
  by: Session,
  publicId: string,
  role: "editor" | "viewer" = "editor",
): Promise<Response> {
  return post(`/teams/${teamId}/invites`, { publicId, role }, by.access);
}

/** Vào team qua đúng luồng thật: thấy lời mời trong tài khoản → accept. */
async function inviteAndAccept(
  teamId: string,
  owner: Session,
  invitee: Session,
  role: "editor" | "viewer" = "editor",
): Promise<void> {
  expect((await invite(teamId, owner, invitee.publicId, role)).status).toBe(202);
  const list = (await (await get("/me/invites", invitee.access)).json()) as {
    invites: { id: string; teamName: string }[];
  };
  const pending = list.invites.find((row) => row.teamName.length > 0);
  expect(pending).toBeDefined();
  const accepted = await post(`/me/invites/${pending?.id}/accept`, {}, invitee.access);
  expect(accepted.status).toBe(200);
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

describe("mời bằng ID tài khoản", () => {
  it("mời → người được mời thấy trong tài khoản → accept → thành 2 thành viên", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);

    // Xoá hộp thư dev (mã xác nhận email lúc đăng ký) để kiểm mời KHÔNG gửi mail.
    await env.DB.prepare("DELETE FROM dev_emails").run();
    expect((await invite(teamId, owner, member.publicId, "editor")).status).toBe(202);

    const inbox = await get("/me/invites", member.access);
    expect(inbox.status).toBe(200);
    const pending = (await inbox.json()) as {
      invites: { id: string; teamId: string; teamName: string; role: string; invitedBy: { publicId: string } }[];
    };
    expect(pending.invites).toHaveLength(1);
    expect(pending.invites[0]?.teamId).toBe(teamId);
    expect(pending.invites[0]?.role).toBe("editor");
    expect(pending.invites[0]?.invitedBy.publicId).toBe(owner.publicId);
    // Không gửi email nào.
    const mails = await env.DB.prepare("SELECT COUNT(*) AS n FROM dev_emails").first<{ n: number }>();
    expect(mails?.n).toBe(0);

    const accepted = await post(`/me/invites/${pending.invites[0]?.id}/accept`, {}, member.access);
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as { teamId: string }).teamId).toBe(teamId);

    const detail = (await (await get(`/teams/${teamId}`, owner.access)).json()) as {
      members: { publicId: string; role: string }[];
    };
    expect(detail.members).toHaveLength(2);
    expect(detail.members.map((m) => m.publicId)).toContain(member.publicId);

    // Lời mời đã dùng → biến khỏi hộp thư và không accept lại được.
    expect(
      ((await (await get("/me/invites", member.access)).json()) as { invites: unknown[] }).invites,
    ).toHaveLength(0);
    expect((await post(`/me/invites/${pending.invites[0]?.id}/accept`, {}, member.access)).status).toBe(400);
  });

  it("ID không tồn tại → 404; mời chính mình → 400; đã là thành viên → 409", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);

    expect(((await (await invite(teamId, owner, "zzzzzzzz")).json()) as { error: string }).error).toBe(
      "user_not_found",
    );
    expect(((await (await invite(teamId, owner, owner.publicId)).json()) as { error: string }).error).toBe(
      "cannot_invite_self",
    );

    await inviteAndAccept(teamId, owner, member);
    expect(((await (await invite(teamId, owner, member.publicId)).json()) as { error: string }).error).toBe(
      "already_member",
    );
  });

  it("viewer không mời được; không mời được với vai trò owner", async () => {
    const owner = await signup("owner@example.com");
    const viewer = await signup("viewer@example.com");
    const other = await signup("other@example.com");
    const teamId = await createTeam(owner);
    await inviteAndAccept(teamId, owner, viewer, "viewer");

    expect((await invite(teamId, viewer, other.publicId)).status).toBe(403);
    expect(
      (await post(`/teams/${teamId}/invites`, { publicId: other.publicId, role: "owner" }, owner.access))
        .status,
    ).toBe(400);
  });

  it("lời mời hết hạn không accept được", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, member.publicId);

    const row = await env.DB.prepare(
      "SELECT id FROM invites WHERE team_id = ? AND invitee_id = ?",
    )
      .bind(teamId, member.userId)
      .first<{ id: string }>();
    await env.DB.prepare("UPDATE invites SET expires_at = ? WHERE id = ?")
      .bind(1, row?.id)
      .run();

    expect((await post(`/me/invites/${row?.id}/accept`, {}, member.access)).status).toBe(400);
    expect(((await (await get("/me/invites", member.access)).json()) as { invites: unknown[] }).invites).toHaveLength(0);
  });

  it("mời lại cùng người chỉ giữ 1 lời mời và cập nhật vai trò", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);

    expect((await invite(teamId, owner, member.publicId, "editor")).status).toBe(202);
    expect((await invite(teamId, owner, member.publicId, "viewer")).status).toBe(202);

    const list = (await (await get(`/teams/${teamId}/invites`, owner.access)).json()) as {
      invites: { publicId: string; role: string }[];
    };
    expect(list.invites).toHaveLength(1);
    expect(list.invites[0]?.role).toBe("viewer");
  });

  it("từ chối lời mời → biến khỏi hộp thư, owner mời lại được", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, member.publicId);

    const pending = (await (await get("/me/invites", member.access)).json()) as {
      invites: { id: string }[];
    };
    expect((await post(`/me/invites/${pending.invites[0]?.id}/decline`, {}, member.access)).status).toBe(200);
    expect(((await (await get("/me/invites", member.access)).json()) as { invites: unknown[] }).invites).toHaveLength(0);

    expect((await invite(teamId, owner, member.publicId)).status).toBe(202);
  });

  it("owner huỷ lời mời → người kia không còn thấy", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");
    const teamId = await createTeam(owner);
    await invite(teamId, owner, member.publicId);

    const list = (await (await get(`/teams/${teamId}/invites`, owner.access)).json()) as {
      invites: { id: string }[];
    };
    expect((await remove(`/teams/${teamId}/invites/${list.invites[0]?.id}`, owner.access)).status).toBe(200);
    expect(((await (await get("/me/invites", member.access)).json()) as { invites: unknown[] }).invites).toHaveLength(0);
  });

  it("chặn khi đã có 50 lời mời chờ", async () => {
    const owner = await signup("owner@example.com");
    const teamId = await createTeam(owner);

    for (let i = 0; i < 50; i += 1) {
      const id = `bulk-${i}`;
      await env.DB.prepare(
        `INSERT INTO users (id, public_id, email, email_verified_at, password_hash, display_name, created_at)
         VALUES (?, ?, ?, 1, '!google', NULL, 1)`,
      )
        .bind(id, `bulk${String(i).padStart(4, "0")}`, `${id}@example.com`)
        .run();
      await env.DB.prepare(
        `INSERT INTO invites (id, team_id, invitee_id, role, invited_by, expires_at, created_at)
         VALUES (?, ?, ?, 'viewer', ?, ?, 1)`,
      )
        .bind(`invite-${i}`, teamId, id, owner.userId, 9_999_999_999)
        .run();
    }

    const extra = await signup("extra@example.com");
    const res = await invite(teamId, owner, extra.publicId);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("too_many_pending_invites");
  });

  it("tra ID trước khi mời: có tên, không lộ email; ID lạ → 404", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("member@example.com");

    const found = await get(`/users/lookup?publicId=${member.publicId}`, owner.access);
    expect(found.status).toBe(200);
    const body = (await found.json()) as Record<string, unknown>;
    expect(body["publicId"]).toBe(member.publicId);
    expect(JSON.stringify(body)).not.toContain(member.email);

    expect((await get("/users/lookup?publicId=zzzzzzzz", owner.access)).status).toBe(404);
  });
});

describe("quyền và vòng đời thành viên", () => {
  it("người ngoài không xem được team (404, không lộ tồn tại)", async () => {
    const owner = await signup("owner@example.com");
    const outsider = await signup("outsider@example.com");
    const teamId = await createTeam(owner);
    expect((await get(`/teams/${teamId}`, outsider.access)).status).toBe(404);
  });

  it("owner xoá member → member mất quyền", async () => {
    const owner = await signup("owner@example.com");
    const member = await signup("bi-xoa@example.com");
    const teamId = await createTeam(owner);
    await inviteAndAccept(teamId, owner, member);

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
    const next = await signup("moi@example.com");
    const teamId = await createTeam(owner);
    await inviteAndAccept(teamId, owner, next, "editor");

    const res = await post(`/teams/${teamId}/owner`, { userId: next.userId }, owner.access);
    expect(res.status).toBe(200);

    const detail = (await (await get(`/teams/${teamId}`, next.access)).json()) as {
      ownerId: string;
      role: string;
      members: { userId: string; role: string }[];
    };
    expect(detail.ownerId).toBe(next.userId);
    expect(detail.role).toBe("owner");
    expect(detail.members.find((m) => m.userId === owner.userId)?.role).toBe("editor");

    // Owner cũ không xoá được owner mới (phải chuyển owner trước).
    expect((await remove(`/teams/${teamId}/members/${next.userId}`, owner.access)).status).toBe(400);
  });
});
