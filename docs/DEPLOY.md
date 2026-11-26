# Deploy backend coopnote (Cloudflare Workers + D1)

Mục tiêu: có `https://<worker>.workers.dev` để app đăng nhập/team chạy thật.
Thời gian: ~15 phút. Chi phí: **$0** (free tier).

> Chỉ làm bước này khi bạn đã có tài khoản Cloudflare. Tất cả lệnh chạy trong thư mục `backend/`.
>
> **Không cần Cloudflare?** Cùng backend đó chạy được trên Node + SQLite (VPS hoặc chính máy bạn)
> mà không bị giới hạn 10 ms CPU — xem [`docs/DEPLOY-VPS.md`](DEPLOY-VPS.md).
>
> ⛔ **Đọc mục 9 trước khi làm.** Đường Workers hiện **không dùng được cho auth**: `hash-wasm`
> (Argon2id) bị Workers chặn compile WASM lúc chạy → `/auth/register` và `/auth/login` trả
> **Error 1101**, kể cả gói Paid. Đã xác nhận trên Workers thật ngày 2026-11-26.

## 1. Đăng nhập và tạo D1

```bash
cd backend
npx wrangler login          # mở browser, bấm Allow
npx wrangler d1 create coopnote
```

Lệnh cuối in ra:

```toml
[[d1_databases]]
binding = "DB"
database_name = "coopnote"
database_id = "<uuid>"
```

→ Mở `backend/wrangler.toml`, thay `database_id = "00000000-..."` bằng `<uuid>` vừa nhận.
**Không commit `database_id` thật nếu repo public** (repo hiện tại là private nên chấp nhận được).

## 2. Áp migration

```bash
npx wrangler d1 migrations apply coopnote --remote
```

Phải thấy 2 migration `0001_init.sql`, `0002_teams.sql` được apply. Chạy lại lệnh này lần nữa phải
báo "No migrations to apply" (idempotent).

## 3. Secret

```bash
# Sinh chuỗi ngẫu nhiên 48 byte (dán vào lệnh dưới khi được hỏi)
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

npx wrangler secret put AUTH_SECRET
```

`AUTH_SECRET` bắt buộc: thiếu nó mọi access token sẽ không verify được (mọi request 401).

Nếu đã làm M6b (GitHub App), set thêm 4 secret — giá trị lấy từ `.secrets/github-app.json`
và `.secrets/github-app.pem` (xem `docs/GITHUB-APP.md`):

```bash
npx wrangler secret put GITHUB_APP_ID            # ví dụ 5920848
npx wrangler secret put GITHUB_APP_PRIVATE_KEY   # toàn bộ nội dung github-app.pem
npx wrangler secret put GITHUB_WEBHOOK_SECRET    # webhookSecret trong github-app.json
npx wrangler secret put GITHUB_APP_SLUG          # coopnote-app
```

## 4. Chọn chế độ email

Backend có 2 chế độ, điều khiển bằng biến `ENVIRONMENT` trong `wrangler.toml`:

| Chế độ | `ENVIRONMENT` | Hành vi |
|---|---|---|
| Test (mặc định) | `development` | Email **không gửi ra ngoài**, lưu vào bảng `dev_emails` để bạn đọc mã |
| Thật | `production` | Gửi qua `EMAIL_WEBHOOK_URL` (JSON `{to, subject, text}`) — provider chốt ở B5 |

**Chưa có provider email → giữ `development`** và đọc mã bằng lệnh ở bước 6.

Khi có provider (Resend/Postmark/MailChannels…), tạo một webhook nhỏ nhận JSON rồi:

```bash
npx wrangler secret put EMAIL_WEBHOOK_URL
npx wrangler secret put EMAIL_WEBHOOK_TOKEN   # nếu webhook cần auth
```

Rồi sửa `ENVIRONMENT = "production"` trong `wrangler.toml` trước khi deploy.

## 5. Deploy

```bash
npx wrangler deploy
```

Kết quả in ra URL dạng `https://coopnote-api.<tên-bạn>.workers.dev`. Kiểm tra:

```bash
curl https://coopnote-api.<tên-bạn>.workers.dev/healthz
# → {"ok":true,"service":"coopnote-api"}
```

## 6. Smoke test bằng curl (chế độ development)

```bash
API=https://coopnote-api.<tên-bạn>.workers.dev
EMAIL=ban@example.com
PASS='mat-khau-du-dai-123'

# 1) Đăng ký (luôn 202, không tiết lộ email đã tồn tại)
curl -s -X POST $API/auth/register -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}"

# 2) Lấy mã xác nhận từ dev_emails
npx wrangler d1 execute coopnote --remote \
  --command "SELECT body FROM dev_emails ORDER BY created_at DESC LIMIT 1"

# 3) Xác nhận (dán mã ở bước 2)
curl -s -X POST $API/auth/verify -H 'content-type: application/json' \
  -d '{"token":"<mã>"}'

# 4) Đăng nhập → nhận accessToken + refreshToken
curl -s -X POST $API/auth/login -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | head -c 400

# 5) Tạo team (cần đã verify)
curl -s -X POST $API/teams -H 'content-type: application/json' \
  -H "authorization: Bearer <accessToken>" -d '{"name":"Nhóm thử"}'
```

Nếu bước 5 trả `email_not_verified` → bạn chưa verify hoặc verify sai mã.

## 7. Trỏ app vào backend

Đóng app coopnote, đặt biến môi trường rồi mở lại:

```powershell
# Windows PowerShell (chỉ phiên hiện tại)
$env:COOPNOTE_API_URL = "https://coopnote-api.<tên-bạn>.workers.dev"
```

```bash
# macOS/Linux
export COOPNOTE_API_URL="https://coopnote-api.<tên-bạn>.workers.dev"
```

Mở app → hiện màn **Đăng nhập**. Đăng ký → đọc mã ở bước 6 → xác nhận → đăng nhập → nút **Team**
xuất hiện trên status bar.

> Muốn bật vĩnh viễn: đặt biến hệ thống (Windows: `setx COOPNOTE_API_URL "..."`) hoặc build kèm
> cấu hình. **Lưu ý:** repo local có `node_modules/` ở root, không liên quan backend.

## 8. Cron dọn dữ liệu

`wrangler.toml` đã khai báo `crons = ["17 3 * * *"]` (3:17 UTC mỗi ngày).
Sau deploy, kiểm tra ở Dashboard → Workers & Pages → chọn worker → **Triggers** phải thấy Cron.
Cron xoá: `rate_limits` cũ > 1 ngày, invite hết hạn/đã dùng > 30 ngày, `auth_tokens` tương tự.

## 9. ⛔ Chặn thật: Argon2id KHÔNG chạy được trên Workers

**Đo ngày 2026-11-26 trên workerd + Workers thật (probe `coopnote-cpu-probe`, đã xoá sau khi đo).**

```text
CompileError: WebAssembly.compile(): Wasm code generation disallowed by embedder
```

`hash-wasm` nhúng WASM dưới dạng base64 rồi `WebAssembly.compile()` lúc chạy. Workers **cấm**
compile WASM từ bytes — WASM phải `import` như module lúc build. Vì vậy mọi request tới
`/auth/register`, `/auth/login`, `/auth/password/reset` trả **Error 1101 (exception)**,
không phải 1102.

Hệ quả, đã sửa lại so với kết luận trước:

| | Trước khi đo | Thực tế |
|---|---|---|
| Workers Free | sợ vượt 10 ms CPU | **1101** — hash không chạy được |
| Workers Paid $5 | tưởng là chỉ cần trả tiền | **1101** — trả tiền cũng không chạy |

Số đo CPU vẫn đúng nhưng giờ chỉ mang tính tham khảo (Argon2id 19 MiB/2 vòng = **60 ms hash /
54 ms verify** trên Node): kể cả chạy được thì Free 10 ms vẫn không đủ.

### 9.1 Muốn dùng Workers thì phải làm gì (chưa làm)

1. Thay `hash-wasm` bằng bản WASM import tĩnh (`import argon2 from "./argon2.wasm"` — wrangler
   hỗ trợ) và tự viết glue gọi hàm export; **hoặc**
2. Bỏ Argon2id, dùng **PBKDF2 qua WebCrypto** (native, không cần WASM). Đổi định dạng hash,
   phải có đường migrate mật khẩu cũ, và vẫn cần Workers Paid vì PBKDF2 600k vòng > 10 ms.
3. Bất kỳ hướng nào ở trên đều là ~1–2 ngày + test lại toàn bộ auth.

**Kết luận:** đường Workers hiện **không dùng được cho auth**. Dùng
[`docs/DEPLOY-VPS.md`](DEPLOY-VPS.md) (Node + SQLite) — đã smoke thật 18/18 bước.

### 9.2 Probe để tái hiện (không cần D1, secret hay thẻ)

```bash
cd backend
npx wrangler deploy -c probe/wrangler.toml
curl https://<url>/ping     # 200
curl https://<url>/hash     # 500 + "Wasm code generation disallowed by embedder"
npx wrangler delete -c probe/wrangler.toml
```

`node probe/smoke.mjs` chạy được trên Node (vì Node cho phép compile WASM) — đó chính là
khác biệt giữa hai runtime.

## 10. Rollback / xoá

```bash
npx wrangler rollback          # quay lại bản deploy trước
npx wrangler delete            # xoá worker (D1 vẫn còn, xoá riêng)
npx wrangler d1 delete coopnote
```

## Checklist sau deploy (bấm tay)

- [ ] `/healthz` trả `ok`
- [ ] đăng ký → nhận mã → verify → login
- [ ] refresh token: đóng app, mở lại → vẫn đăng nhập (keyring hoạt động)
- [ ] tạo team → mời email thứ hai → đăng nhập email đó → dán mã → vào team
- [ ] mời **sai email** → nút Tham gia bị khoá (B3)
- [ ] owner chuyển owner → người cũ thành editor
- [ ] cron hiện trong Triggers

## Ghi chú bảo mật

- `AUTH_SECRET`, `EMAIL_WEBHOOK_TOKEN` chỉ nằm ở Workers Secret, không bao giờ commit.
- Refresh token trong app nằm ở **OS keyring**, không localStorage.
- Backend **không** lưu nội dung note — chỉ danh tính/team/invite.
- Rate limit hiện dùng D1 (không dùng KV vì KV eventually consistent).
