# Backend spec — coopnote

Trạng thái: **đã chốt luồng, chưa implement** (M5.5+). Mọi quyết định ở đây thay thế phần
"không có backend" trong bản kiến trúc đầu tiên.

## 1. Nguyên tắc

1. **Backend không lưu nội dung ghi chú.** Note nằm trên máy user và trong repo Git của chính họ.
   Backend chỉ giữ: danh tính, team, quyền, invite, thiết bị, cài đặt.
2. **GitHub là nơi lưu trữ, không phải nơi xác thực.** Member không cần tài khoản GitHub.
3. **Token GitHub sống ngắn** (~1 giờ), cấp riêng cho đúng một repo.
4. **App private key chỉ nằm ở server**, không bao giờ gửi xuống client.
5. Mọi lời gọi API đi qua **Rust core** (reqwest), không gọi bằng `fetch` trong webview → tránh
   CORS và tránh lộ token cho JS.

## 2. Luồng người dùng

```
Mở app → BẮT BUỘC đăng nhập (email + mật khẩu)
  ├─ Lần đầu: đăng ký → verify email → đăng nhập
  ├─ Tạo ghi chú ngay (local, không cần GitHub)
  │    └─ banner "Mở trên thiết bị khác?" → tạo repo cá nhân (opt-in, cần GitHub)
  └─ Tạo team → kết nối GitHub (owner, 1 lần) → backend tạo repo private
       ├─ Mời thành viên qua email/link → member chỉ cần tài khoản coopnote
       └─ Join team → app clone repo → đồng bộ bằng git
```

## 3. Thành phần

```
┌─────────────┐   HTTPS/JSON    ┌──────────────────────┐   GitHub App   ┌──────────┐
│ Tauri client│ ──────────────> │ Backend              │ ─────────────> │  GitHub  │
│ (Rust core) │ <────────────── │  - auth/session      │ <───────────── │  repos   │
└──────┬──────┘                 │  - teams/invites     │  installation  └──────────┘
       │ git (HTTPS)            │  - mint token        │     token
       └──────────────────────────────────────────────────────> repo trực tiếp
```

Client **push/pull trực tiếp** lên GitHub bằng token backend cấp — backend không proxy git
(không thành điểm nghẽn, giữ được tính offline sau khi đã clone).

## 4. Data model (SQLite)

```sql
users(id TEXT PK, email TEXT UNIQUE COLLATE NOCASE, email_verified_at INT NULL,
      password_hash TEXT, display_name TEXT, created_at INT)

sessions(id TEXT PK, user_id TEXT, refresh_hash TEXT,          -- hash, không lưu token thật
         device_name TEXT, created_at INT, last_used_at INT, revoked_at INT NULL)

auth_tokens(id TEXT PK, user_id TEXT, kind TEXT,               -- 'verify' | 'reset'
            token_hash TEXT, expires_at INT, used_at INT NULL)

teams(id TEXT PK, name TEXT, owner_id TEXT, created_at INT)

memberships(team_id TEXT, user_id TEXT, role TEXT,             -- owner|editor|viewer
            status TEXT, created_at INT, PRIMARY KEY(team_id, user_id))

invites(id TEXT PK, team_id TEXT, email TEXT, role TEXT,
        token_hash TEXT, expires_at INT, accepted_at INT NULL)

repos(id TEXT PK, team_id TEXT NULL, user_id TEXT NULL,        -- team repo HOẶC personal repo
      installation_id TEXT, repo_full_name TEXT, default_branch TEXT,
      created_at INT, CHECK ((team_id IS NULL) <> (user_id IS NULL)))
```

## 5. API

| Method | Path | Ghi chú |
|---|---|---|
| POST | `/auth/register` | rate limit theo IP + email |
| POST | `/auth/verify` | token dùng 1 lần, 24h |
| POST | `/auth/login` | trả access JWT (15m) + refresh (30 ngày, rotate) |
| POST | `/auth/refresh` | rotate; phát hiện reuse → revoke cả họ token |
| POST | `/auth/logout` | revoke session hiện tại |
| POST | `/auth/password/forgot` | luôn trả 200 (không tiết lộ email tồn tại) |
| POST | `/auth/password/reset` | revoke toàn bộ session sau khi đổi |
| GET | `/me` · `/me/devices` | thiết bị đang đăng nhập |
| POST | `/teams` · GET `/teams` | |
| POST | `/teams/:id/invites` | owner/editor; token 7 ngày, 1 lần |
| POST | `/invites/:token/accept` | phải đúng email được mời (hoặc cho phép link mở) |
| DELETE | `/teams/:id/members/:uid` | |
| POST | `/teams/:id/repo` | bind `installation_id` + tạo repo |
| POST | `/me/repo` | repo cá nhân |
| POST | `/repos/:id/token` | **kiểm tra membership** rồi mint token scoped 1 repo |

## 6. Luồng tạo repo (GitHub App)

1. Client mở browser: `https://github.com/apps/<app>/installations/new?state=<signed>`.
   `state` ký bằng HMAC, chứa `team_id`/`user_id` + nonce + hạn 10 phút.
2. GitHub redirect về `https://api.coopnote.app/github/setup?installation_id=...&state=...`.
3. Backend verify `state` → mint installation token → tạo repo private (`auto_init: false`,
   `has_issues/wiki/projects: false`) → lưu `repos` → deep-link về app `coopnote://github/ok`.
4. App push commit đầu tiên (README + `.gitignore`).

Quyền App tối thiểu: `Metadata: read`, `Contents: write`, `Administration: write` (để tạo repo).
Webhook cần: `installation`, `installation_repositories` (xử lý uninstall → thu hồi quyền).

> Cần xác nhận lại permission set + hành vi "installation token tạo repo trong org" trên docs
> hiện hành ở bước implement (đã xác nhận endpoint `POST /user/repos` nhận installation token).

## 7. Bảo mật

| Hạng mục | Cách làm |
|---|---|
| Mật khẩu | Argon2id (params mặc định của crate), không bao giờ log |
| Refresh token | random 32B, **chỉ lưu hash**; rotate mỗi lần dùng; reuse → revoke |
| Access token | JWT 15 phút, `sub` + `sid`, ký server |
| Verify/reset/invite | token random, lưu hash, 1 lần, có hạn |
| Rate limit | login/register/forgot theo IP + email (bảng counter trong DB) |
| Enumeration | login sai & email không tồn tại trả cùng lỗi; forgot luôn 200 |
| Token GitHub | installation token ≤ 1h, `repositories: [repo]`, không lưu DB |
| App private key | secret của platform (Workers Secret / env trên VPS), rotate được |
| Client | refresh token trong **keyring**, không localStorage |
| Log | redact `Authorization`, email chỉ hash/prefix |

## 8. Câu hỏi mở

| # | Câu hỏi | Ảnh hưởng |
|---|---|---|
| B1 | Backend viết bằng **TypeScript (Cloudflare Workers)** hay **Rust (axum + VPS/Fly)**? <br>**Đã chốt lại 2026-11-26: TypeScript + Node 24 + SQLite** (ADR-022) — Workers không chạy được Argon2id | TS: $0, nhanh, nhưng thêm ngôn ngữ. Rust: đồng bộ stack, ~$5/tháng, tự vận hành |
| B2 | Verify email có chặn dùng app không? (khuyến nghị: không chặn, chỉ chặn tạo team) | UX đăng ký |
| B3 | Invite theo email bắt buộc đúng email, hay cho phép link mở cho bất kỳ ai? | Rò rỉ link |
| B4 | Owner mất GitHub (revoke app) → team chuyển sang local-only hay chặn? | Xử lý lỗi |

## Email xác nhận / đặt lại mật khẩu

### Brevo — free, **không cần domain**

1. `brevo.com` → đăng ký free (**300 mail/ngày**)
2. **Senders → Add a sender** → nhập email của bạn → bấm link xác nhận trong hộp thư
   (chỉ cần verify **một email**, không cần domain)
3. **SMTP & API → API Keys** → tạo key `xkeysib-...`
4. Chạy server:

```powershell
cd D:\coopnote\backend
$env:BREVO_API_KEY = "xkeysib-..."
$env:EMAIL_FROM     = "Coopnote <email-da-verify@gmail.com>"
$env:ENVIRONMENT    = "production"
npm start
```

Lưu ý: Brevo giới hạn 300 mail/ngày; sender phải là email đã verify trong Brevo.

Thứ tự ưu tiên trong `src/lib/email.ts`:

| # | Điều kiện | Hành vi |
|---|---|---|
| 1 | có `BREVO_API_KEY` | gửi thật qua **Brevo** (kể cả khi dev) |
| 2 | có `RESEND_API_KEY` | gửi thật qua **Resend** (kể cả khi dev) |
| 3 | `ENVIRONMENT=production` + `EMAIL_WEBHOOK_URL` | POST JSON `{to, subject, text}` tới webhook |
| 4 | còn lại (dev) | ghi vào bảng `dev_emails` — đọc bằng `npm run dev:code -- <email>` |
| 5 | production mà thiếu cả ba | **ném lỗi** để không âm thầm mất email |

### Cấu hình Resend

```powershell
cd D:\coopnote\backend
$env:RESEND_API_KEY = "re_..."
$env:EMAIL_FROM     = "coopnote <no-reply@tenmien-cua-ban>"
$env:ENVIRONMENT    = "production"
npm start
```

- Free tier: **3.000 mail/tháng, 100 mail/ngày**
- **Phải verify domain** trong Resend (thêm DNS record) mới gửi được tới người khác.
  Chưa có domain: chỉ gửi được tới **chính email chủ tài khoản Resend** (dùng
  `onboarding@resend.dev`) — đủ để test.
- `EMAIL_FROM` phải là địa chỉ thuộc domain đã verify.