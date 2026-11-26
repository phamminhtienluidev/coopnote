import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exchangeGoogleCode, GoogleAuthError } from "../src/lib/google-auth";
import { hashPassword, NO_PASSWORD_HASH } from "../src/lib/password";
import { call, env, resetDb } from "./harness";

/**
 * Test luồng Google **không gọi Google thật**: sinh khoá RSA local, ký id_token
 * giống Google, stub `fetch` cho cả token endpoint và JWKS. Nhờ vậy verify chữ ký,
 * issuer, audience, nonce đều được kiểm thật.
 */

const CLIENT_ID = env.GOOGLE_CLIENT_ID ?? "";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
const publicJwk = { ...(await exportJWK(publicKey)), kid: "test-kid", alg: "RS256", use: "sig" };

async function idToken(claims: {
  sub: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  nonce: string;
  audience?: string;
  issuer?: string;
}): Promise<string> {
  return new SignJWT({
    email: claims.email,
    email_verified: claims.emailVerified ?? true,
    ...(claims.name ? { name: claims.name } : {}),
    nonce: claims.nonce,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
    .setSubject(claims.sub)
    .setIssuer(claims.issuer ?? "https://accounts.google.com")
    .setAudience(claims.audience ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

function stubGoogle(token: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === TOKEN_URL) {
        return new Response(JSON.stringify({ id_token: token }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === JWKS_URL) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("unexpected", { status: 500 });
    }),
  );
}

const NONCE = "nonce-abc-123";

async function post(path: string, body: unknown): Promise<Response> {
  return call(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function googleLogin(overrides: Partial<Parameters<typeof idToken>[0]> = {}): Promise<Response> {
  const token = await idToken({
    sub: "google-sub-1",
    email: "g@example.com",
    nonce: NONCE,
    ...overrides,
  });
  stubGoogle(token);
  return post("/auth/google", {
    code: "auth-code",
    codeVerifier: "verifier-0123456789",
    redirectUri: "http://127.0.0.1:49152/callback",
    nonce: NONCE,
  });
}

beforeEach(async () => {
  await resetDb();
  vi.unstubAllGlobals();
});

describe("đăng nhập Google", () => {
  it("tạo user mới, đánh dấu email đã xác nhận, cấp token của mình", async () => {
    const response = await googleLogin({ name: "Người Dùng Google" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string; verified: boolean };
    };
    expect(body.accessToken.length).toBeGreaterThan(20);
    expect(body.refreshToken).toContain(".");
    expect(body.user.email).toBe("g@example.com");
    expect(body.user.verified).toBe(true);

    const row = await env.DB.prepare(
      "SELECT email_verified_at, password_hash, google_sub, display_name FROM users WHERE id = ?",
    )
      .bind(body.user.id)
      .first<{
        email_verified_at: number | null;
        password_hash: string;
        google_sub: string;
        display_name: string | null;
      }>();
    expect(row?.google_sub).toBe("google-sub-1");
    expect(row?.password_hash).toBe(NO_PASSWORD_HASH);
    expect(row?.email_verified_at).not.toBeNull();
    expect(row?.display_name).toBe("Người Dùng Google");
  });

  it("đăng nhập lần hai bằng cùng sub → cùng user, không tạo trùng", async () => {
    const first = (await (await googleLogin()).json()) as { user: { id: string } };
    const second = (await (await googleLogin()).json()) as { user: { id: string } };
    expect(second.user.id).toBe(first.user.id);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("email trùng tài khoản ĐÃ xác nhận → liên kết, giữ mật khẩu cũ", async () => {
    const passwordHash = await hashPassword("mat-khau-cu-123");
    await env.DB.prepare(
      `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
       VALUES ('u-old', 'g@example.com', 1700000000, ?, 'Cũ', 1700000000)`,
    )
      .bind(passwordHash)
      .run();

    const response = await googleLogin();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { id: string } };
    expect(body.user.id).toBe("u-old");

    const row = await env.DB.prepare("SELECT password_hash, google_sub FROM users WHERE id = 'u-old'")
      .first<{ password_hash: string; google_sub: string }>();
    expect(row?.google_sub).toBe("google-sub-1");
    expect(row?.password_hash).toBe(passwordHash);

    // Vẫn đăng nhập bằng mật khẩu được.
    const login = await post("/auth/login", {
      email: "g@example.com",
      password: "mat-khau-cu-123",
    });
    expect(login.status).toBe(200);
  });

  it("email trùng tài khoản CHƯA xác nhận → liên kết và xoá mật khẩu cũ", async () => {
    const passwordHash = await hashPassword("mat-khau-ke-gian");
    await env.DB.prepare(
      `INSERT INTO users (id, email, email_verified_at, password_hash, display_name, created_at)
       VALUES ('u-squat', 'g@example.com', NULL, ?, NULL, 1700000000)`,
    )
      .bind(passwordHash)
      .run();

    const response = await googleLogin();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { id: string } };
    expect(body.user.id).toBe("u-squat");

    const row = await env.DB.prepare(
      "SELECT password_hash, email_verified_at FROM users WHERE id = 'u-squat'",
    ).first<{ password_hash: string; email_verified_at: number | null }>();
    expect(row?.password_hash).toBe(NO_PASSWORD_HASH);
    expect(row?.email_verified_at).not.toBeNull();

    // Mật khẩu của người đăng ký trước không còn dùng được.
    vi.unstubAllGlobals();
    const login = await post("/auth/login", {
      email: "g@example.com",
      password: "mat-khau-ke-gian",
    });
    expect(login.status).toBe(401);
  });

  it("Google báo email chưa xác nhận → 403, không tạo user", async () => {
    const response = await googleLogin({ emailVerified: false });
    expect(response.status).toBe(403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("nonce không khớp → 401", async () => {
    const response = await googleLogin({ nonce: "nonce-khac" });
    expect(response.status).toBe(401);
  });

  it("sai audience (id_token của app khác) → 401", async () => {
    const response = await googleLogin({ audience: "app-khac.apps.googleusercontent.com" });
    expect(response.status).toBe(401);
  });

  it("thiếu cấu hình Google → lỗi rõ ràng, không gọi mạng", async () => {
    await expect(
      exchangeGoogleCode(
        { ...env, GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined },
        { code: "x", codeVerifier: "y", redirectUri: "http://127.0.0.1/cb", nonce: "n" },
      ),
    ).rejects.toBeInstanceOf(GoogleAuthError);
  });
});
