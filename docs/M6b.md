# M6b — GitHub App: tạo repo + mint token (báo cáo)

Ngày: 2026-11-25 · Trạng thái: **server xong, UI + xác nhận với GitHub thật còn lại**

App đã tạo: **App ID 5920848**, slug `coopnote-app`, chủ `phamminhtienluidev`.
Credentials kiểm thật: `GET /app` → 200, `GET /app/installations` → 200 (0 installation lúc kiểm).

## Đã làm — `backend/`

| Hạng mục | Chi tiết |
|---|---|
| App JWT | RS256 (`jose` + `importPKCS8`), cache key theo PEM, `iss` = App ID, hạn 9 phút |
| Installation token | mint qua `/app/installations/:id/access_tokens`; token trả client **chỉ 1 repo**, `contents: write` + `metadata: read` |
| Tạo repo | private, `auto_init:false`, tắt issues/wiki/projects; `/user/repos` cho account, `/orgs/:org/repos` cho org |
| Luồng cài | `state` ký HS256 bằng `AUTH_SECRET`, hạn **10 phút**, audience `github-install` → không gắn được installation lạ vào team |
| Setup callback | `GET /github/setup` (không cần đăng nhập, vì là redirect từ GitHub): verify state → `GET /app/installations/:id` → lưu `github_installations` gắn team |
| Webhook | verify `X-Hub-Signature-256` (HMAC-SHA256, so sánh thời gian hằng) trước khi xử lý; `installation.deleted/suspend` → ngắt installation + repo |
| Schema | `migrations/0003_github.sql`: `github_installations`, `repos` (unique 1 repo active/team) |
| Không lưu | private key và installation token **không** vào DB; chỉ nằm ở Worker Secret / bộ nhớ |

### Endpoint

| Method | Path | Quyền |
|---|---|---|
| GET | `/github/install-url?teamId=` | owner của team → trả URL cài App (kèm state) |
| GET | `/github/setup?installation_id=&state=` | redirect từ GitHub (state ký) |
| GET | `/teams/:id/repo` | member active |
| POST | `/teams/:id/repo` | owner; 400 nếu chưa cài App, 409 nếu đã có repo |
| POST | `/repos/:id/token` | **member active**; 404 nếu không phải member (không lộ repo) |
| POST | `/github/webhook` | chữ ký HMAC hợp lệ |

## Kiểm chứng

| Bước | Kết quả |
|---|---|
| `npm test` | ✅ **45/45** (16 auth + 18 team + 2 prune + **9 GitHub**) |
| `npm run typecheck` | ✅ |
| Credentials thật | ✅ `GET /app` 200, quyền `administration:write`, `contents:write`, `metadata:read` |
| Tạo repo trên GitHub thật | ⏳ chưa chạy — cần App được install và bạn đồng ý tạo 1 repo thử |

9 ca: owner nhận link cài / editor bị chặn; setup state hợp lệ lưu đúng team; state giả bị từ chối;
chưa kết nối GitHub → 400; owner tạo repo + lần 2 → 409; editor không tạo được; mint token đúng
1 repo + người ngoài 404; webhook chữ ký sai → 401; `installation.deleted` → ngắt installation + repo.

### Bug thật bắt được trong lúc làm

Router `teams` dùng `use("*", requireAuth)` nên **chặn luôn `/github/webhook` và `/github/setup`**
(401). Đã đổi sang `use("/teams/*")` + `use("/invites/*")`. Test webhook bắt được ngay — nếu không
có test, webhook sẽ chết trên production mà nhìn code rất "hợp lý".

## Còn lại

| # | Việc | Ghi chú |
|---|---|---|
| 1 | **Install App** vào account (`/apps/coopnote-app/installations/new`) | bạn bấm; nên chọn *All repositories* để repo tạo sau nằm trong quyền App |
| 2 | UI: nút "Kết nối GitHub" cho team + tạo repo + trạng thái repo | cần cho vòng dùng thật |
| 3 | Xác nhận `POST /user/repos` bằng installation token trên GitHub thật | cần bước 1; nếu GitHub từ chối, đổi sang cách tạo repo của App (`POST /app/installations/...` không có) → dùng `POST /user/repos` với token có `administration: write` (đang làm) |
| 4 | Client Rust: lưu token vào keyring/`git2` credential, clone/push | M7 sẽ dùng |
| 5 | Set 4 secret trên Worker: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_SLUG` | xem `docs/DEPLOY.md` |

## Bảo mật

- Private key chỉ ở Worker Secret; mất/lộ → xoá key trong App, tạo key mới, `wrangler secret put` lại.
- Token trả client: **1 repo**, `contents: write`, hết hạn ≤ 1 giờ, không có quyền admin.
- `POST /repos/:id/token` kiểm membership **trước** khi mint; người ngoài nhận 404 (không lộ repo tồn tại).
- Webhook: không có secret → 500 (fail rõ), chữ ký sai → 401, không xử lý payload.
