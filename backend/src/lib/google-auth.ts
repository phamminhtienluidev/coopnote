import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../env";

/**
 * Đăng nhập Google cho app desktop.
 *
 * Luồng: app mở trình duyệt (PKCE) → nhận `code` ở loopback → gửi code + code_verifier
 * về đây. Server đổi code lấy `id_token` (client_secret nằm ở ENV, không nhúng vào app)
 * rồi **verify chữ ký** với JWKS của Google. Không bao giờ tin thông tin client tự khai.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function googleJwks(): ReturnType<typeof createRemoteJWKSet> {
  // jose cache key set trong bộ nhớ isolate; rotate key vẫn tự xử lý.
  jwks ??= createRemoteJWKSet(new URL(JWKS_URL));
  return jwks;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
}

export class GoogleAuthError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "GoogleAuthError";
  }
}

export interface GoogleCodeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  nonce: string;
}

export async function exchangeGoogleCode(
  env: Env,
  input: GoogleCodeInput,
): Promise<GoogleIdentity> {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new GoogleAuthError("google_not_configured");

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.codeVerifier,
    }).toString(),
  });

  if (!response.ok) throw new GoogleAuthError(`token_exchange_${response.status}`);

  const body = (await response.json().catch(() => null)) as { id_token?: unknown } | null;
  const idToken = typeof body?.id_token === "string" ? body.id_token : null;
  if (!idToken) throw new GoogleAuthError("no_id_token");

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, googleJwks(), {
      issuer: ISSUERS,
      audience: clientId,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    throw new GoogleAuthError("bad_id_token");
  }

  const sub = typeof payload["sub"] === "string" ? payload["sub"] : null;
  const emailRaw = typeof payload["email"] === "string" ? payload["email"] : null;
  if (!sub || !emailRaw) throw new GoogleAuthError("missing_claims");

  // `nonce` do app sinh ra và gửi kèm khi mở trình duyệt → phải khớp, chặn replay.
  const nonce = typeof payload["nonce"] === "string" ? payload["nonce"] : "";
  if (nonce !== input.nonce) throw new GoogleAuthError("nonce_mismatch");

  const verifiedFlag = payload["email_verified"];
  const emailVerified = verifiedFlag === true || verifiedFlag === "true";
  const name = typeof payload["name"] === "string" ? payload["name"] : null;

  return {
    sub,
    email: emailRaw.trim().toLowerCase(),
    emailVerified,
    displayName: name,
  };
}
