import { createPrivateKey } from "node:crypto";
import { SignJWT, importPKCS8, jwtVerify } from "jose";
import { nowSec, type Env } from "../env";

/**
 * GitHub App client (M6b).
 *
 * - JWT RS256 ký bằng private key của App (chỉ nằm ở Worker Secret).
 * - Installation token: ≤ 1 giờ, chỉ repo được chỉ định, không lưu DB.
 * - Webhook: xác thực `X-Hub-Signature-256` trước khi xử lý.
 */

const API = "https://api.github.com";
const UA = "coopnote-backend";

export interface Installation {
  id: number;
  account: { login: string; type: string };
  repository_selection: string;
}

export interface MintedToken {
  token: string;
  expires_at: string;
}

export interface CreatedRepo {
  full_name: string;
  default_branch: string;
  private: boolean;
  clone_url: string;
  html_url: string;
}

/** Kiểu khoá mà jose trả về (WebCrypto CryptoKey) — không cần type DOM. */
type SigningKey = Awaited<ReturnType<typeof importPKCS8>>;

/**
 * GitHub phát private key dạng **PKCS#1** (`BEGIN RSA PRIVATE KEY`), còn WebCrypto
 * / `jose.importPKCS8` chỉ nhận **PKCS#8** (`BEGIN PRIVATE KEY`). Không chuyển thì
 * việc ký App JWT ném `"pkcs8" must be PKCS#8 formatted string` → không cấp được
 * token GitHub (đã gặp thật 2026-11-26).
 */
export function privateKeyToPkcs8(pem: string): string {
  if (pem.includes("BEGIN PRIVATE KEY")) return pem;
  return createPrivateKey(pem)
    .export({ type: "pkcs8", format: "pem" })
    .toString();
}

interface KeyCache {
  pem: string;
  key: SigningKey;
}

let keyCache: KeyCache | null = null;

async function appJwt(env: Env): Promise<string> {
  const appId = env.GITHUB_APP_ID;
  const pem = env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !pem) {
    throw new Error("GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY chưa cấu hình");
  }
  if (!keyCache || keyCache.pem !== pem) {
    const key = await importPKCS8(privateKeyToPkcs8(pem), "RS256");
    keyCache = { pem, key };
  }

  const now = nowSec();
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540) // GitHub cho tối đa 10 phút
    .setIssuer(appId)
    .sign(keyCache.key);
}

async function githubFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; token: string; accept?: string },
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      accept: init.accept ?? "application/vnd.github+json",
      authorization: `Bearer ${init.token}`,
      "user-agent": UA,
      "x-github-api-version": "2022-11-28",
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`github ${init.method ?? "GET"} ${path} -> ${response.status}: ${text.slice(0, 200)}`);
  }
  return (await response.json()) as T;
}

export async function getInstallation(env: Env, installationId: string): Promise<Installation> {
  return githubFetch<Installation>(`/app/installations/${installationId}`, {
    token: await appJwt(env),
  });
}

export async function listInstallations(env: Env): Promise<Installation[]> {
  return githubFetch<Installation[]>("/app/installations", { token: await appJwt(env) });
}

/** Mint token cho đúng 1 repo (không cấp quyền cho repo khác). */
export async function mintRepoToken(
  env: Env,
  installationId: string,
  repoName: string,
): Promise<MintedToken> {
  return githubFetch<MintedToken>(`/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    token: await appJwt(env),
    body: {
      repositories: [repoName],
      permissions: { contents: "write", metadata: "read" },
    },
  });
}

/** Tạo repo private trong account/org nơi App được install. */
export async function createRepo(
  env: Env,
  installationId: string,
  account: { login: string; type: string },
  name: string,
  description: string,
): Promise<CreatedRepo> {
  const { token } = await githubFetch<MintedToken>(
    `/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      token: await appJwt(env),
      body: {
        permissions: { administration: "write", contents: "write", metadata: "read" },
      },
    },
  );

  const path = account.type === "Organization" ? `/orgs/${account.login}/repos` : "/user/repos";
  return githubFetch<CreatedRepo>(path, {
    method: "POST",
    token,
    body: {
      name,
      description,
      private: true,
      auto_init: false,
      has_issues: false,
      has_wiki: false,
      has_projects: false,
    },
  });
}

export interface InstallationRepo {
  full_name: string;
  default_branch: string;
  private: boolean;
  clone_url: string;
  html_url: string;
}

/** Liệt kê repo trong installation (dùng để tự dò repo owner vừa tạo). */
export async function listInstallationRepos(
  env: Env,
  installationId: string,
): Promise<InstallationRepo[]> {
  const { token } = await githubFetch<MintedToken>(
    `/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      token: await appJwt(env),
      body: { permissions: { contents: "read", metadata: "read" } },
    },
  );
  const result = await githubFetch<{ repositories?: InstallationRepo[] }>(
    "/installation/repositories?per_page=100",
    { token },
  );
  return result.repositories ?? [];
}

export async function findInstallationRepo(
  env: Env,
  installationId: string,
  name: string,
): Promise<InstallationRepo | null> {
  const repos = await listInstallationRepos(env, installationId);
  return repos.find((repo) => repo.full_name.split("/")[1] === name) ?? null;
}

/** Đọc repo bằng installation token (chỉ thành công nếu repo nằm trong installation). */
export async function getRepo(
  env: Env,
  installationId: string,
  fullName: string,
): Promise<CreatedRepo> {
  const repoName = fullName.split("/")[1] ?? fullName;
  const { token } = await githubFetch<MintedToken>(
    `/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      token: await appJwt(env),
      body: { repositories: [repoName], permissions: { contents: "read", metadata: "read" } },
    },
  );
  return githubFetch<CreatedRepo>(`/repos/${fullName}`, { token });
}

/** Ký state cho luồng install (10 phút) — chống gắn installation lạ vào team. */
export async function signInstallState(secret: string, teamId: string): Promise<string> {
  const now = nowSec();
  return new SignJWT({ team: teamId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .setAudience("github-install")
    .sign(new TextEncoder().encode(secret));
}

/** State cho luồng cài App phục vụ **repo cá nhân** (không gắn team). */
export async function signUserInstallState(secret: string, userId: string): Promise<string> {
  const now = nowSec();
  return new SignJWT({ user: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .setAudience("github-install-user")
    .sign(new TextEncoder().encode(secret));
}

export async function verifyUserInstallState(
  secret: string,
  token: string,
): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      audience: "github-install-user",
    });
    return typeof payload["user"] === "string" ? payload["user"] : null;
  } catch {
    return null;
  }
}

export async function verifyInstallState(secret: string, token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      audience: "github-install",
    });
    return typeof payload["team"] === "string" ? payload["team"] : null;
  } catch {
    return null;
  }
}

/** So sánh HMAC theo thời gian hằng. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | null,
): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const expected = await hmacSha256Hex(secret, body);
  return safeEqual(expected, header.slice("sha256=".length));
}

function slug(value: string, max: number): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
}

/**
 * Tên repo từ tên team + id team. **Deterministic** để link "tạo repo" và bước
 * tự dò repo sau đó luôn khớp nhau (không dùng random).
 */
export function repoNameFor(teamName: string, teamId: string): string {
  const base = slug(teamName, 32);
  const suffix = teamId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 6) || "team";
  return `coopnote-${base || "team"}-${suffix}`;
}

/** Repo cá nhân: tên cố định theo user để link tạo và tự dò khớp nhau. */
export function repoNameForUser(userId: string): string {
  const suffix = userId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) || "notes";
  return `coopnote-notes-${suffix}`;
}
