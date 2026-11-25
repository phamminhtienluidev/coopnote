import { beforeEach, describe, expect, it } from "vitest";
import { call, env, resetDb } from "./harness";

const PASSWORD = "mat-khau-du-dai-123";

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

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
  return call(path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

async function lastMailToken(to: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT body FROM dev_emails WHERE to_email = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
  )
    .bind(to)
    .first<{ body: string }>();
  const match = row?.body.match(/:\s*([A-Za-z0-9_-]{16,})/);
  if (!match?.[1]) throw new Error(`không tìm thấy token trong mail cho ${to}`);
  return match[1];
}

async function mailCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM dev_emails").first<{ n: number }>();
  return row?.n ?? 0;
}

async function registerAndVerify(email: string): Promise<void> {
  const res = await post("/auth/register", { email, password: PASSWORD });
  expect(res.status).toBe(202);
  const token = await lastMailToken(email);
  const verified = await post("/auth/verify", { token });
  expect(verified.status).toBe(200);
}

async function login(email: string, password = PASSWORD): Promise<Tokens> {
  const res = await post("/auth/login", { email, password, deviceName: "test" });
  expect(res.status).toBe(200);
  return (await res.json()) as Tokens;
}

beforeEach(async () => {
  await resetDb();
});

describe("đăng ký + verify", () => {
  it("đăng ký tạo user chưa verify và gửi đúng 1 email", async () => {
    const res = await post("/auth/register", { email: "A@Example.com ", password: PASSWORD });
    expect(res.status).toBe(202);
    expect(await mailCount()).toBe(1);

    const user = await env.DB.prepare("SELECT email, email_verified_at FROM users").first<{
      email: string;
      email_verified_at: number | null;
    }>();
    expect(user?.email).toBe("a@example.com");
    expect(user?.email_verified_at).toBeNull();
  });

  it("verify token một lần, dùng lại bị từ chối", async () => {
    await post("/auth/register", { email: "v@example.com", password: PASSWORD });
    const token = await lastMailToken("v@example.com");

    expect((await post("/auth/verify", { token })).status).toBe(200);
    expect((await post("/auth/verify", { token })).status).toBe(400);
  });

  it("mật khẩu lưu dạng argon2id, không phải plaintext", async () => {
    await post("/auth/register", { email: "h@example.com", password: PASSWORD });
    const row = await env.DB.prepare("SELECT password_hash FROM users").first<{
      password_hash: string;
    }>();
    expect(row?.password_hash.startsWith("$argon2id$")).toBe(true);
    expect(row?.password_hash).not.toContain(PASSWORD);
  });

  it("đăng ký trùng email không tạo user thứ hai và không tiết lộ", async () => {
    await post("/auth/register", { email: "dup@example.com", password: PASSWORD });
    const again = await post("/auth/register", { email: "dup@example.com", password: PASSWORD });
    expect(again.status).toBe(202);
    expect((await again.json()) as unknown).toEqual({ status: "pending_verification" });

    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("email/mật khẩu không hợp lệ bị chặn", async () => {
    expect((await post("/auth/register", { email: "khong-phai-email", password: PASSWORD })).status).toBe(
      400,
    );
    expect((await post("/auth/register", { email: "x@example.com", password: "ngan" })).status).toBe(
      400,
    );
  });
});

describe("đăng nhập", () => {
  it("cho phép dùng app khi chưa verify (B2), /me trả verified=false", async () => {
    await post("/auth/register", { email: "unverified@example.com", password: PASSWORD });
    const tokens = await login("unverified@example.com");

    const me = await get("/me", tokens.accessToken);
    expect(me.status).toBe(200);
    expect(((await me.json()) as { verified: boolean }).verified).toBe(false);
  });

  it("email không tồn tại và mật khẩu sai trả cùng status + body", async () => {
    await registerAndVerify("real@example.com");

    const wrongPassword = await post("/auth/login", {
      email: "real@example.com",
      password: "sai-mat-khau-123",
    });
    const unknownEmail = await post("/auth/login", {
      email: "khong-ton-tai@example.com",
      password: "sai-mat-khau-123",
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(await wrongPassword.json()).toEqual(await unknownEmail.json());
  });

  it("sai mật khẩu quá 10 lần bị rate limit", async () => {
    await registerAndVerify("limit@example.com");

    let last = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await post("/auth/login", {
        email: "limit@example.com",
        password: "sai-mat-khau-123",
      });
      last = res.status;
    }
    expect(last).toBe(429);
  });
});

describe("refresh token", () => {
  it("rotate mỗi lần dùng", async () => {
    await registerAndVerify("r@example.com");
    const first = await login("r@example.com");

    const rotated = await post("/auth/refresh", { refreshToken: first.refreshToken });
    expect(rotated.status).toBe(200);
    const next = (await rotated.json()) as Tokens;
    expect(next.refreshToken).not.toBe(first.refreshToken);
    expect(next.accessToken.length).toBeGreaterThan(20);
  });

  it("dùng lại token cũ → thu hồi cả họ phiên", async () => {
    await registerAndVerify("reuse@example.com");
    const first = await login("reuse@example.com");
    const rotated = (await (
      await post("/auth/refresh", { refreshToken: first.refreshToken })
    ).json()) as Tokens;

    const reuse = await post("/auth/refresh", { refreshToken: first.refreshToken });
    expect(reuse.status).toBe(401);
    expect(((await reuse.json()) as { error: string }).error).toBe("token_reuse");

    // Token mới cũng chết vì cùng family_id.
    const afterRevoke = await post("/auth/refresh", { refreshToken: rotated.refreshToken });
    expect(afterRevoke.status).toBe(401);
  });
});

describe("quên + đặt lại mật khẩu", () => {
  it("forgot luôn 202 và không gửi mail cho email lạ", async () => {
    const res = await post("/auth/password/forgot", { email: "khong-ton-tai@example.com" });
    expect(res.status).toBe(202);
    expect(await mailCount()).toBe(0);
  });

  it("reset đổi mật khẩu và thu hồi mọi session cũ", async () => {
    await registerAndVerify("reset@example.com");
    const old = await login("reset@example.com");

    await post("/auth/password/forgot", { email: "reset@example.com" });
    const token = await lastMailToken("reset@example.com");
    const reset = await post("/auth/password/reset", {
      token,
      password: "mat-khau-moi-456",
    });
    expect(reset.status).toBe(200);

    // Session cũ bị thu hồi.
    expect((await get("/me", old.accessToken)).status).toBe(401);
    // Mật khẩu cũ không dùng được, mật khẩu mới dùng được.
    const oldLogin = await post("/auth/login", { email: "reset@example.com", password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    await login("reset@example.com", "mat-khau-moi-456");
  });

  it("token reset dùng một lần", async () => {
    await registerAndVerify("once@example.com");
    await post("/auth/password/forgot", { email: "once@example.com" });
    const token = await lastMailToken("once@example.com");

    expect(
      (await post("/auth/password/reset", { token, password: "mat-khau-moi-456" })).status,
    ).toBe(200);
    expect(
      (await post("/auth/password/reset", { token, password: "mat-khau-moi-789" })).status,
    ).toBe(400);
  });
});

describe("phiên và thiết bị", () => {
  it("logout thu hồi access token hiện tại", async () => {
    await registerAndVerify("out@example.com");
    const tokens = await login("out@example.com");

    expect((await post("/auth/logout", {}, tokens.accessToken)).status).toBe(200);
    expect((await get("/me", tokens.accessToken)).status).toBe(401);
  });

  it("/me/devices liệt kê 2 thiết bị, đúng 1 là current", async () => {
    await registerAndVerify("dev@example.com");
    await login("dev@example.com");
    const second = await login("dev@example.com");

    const res = await get("/me/devices", second.accessToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      devices: { id: string; current: boolean }[];
    };
    expect(body.devices).toHaveLength(2);
    expect(body.devices.filter((d) => d.current)).toHaveLength(1);
  });

  it("không có token thì /me trả 401", async () => {
    expect((await get("/me")).status).toBe(401);
    expect((await get("/me", "khong-phai-jwt")).status).toBe(401);
  });
});
