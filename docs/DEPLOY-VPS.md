# Deploy backend trên VPS / máy dev (Node + SQLite)

Ngày: 2026-11-26 · Trạng thái: **đã chạy thật trên Windows + Node 24.19**

Đây là đường chạy backend **không cần Cloudflare**: cùng một app Hono, cùng route, cùng
middleware — chỉ khác entrypoint (`src/server.ts` thay cho `src/index.ts`) và tầng DB
(`src/db/sqlite.ts` giả lập API D1 trên SQLite thật).

## 0. Đã kiểm chứng đến đâu

| Việc | Kết quả |
|---|---|
| `npm run build:node` → `dist/server.mjs` (465 KB, gồm cả dependency) | ✅ |
| Boot, tự chạy 4 migration, `/healthz` | ✅ |
| `npm run smoke` — 18 bước: đăng ký → xác nhận → đăng nhập → `/me` → tạo team → mời → chấp nhận → refresh → logout → token cũ bị chặn | ✅ **18/18** |
| `npm run backup` (`VACUUM INTO`) rồi mở bản backup | ✅ đọc được dữ liệu |
| `npm test` trên adapter production (transaction thật + foreign key bật) | ✅ **66/66** |
| systemd + Caddy trên Ubuntu | ⬜ **chưa chạy trong repo này** — lệnh bên dưới là cấu hình chuẩn, cần kiểm lại khi có VPS |

## 1. Vì sao cần đường này

Lý do quyết định: **`hash-wasm` không chạy được trên Workers** — Workers cấm compile WASM từ
bytes lúc chạy, nên auth trả 1101 kể cả gói Paid. Ngoài ra Workers Free chỉ cho **10 ms
CPU/request** trong khi Argon2id 19 MiB/2 vòng cần **55–60 ms** (xem ADR-022).
Node không có cả hai rào cản đó.

## 2. Chạy trên chính máy dev (cách nhanh nhất để test thật)

Yêu cầu: **Node ≥ 24** (dùng `node:sqlite`).

```powershell
cd D:\coopnote\backend
npm ci
npm run build:node

$env:AUTH_SECRET = (node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))")
$env:COOPNOTE_DB = "D:\coopnote-data\coopnote.sqlite"
$env:ENVIRONMENT = "development"     # mã xác nhận ghi vào bảng dev_emails, không gửi mail thật
npm start
```

Cửa sổ khác:

```powershell
cd D:\coopnote\backend
$env:COOPNOTE_DB = "D:\coopnote-data\coopnote.sqlite"
npm run smoke                       # 18 bước, phải in "TẤT CẢ 18 BƯỚC PASS"
```

Lấy mã xác nhận / mã mời:

```powershell
npm run dev:code -- ban@example.com
```

Trỏ app desktop vào backend:

```powershell
$env:COOPNOTE_API_URL = "http://127.0.0.1:8787"
```

Hoặc **không cần biến môi trường**: mở app → biểu tượng ⚙ (góc trên phải) → nhập
`http://127.0.0.1:8787` → **Lưu và kết nối**. Địa chỉ được lưu ở
`%APPDATA%\app.coopnote.desktop\settings.json` và dùng cho các lần mở sau.

> Thứ tự ưu tiên: `COOPNOTE_API_URL` (nếu có) **thắng** cấu hình trong app — khi biến môi trường
> đang đặt, ô nhập bị khoá và app nói rõ lý do. Đổi server sẽ xoá token cũ (token thuộc server cũ),
> không đụng tới ghi chú.

> `ENVIRONMENT=development` là **bắt buộc** nếu chưa có webhook email — nếu không, server vẫn
> chạy nhưng mã xác nhận sẽ không đi đâu cả (production đòi `EMAIL_WEBHOOK_URL`, server
> từ chối khởi động nếu thiếu).

## 3. Biến môi trường

| Biến | Mặc định | Ghi chú |
|---|---|---|
| `AUTH_SECRET` | — | **bắt buộc**, ≥ 32 ký tự; server thoát nếu thiếu |
| `COOPNOTE_DB` | `./data/coopnote.sqlite` | file SQLite; thư mục tự tạo |
| `MIGRATIONS_DIR` | `./migrations` | phải chạy lệnh từ thư mục `backend/` |
| `HOST` | `127.0.0.1` | `0.0.0.0` nếu máy khác trong LAN cần truy cập |
| `PORT` | `8787` | |
| `ENVIRONMENT` | `development` | `production` ⇒ bắt buộc `EMAIL_WEBHOOK_URL` |
| `EMAIL_WEBHOOK_URL` / `_TOKEN` | — | webhook JSON `{to,subject,text}` |
| `ACCESS_TTL_SECONDS` | `900` | |
| `REFRESH_TTL_SECONDS` | `2592000` | 30 ngày |
| `GITHUB_APP_ID` / `_PRIVATE_KEY` / `_SLUG` / `_WEBHOOK_SECRET` | — | chỉ cần khi dùng GitHub |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | đăng nhập Google; secret chỉ ở server |
| `APP_DEEP_LINK` | `coopnote://github/ok` | |

## 4. Ubuntu VPS (khi có máy thật)

### 4.1 Chuẩn bị

```bash
sudo adduser --system --group --home /opt/coopnote coopnote
sudo -u coopnote mkdir -p /opt/coopnote/backend
# copy từ máy build: dist/server.mjs và migrations/
sudo -u coopnote mkdir -p /var/lib/coopnote
```

Không cần `node_modules` trên server: `dist/server.mjs` đã bundle toàn bộ dependency.
Chỉ cần binary `node` (≥ 24) trên máy.

### 4.2 Env file

```bash
sudo install -m 600 -o coopnote -g coopnote /dev/null /etc/coopnote.env
sudo -u coopnote tee /etc/coopnote.env > /dev/null <<'EOF'
AUTH_SECRET=<chuỗi ngẫu nhiên 48 byte>
COOPNOTE_DB=/var/lib/coopnote/coopnote.sqlite
ENVIRONMENT=production
EMAIL_WEBHOOK_URL=https://mail.example.com/send
EMAIL_WEBHOOK_TOKEN=<token>
EOF
```

### 4.3 systemd

```ini
# /etc/systemd/system/coopnote.service
[Unit]
Description=coopnote api
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=coopnote
Group=coopnote
WorkingDirectory=/opt/coopnote/backend
EnvironmentFile=/etc/coopnote.env
ExecStart=/usr/bin/node /opt/coopnote/backend/dist/server.mjs
Restart=on-failure
RestartSec=2
# Ghi cứng: chỉ nghe localhost, TLS do Caddy lo.
Environment=HOST=127.0.0.1
Environment=PORT=8787
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now coopnote
sudo systemctl status coopnote --no-pager
curl -s http://127.0.0.1:8787/healthz
```

### 4.4 TLS bằng Caddy

```caddyfile
# /etc/caddy/Caddyfile
api.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

```bash
sudo systemctl reload caddy
curl -s https://api.example.com/healthz
```

Firewall: chỉ mở 80/443, **không** mở 8787.

```bash
sudo ufw allow 80,443/tcp
```

### 4.5 Backup

```bash
# /etc/cron.d/coopnote-backup
17 3 * * * coopnote cd /opt/coopnote/backend && COOPNOTE_DB=/var/lib/coopnote/coopnote.sqlite /usr/bin/node scripts/backup.mjs /var/backups/coopnote
```

`VACUUM INTO` tạo bản nhất quán **khi server đang chạy** — không copy file `.sqlite` trần
(với WAL, copy trần có thể ra bản thiếu dữ liệu).

### 4.6 Nâng cấp / rollback

```bash
sudo cp /opt/coopnote/backend/dist/server.mjs /opt/coopnote/backend/dist/server.mjs.bak
# copy bản mới vào dist/
sudo systemctl restart coopnote
# hỏng thì: cp server.mjs.bak server.mjs && systemctl restart coopnote
```

Migration chạy tự động lúc khởi động và **có bảng theo dõi** (`schema_migrations`) nên
không chạy lại file cũ (quan trọng: `0004` drop bảng).

## 5. Nhiều thiết bị

| Cách | Việc phải làm | Lưu ý |
|---|---|---|
| Cùng máy | `COOPNOTE_API_URL=http://127.0.0.1:8787` | mặc định |
| Cùng LAN | `HOST=0.0.0.0`, client dùng `http://192.168.x.y:8787` | **plain HTTP** → mật khẩu đi không mã hoá; chỉ dùng trong mạng tin cậy |
| Qua Internet | Caddy + domain như mục 4.4 | cách duy nhất nên dùng thật |

GitHub App webhook cần URL **HTTPS công khai** (`/github/webhook`). Không có thì webhook
không chạy — chỉ mất phần tự ngắt repo khi repo bị xoá/gỡ App; cài App và bind repo vẫn
hoạt động bình thường.

## 6. Giới hạn đã biết

- **Một process, một file DB.** Đừng chạy 2 instance cùng `COOPNOTE_DB` — SQLite ghi tuần tự,
  hai process sẽ đánh nhau qua lock.
- `batch()` là transaction thật; foreign key được bật (`PRAGMA foreign_keys = ON`) giống D1.
- `hash-wasm` chặn event loop ~55 ms mỗi lần hash → 20 người đăng nhập cùng lúc sẽ xếp hàng
  ~1 s. Với team nhỏ là ổn; đông hơn thì tách luồng hash.
- Không có replica/HA. Server chết ⇒ không đăng nhập được, nhưng **note vẫn nằm trên máy
  người dùng** (DB backend không chứa nội dung note) — đúng thiết kế ADR-021.
- SQLite + `node:sqlite` cần Node ≥ 22.5; khuyến nghị 24.

## 7. Bảo mật

- `AUTH_SECRET` chỉ trong env file 600 hoặc secret manager; không commit.
- TLS bắt buộc khi ra Internet; không mở cổng 8787.
- Log của app không ghi body/header (có thể chứa mật khẩu/token).
- Rate limit nằm trong D1/SQLite (không dùng KV vì eventually consistent).
- `ENVIRONMENT=development` ghi mã xác nhận vào DB — **không** dùng cho production.
