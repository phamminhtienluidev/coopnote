# Tạo GitHub App cho coopnote (M6b — bước chuẩn bị)

## Vì sao không dùng `gh` để tạo App

`gh` (và REST API) **không có endpoint tạo GitHub App**. GitHub chỉ cho tạo App qua
**manifest flow**: một trang web POST manifest lên `https://github.com/settings/apps/new`,
bạn bấm **Create GitHub App**, GitHub trả `code`, rồi server đổi `code` → App ID + private key.

`gh` chỉ dùng được **sau khi App đã tồn tại** (với JWT của App, `gh api` gọi được
`/app`, `/app/installations`…). Vì vậy bước tạo vẫn cần **1 cú bấm của bạn** — không có cách
nào vòng qua mà vẫn an toàn.

## Cách A — chạy script (chỉ cần bấm 1 nút)

```bash
node scripts/create-github-app.mjs
```

Script sẽ:
1. dựng manifest + mở browser tới trang tạo App,
2. bạn kiểm tra tên → bấm **Create GitHub App**,
3. GitHub redirect về `http://127.0.0.1:8788/callback`, script tự đổi code và lưu
   `.secrets/github-app.json` + `.secrets/github-app.pem` (đã gitignore, quyền 600),
4. in ra các lệnh `wrangler secret put` cần chạy.

Tuỳ chọn:

```bash
node scripts/create-github-app.mjs --name coopnote-dev
node scripts/create-github-app.mjs --webhook https://<worker>.workers.dev/github/webhook
node scripts/create-github-app.mjs --print-manifest    # chỉ in JSON (dùng cho Cách B)
```

> **Chưa kiểm chứng end-to-end với GitHub thật** — script viết theo manifest flow docs. Nếu GitHub
> từ chối `redirect_url` localhost hoặc tên App bị trùng, dùng Cách B (2 phút).

## Cách B — tạo tay trên web

1. Mở <https://github.com/settings/apps/new> (đăng nhập đúng account sẽ sở hữu team repo).
2. **GitHub App name**: `coopnote-<tên-bạn>` (tên phải chưa ai dùng).
   **Homepage URL**: `https://github.com/<account>/coopnote` (hoặc URL bất kỳ của bạn).
3. **Webhook**:
   - Active: bật **sau khi** backend deploy.
   - Webhook URL: `https://<worker>.workers.dev/github/webhook`
   - Secret: chuỗi ngẫu nhiên (lưu lại, sẽ set `GITHUB_WEBHOOK_SECRET`).
4. **Repository permissions** (đúng tối thiểu, không cấp thừa):
   | Quyền | Mức | Vì sao |
   |---|---|---|
   | Metadata | Read-only | bắt buộc |
   | Contents | Read and write | tạo commit đầu tiên, member push |
   | Administration | Read and write | tạo repo private |
5. **Subscribe to events**: `Installation`, `Installation repositories` (xử lý uninstall).
6. **Where can this GitHub App be installed?**: *Only on this account*.
7. Bấm **Create GitHub App** → ghi lại **App ID**.
8. Cuộn xuống **Private keys** → **Generate a private key** → tải `.pem` về.
9. Vào **Install App** → chọn account → install (có thể giới hạn repo; M6b sẽ tạo repo mới).

## Sau khi có App (cả 2 cách)

```bash
cd backend
npx wrangler secret put GITHUB_APP_ID             # App ID (số)
npx wrangler secret put GITHUB_APP_PRIVATE_KEY    # toàn bộ nội dung .pem
npx wrangler secret put GITHUB_WEBHOOK_SECRET     # secret ở bước 3
```

- **Private key chỉ nằm ở server** (Workers Secret). Không commit, không gửi xuống client,
  không lưu DB. Nếu lộ: vào App → xoá key → tạo key mới → `wrangler secret put` lại.
- Client **không** cần App ID/key. Client chỉ nhận **installation token** ngắn hạn (≤ 1 giờ),
  scope đúng 1 repo — phần này code ở M6b.

## Checklist trước khi mình code M6b

- [ ] Đã có App ID + `.pem` (Cách A hoặc B)
- [ ] Đã `wrangler secret put` 3 secret trên (nếu chưa deploy cũng làm được, secret lưu sẵn)
- [ ] Webhook URL trỏ về worker sau khi deploy (nếu bật webhook)
- [ ] App đã được **Install** vào account (M6b cần `installation_id`)

Gửi mình **App ID** (không gửi private key) là mình code tiếp M6b được: endpoint
`POST /teams/:id/repo` + `POST /repos/:id/token` với kiểm tra membership trước khi mint.
