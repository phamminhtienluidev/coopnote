/**
 * Cập nhật GitHub App của coopnote: webhook URL + đăng ký event `push`.
 *
 *   node scripts/configure-github-app.mjs --dry-run
 *   node scripts/configure-github-app.mjs --hook-url https://abc.trycloudflare.com/github/webhook
 *
 * Vì sao cần: kênh thông báo push (ADR-024) cần GitHub gọi được vào backend và App
 * phải đăng ký event `push`.
 *
 * Script chỉ đọc `.secrets/github-app.json` + `.secrets/github-app.pem` (đã gitignore),
 * không in secret, không ghi file.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const meta = JSON.parse(readFileSync(`${ROOT}/.secrets/github-app.json`, "utf8"));
const pem = readFileSync(`${ROOT}/.secrets/github-app.pem`, "utf8");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const hookUrl = (() => {
  const index = args.indexOf("--hook-url");
  return index >= 0 ? args[index + 1] : null;
})();

function fail(message) {
  console.error(`lỗi: ${message}`);
  process.exit(1);
}

if (!dryRun && !hookUrl) {
  fail("cần --hook-url https://<host>/github/webhook (hoặc --dry-run)");
}
if (hookUrl) {
  if (!hookUrl.startsWith("https://")) fail("webhook URL phải là https://");
  if (!hookUrl.endsWith("/github/webhook")) {
    console.warn("cảnh báo: URL không kết thúc bằng /github/webhook — backend sẽ không nhận được.");
  }
}

function appJwt() {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", typ: "JWT" });
  const body = b64({ iat: now - 60, exp: now + 540, iss: String(meta.id) });
  const data = `${head}.${body}`;
  const sig = createSign("RSA-SHA256").update(data).sign(pem).toString("base64url");
  return `${data}.${sig}`;
}

async function api(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${appJwt()}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    fail(`${method} ${path} → ${response.status}: ${text.slice(0, 300)}`);
  }
  return json;
}

const app = await api("GET", "/app");
const hook = await api("GET", "/app/hook/config");

const events = Array.isArray(app.events) ? app.events : [];
const needsPush = !events.includes("push");
const needsUrl = hookUrl ? hook.url !== hookUrl : false;

console.log(`App: ${app.slug} (#${app.id})`);
console.log(`  events hiện tại : ${JSON.stringify(events)}${needsPush ? "  → sẽ thêm \"push\"" : "  (đã có push)"}`);
console.log(`  webhook hiện tại: ${hook.url ?? "(trống)"}${needsUrl ? `  → đổi thành ${hookUrl}` : ""}`);
console.log(`  secret webhook  : ${hook.secret ? "đã đặt" : "CHƯA ĐẶT (backend sẽ từ chối chữ ký)"}`);

if (dryRun) {
  console.log("\n--dry-run: không thay đổi gì.");
  process.exit(0);
}

if (needsUrl) {
  await api("PATCH", "/app/hook/config", {
    url: hookUrl,
    content_type: "json",
    insecure_ssl: "0",
  });
  console.log("\n✓ đã đổi webhook URL");
}

if (needsPush) {
  // GitHub KHÔNG còn endpoint sửa event của App (PATCH /app → 404, đã kiểm 2026-11-26).
  // Chỉ bật được trong UI hoặc bằng cách tạo App mới qua manifest.
  console.log("\n⚠ chưa bật được event `push` bằng API (GitHub trả 404 cho PATCH /app).");
  console.log("  Bật thủ công 2 bước:");
  console.log(`  1. Mở https://github.com/settings/apps/${meta.slug}`);
  console.log("  2. Permissions & events → Subscribe to events → tick \"Push\" → Save");
}

const after = await api("GET", "/app");
const afterHook = await api("GET", "/app/hook/config");
console.log("\nSau khi cập nhật:");
console.log(`  events          : ${JSON.stringify(after.events)}`);
console.log(`  webhook         : ${afterHook.url}`);
console.log("\nKiểm tra tiếp: GitHub App → Advanced → Recent Deliveries phải thấy `ping`/`push` với 202.");
console.log("Backend phải đang chạy và GITHUB_WEBHOOK_SECRET khớp secret ở trên.");
