# Deploy backend coopnote (Cloudflare Workers + D1)

Mục tiêu: có `https://<worker>.workers.dev` để app đăng nhập/team chạy thật.
Thời gian: ~15 phút. Chi phí: **$0** (free tier).

> Chỉ làm bước này khi bạn đã có tài khoản Cloudflare. Tất cả lệnh chạy trong thư mục `backend/`.
>
> **Không cần Cloudflare?** Cùng backend đó chạy được trên Node + SQLite (VPS hoặc chính máy bạn)
> mà không bị giới hạn 10 ms CPU — xem [`docs/DEPLOY-VPS.md`](DEPLOY-VPS.md).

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

## 9. Đo CPU thật trước khi tin Free plan (Argon2id)

Workers **Free giới hạn 10 ms CPU mỗi request**; Paid là 30 giây (mặc định).

Đo trên máy dev bằng đúng module WASM (`hash-wasm`, params y hệt `src/lib/password.ts`):

| Thao tác | Trung vị | Khoảng |
|---|---|---|
| `argon2id` (đăng ký / reset) | **60 ms** | 55–93 ms |
| `argon2Verify` (đăng nhập) | **54 ms** | 51–60 ms |

Đây là **cận dưới** (Node trên PC); trên Workers kỳ vọng ≥ mức này. Nên phải đo trên Workers thật.

### 9.1 Probe — không cần D1, secret hay thẻ

```bash
cd backend
npx wrangler deploy -c probe/wrangler.toml
# → https://coopnote-cpu-probe.<subdomain>.workers.dev
```

```bash
curl https://<url>/ping                      # mức nền
curl https://<url>/hash                      # 1 lần hash  = đường đăng ký
curl "https://<url>/verify?h=<encoded>"      # 1 lần verify = đường đăng nhập
```

Cách đọc kết quả:

- **Gọi mỗi route 2 lần**; lấy **lần thứ hai**. Lần đầu trong một isolate mới còn gồm
  chi phí biên dịch WASM nên cao hơn mức ổn định (đại diện cho request đầu sau khi Worker "nguội").
- JSON có `ms` → so trực tiếp với **10**.
- HTTP 5xx `Worker exceeded resource limits` = **Error 1102 (`exceededCpu`)** → vượt ngân sách.
- Nếu bị 1102, dò ngược bằng `?mem=8192&iter=2`, `?mem=4096&iter=2`… đến khi có JSON.
  Argon2 gần như **tuyến tính theo `mem × iter`** → suy ra mức 19456/2 cần bao nhiêu ms.

Đo xong **xoá ngay** (probe không có auth, ai cũng gọi được):

```bash
npx wrangler delete -c probe/wrangler.toml
```

Kiểm tra probe chạy đúng mà không cần deploy: `node probe/smoke.mjs` (Node 24).

### 9.2 CPU thật của backend

- Dashboard → Workers & Pages → `coopnote-api` → **Logs**: mỗi invocation có `cpuTime`.
  Gọi `POST /auth/login` một lần rồi đọc số.
- **Metrics → Errors → Invocation Statuses** phải không có `exceededCpu`.

### 9.3 Kết quả quyết định gì

| Kết quả đo | Kết luận |
|---|---|
| CPU ≤ 10 ms | Free plan dùng được, không cần thẻ |
| CPU > 10 ms / 1102 | Chọn: **Workers Paid $5/tháng** (giữ Argon2id đúng OWASP) hoặc **VPS** (bỏ giới hạn CPU) |

**Không hạ tham số Argon2id cho vừa 10 ms.** Muốn xuống dưới 10 ms phải giảm còn cỡ
3 MiB × 2 vòng — dưới mức tối thiểu OWASP (19 MiB), hash mật khẩu mất phần lớn tác dụng
trước tấn công offline. 10 ms là giới hạn của *gói*, không phải của code.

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
