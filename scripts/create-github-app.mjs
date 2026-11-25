#!/usr/bin/env node
/**
 * Tạo GitHub App cho coopnote bằng **manifest flow**.
 *
 * GitHub KHÔNG cho tạo App bằng `gh`/token: bắt buộc một phiên browser của bạn.
 * Script này làm mọi phần còn lại: dựng manifest, mở trang tạo App, bắt callback
 * và tự đổi `code` → App ID + private key.
 *
 * Cách dùng:
 *   node scripts/create-github-app.mjs
 *   node scripts/create-github-app.mjs --name coopnote-dev --webhook https://api.example.com/github/webhook
 *   node scripts/create-github-app.mjs --print-manifest   # chỉ in JSON để dán vào UI GitHub
 *
 * Kết quả: .secrets/github-app.json + .secrets/github-app.pem  (đã gitignore)
 */

import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exec } from "node:child_process";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const PORT = Number(flag("port", "8788"));
const NAME = flag("name", `coopnote-${randomBytes(3).toString("hex")}`);
const WEBHOOK = flag("webhook", "");
const HOME_URL = flag("url", "https://github.com");

const manifest = {
  name: NAME,
  url: HOME_URL,
  hook_attributes: {
    // Chưa deploy backend thì để webhook tắt; bật lại sau khi có URL thật.
    url: WEBHOOK || "https://example.invalid/coopnote-webhook",
    active: Boolean(WEBHOOK),
  },
  redirect_url: `http://127.0.0.1:${PORT}/callback`,
  public: false,
  default_permissions: {
    metadata: "read",
    contents: "write",
    administration: "write",
  },
  // `installation` / `installation_repositories` KHÔNG khai ở đây: GitHub luôn tự
  // gửi 2 event đó cho webhook của App, khai vào manifest sẽ bị từ chối.
  default_events: [],
};

if (has("print-manifest")) {
  console.log(JSON.stringify(manifest, null, 2));
  process.exit(0);
}

const state = randomBytes(16).toString("hex");
const openBrowser = (url) => {
  const command =
    process.platform === "win32"
      ? `start "" "${url}"`
      : process.platform === "darwin"
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(command, () => {});
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/") {
    // Trang trung gian: form POST manifest lên GitHub (GitHub yêu cầu POST từ browser).
    const action = `https://github.com/settings/apps/new?state=${state}`;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8">
      <title>coopnote — tạo GitHub App</title>
      <body style="font-family:system-ui;max-width:640px;margin:60px auto;line-height:1.6">
      <h1 style="font-size:20px">Tạo GitHub App cho coopnote</h1>
      <p>Bấm nút bên dưới, GitHub sẽ mở trang xác nhận. Kiểm tra tên <b>${NAME}</b>
      rồi bấm <b>Create GitHub App</b>.</p>
      <p style="color:#666;font-size:13px">Quyền xin cấp: metadata (read),
      contents (write), administration (write). Không cấp quyền cho repo khác.</p>
      <form method="post" action="${action}">
        <input type="hidden" name="manifest" value='${JSON.stringify(manifest).replace(/'/g, "&#39;")}'>
        <button style="font-size:15px;padding:10px 18px;cursor:pointer">Tạo GitHub App</button>
      </form>
      </body>`);
    return;
  }

  if (url.pathname === "/callback") {
    const code = url.searchParams.get("code");
    const returnedState = url.searchParams.get("state");
    if (!code || returnedState !== state) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("state không khớp hoặc thiếu code — đóng tab và chạy lại script.");
      return;
    }

    try {
      const response = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
        method: "POST",
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "coopnote-setup",
        },
      });
      if (!response.ok) {
        throw new Error(`GitHub trả ${response.status}: ${await response.text()}`);
      }
      const app = await response.json();
      const dir = join(process.cwd(), ".secrets");
      mkdirSync(dir, { recursive: true });

      writeFileSync(
        join(dir, "github-app.json"),
        JSON.stringify(
          {
            id: app.id,
            slug: app.slug,
            clientId: app.client_id,
            clientSecret: app.client_secret,
            webhookSecret: app.webhook_secret,
            htmlUrl: app.html_url,
            name: app.name,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
      writeFileSync(join(dir, "github-app.pem"), app.pem, { mode: 0o600 });

      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8">
        <body style="font-family:system-ui;max-width:640px;margin:60px auto;line-height:1.6">
        <h1 style="font-size:20px">Xong ✓</h1>
        <p>App ID: <code>${app.id}</code> · slug <code>${app.slug}</code></p>
        <p>Đã lưu <code>.secrets/github-app.json</code> và <code>.secrets/github-app.pem</code>.</p>
        <p>Quay lại terminal để set secret cho backend. Có thể đóng tab này.</p>
        </body>`);

      console.log("\n✓ Tạo GitHub App thành công");
      console.log(`  App ID      : ${app.id}`);
      console.log(`  Slug        : ${app.slug}`);
      console.log("  Đã lưu      : .secrets/github-app.json, .secrets/github-app.pem\n");
      console.log("Bước tiếp theo (trong backend/):");
      console.log(`  npx wrangler secret put GITHUB_APP_ID            # ${app.id}`);
      console.log("  npx wrangler secret put GITHUB_APP_PRIVATE_KEY   # dán nội dung github-app.pem");
      console.log("  npx wrangler secret put GITHUB_WEBHOOK_SECRET    # webhookSecret trong github-app.json");
      console.log("\nSau khi deploy, đặt Webhook URL của App = https://<worker>/github/webhook");
      console.log("(Dashboard → App → General → Webhook URL, bật Active)");
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(`Đổi code thất bại: ${error.message}`);
      console.error("Đổi code thất bại:", error.message);
    } finally {
      setTimeout(() => {
        server.close();
        process.exit(0);
      }, 1500);
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log("Mở trang tạo App (đang tự mở browser):");
  console.log(`  ${url}\n`);
  console.log("Nếu browser không mở, dán URL trên vào Chrome/Edge.");
  console.log("Lưu ý: bạn phải đang đăng nhập GitHub ở browser đó.\n");
  openBrowser(url);
});
