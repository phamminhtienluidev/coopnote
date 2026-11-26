/**
 * Smoke test end-to-end chạy trên backend Node (VPS hoặc máy dev).
 *
 *   npm start                        # cửa sổ 1
 *   npm run smoke                    # cửa sổ 2
 *
 * Kiểm tra: đăng ký → đọc mã trong dev_emails → xác nhận → đăng nhập → /me →
 * tạo team → mời bằng ID tài khoản → người đó thấy thông báo và chấp nhận →
 * refresh → logout → token cũ bị chặn.
 *
 * Không phụ thuộc wrangler/Cloudflare. Không dùng thư viện ngoài.
 */

import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const API = (process.argv[2] ?? process.env.SMOKE_API ?? "http://127.0.0.1:8787").replace(
  /\/+$/,
  "",
);
const DB_PATH = resolve(process.env.COOPNOTE_DB ?? "./data/coopnote.sqlite");
const PASSWORD = "mat-khau-du-dai-123";
const stamp = Date.now().toString(36);

let passed = 0;
function ok(label, extra = "") {
  passed++;
  console.log(`  ✓ ${label}${extra ? ` — ${extra}` : ""}`);
}
function die(label, detail) {
  console.error(`  ✗ ${label}`);
  if (detail !== undefined) console.error("    ", typeof detail === "string" ? detail : JSON.stringify(detail));
  console.error(`\nDỪNG ở bước ${passed + 1}. Server: ${API} · DB: ${DB_PATH}`);
  process.exit(1);
}

async function request(method, path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

function expectStatus(result, expected, label) {
  if (result.status !== expected) {
    die(`${label} (mong đợi HTTP ${expected}, nhận ${result.status})`, result.text.slice(0, 300));
  }
  ok(label, `HTTP ${result.status}`);
  return result.json;
}

/** Đọc mã trong dev_emails — chỉ có khi ENVIRONMENT != production. */
function devCode(email, kind) {
  if (!existsSync(DB_PATH)) die(`không thấy DB tại ${DB_PATH} (đặt COOPNOTE_DB cho đúng)`);
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT body FROM dev_emails WHERE lower(to_email) = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(email.toLowerCase());
    if (!row) {
      die(
        `không có email cho ${email} trong dev_emails`,
        "ENVIRONMENT đang là production? Khi đó mã đi qua EMAIL_WEBHOOK_URL.",
      );
    }
    const pattern = kind === "invite" ? /Mã tham gia:\s*(\S+)/ : /Mã xác nhận của bạn:\s*(\S+)/;
    const match = pattern.exec(String(row.body));
    if (!match?.[1]) die(`email cho ${email} không chứa mã`, row.body);
    return match[1];
  } finally {
    db.close();
  }
}

async function register(email) {
  const res = await request("POST", "/auth/register", {
    email,
    password: PASSWORD,
    displayName: email.split("@")[0],
  });
  expectStatus(res, 202, `đăng ký ${email}`);
  const code = devCode(email, "verify");
  const verified = await request("POST", "/auth/verify", { token: code });
  expectStatus(verified, 200, "xác nhận email");
  // /auth/verify chỉ xác nhận; lấy token phải đăng nhập (giống client thật).
  return login(email);
}

async function login(email) {
  const res = await request("POST", "/auth/login", { email, password: PASSWORD });
  const body = expectStatus(res, 200, `đăng nhập ${email}`);
  if (!body?.accessToken || !body?.refreshToken) die("login không trả token", body);
  return body;
}

console.log(`Smoke test → ${API}`);

const emailA = `smoke-a-${stamp}@example.com`;
const emailB = `smoke-b-${stamp}@example.com`;

const health = await request("GET", "/healthz");
expectStatus(health, 200, "healthz");

// --- Người thứ nhất ---
const sessionA = await register(emailA);

const me = await request("GET", "/me", null, sessionA.accessToken);
const meBody = expectStatus(me, 200, "GET /me");
if (meBody?.email !== emailA) die("GET /me trả sai email", meBody);

const team = await request("POST", "/teams", { name: `Nhom smoke ${stamp}` }, sessionA.accessToken);
const teamBody = expectStatus(team, 201, "tạo team");
const teamId = teamBody?.team?.id ?? teamBody?.id;
if (!teamId) die("tạo team không trả id", teamBody);

const teams = await request("GET", "/teams", null, sessionA.accessToken);
expectStatus(teams, 200, "GET /teams");

// --- Mời người thứ hai (bằng ID tài khoản, thông báo trong app; KHÔNG gửi mail) ---
const sessionB = await register(emailB);
const publicIdB = sessionB.user?.publicId;
if (!publicIdB) die("tài khoản B không có publicId", sessionB);

const lookup = await request("GET", `/users/lookup?publicId=${publicIdB}`, null, sessionA.accessToken);
expectStatus(lookup, 200, "tra ID trước khi mời");

const invite = await request(
  "POST",
  `/teams/${teamId}/invites`,
  { publicId: publicIdB, role: "editor" },
  sessionA.accessToken,
);
expectStatus(invite, 202, "mời bằng ID");

const inbox = await request("GET", "/me/invites", null, sessionB.accessToken);
const inboxBody = expectStatus(inbox, 200, "thông báo trong tài khoản");
const inviteId = inboxBody?.invites?.[0]?.id;
if (!inviteId) die("không thấy lời mời trong tài khoản", inboxBody);

const accept = await request("POST", `/me/invites/${inviteId}/accept`, null, sessionB.accessToken);
expectStatus(accept, 200, "người thứ hai chấp nhận lời mời");

const teamDetail = await request("GET", `/teams/${teamId}`, null, sessionA.accessToken);
const detail = expectStatus(teamDetail, 200, "GET /teams/:id");
const memberCount = detail?.members?.length ?? 0;
if (memberCount !== 2) die(`mong đợi 2 thành viên, nhận ${memberCount}`, detail);
ok("team có đúng 2 thành viên", String(memberCount));

// --- Refresh + logout ---
const refreshed = await request("POST", "/auth/refresh", { refreshToken: sessionB.refreshToken });
const refreshedBody = expectStatus(refreshed, 200, "refresh token");
if (!refreshedBody?.accessToken) die("refresh không trả accessToken", refreshedBody);

const logout = await request("POST", "/auth/logout", null, sessionB.accessToken);
expectStatus(logout, 200, "logout");

const afterLogout = await request("GET", "/me", null, sessionB.accessToken);
expectStatus(afterLogout, 401, "token cũ bị chặn sau logout");

console.log(`\nTẤT CẢ ${passed} BƯỚC PASS — backend Node chạy đúng luồng auth → team → invite.`);
