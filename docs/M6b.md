# M6b — GitHub App: tạo repo + mint token (báo cáo)

Ngày: 2026-11-25 · Trạng thái: **gate đạt (server + UI), còn clone/push = M7**

App đã tạo: **App ID 5920848**, slug `coopnote-app`, chủ `phamminhtienluidev`.
Credentials kiểm thật: `GET /app` → 200, `GET /app/installations` → 200 (0 installation lúc kiểm).

## Đã làm — `backend/`

| Hạng mục | Chi tiết |
|---|---|
| App JWT | RS256 (`jose` + `importPKCS8`), cache key theo PEM, `iss` = App ID, hạn 9 phút |
| Installation token | mint qua `/app/installations/:id/access_tokens`; token trả client **chỉ 1 repo**, `contents: write` + `metadata: read` |
| Tạo repo (org) | private, `auto_init:false`, tắt issues/wiki/projects; chỉ dùng cho **Organization** |
| Bind repo (user) | owner tạo repo trên GitHub rồi gửi `fullName`; server verify repo **nằm trong installation** mới lưu |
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
| GET | `/teams/:id/repo/setup` | member active — trả trạng thái + `installUrl` (owner) + `createUrl` + repo hiện tại (không trả token) |
| POST | `/teams/:id/repo` | owner; `{}` + org → tạo; `{fullName}` → bind; user account không có `fullName` → 400 `manual_repo_required` + `createUrl` |
| POST | `/repos/:id/token` | **member active**; 404 nếu không phải member (không lộ repo) |
| POST | `/github/webhook` | chữ ký HMAC hợp lệ |

## Kiểm chứng

| Bước | Kết quả |
|---|---|
| `npm test` | ✅ **51/51** (16 auth + 18 team + 2 prune + **15 GitHub**) |
| `npm run typecheck` | ✅ |
| Credentials thật | ✅ `GET /app` 200, quyền `administration:write`, `contents:write`, `metadata:read` |
| App install thật | ✅ `installation 185766235` (`selection=all`), token đọc 12 repo |
| Tạo repo bằng installation token (user account) | ❌ **403 "Rate Limit Exceeded"** dù còn 4996/5000 quota → GitHub không hỗ trợ |
| Bind + token 1 repo + push thật (repo `coopnote-smoke-test`, đã xoá) | ✅ GET 200 · commit 1 **201** · commit 2 **200** · đọc repo khác **404** · DELETE **204** |

9 ca: owner nhận link cài / editor bị chặn; setup state hợp lệ lưu đúng team; state giả bị từ chối;
chưa kết nối GitHub → 400; owner tạo repo + lần 2 → 409; editor không tạo được; mint token đúng
1 repo + người ngoài 404; webhook chữ ký sai → 401; `installation.deleted` → ngắt installation + repo.

### Bug thật bắt được trong lúc làm

Router `teams` dùng `use("*", requireAuth)` nên **chặn luôn `/github/webhook` và `/github/setup`**
(401). Đã đổi sang `use("/teams/*")` + `use("/invites/*")`. Test webhook bắt được ngay — nếu không
có test, webhook sẽ chết trên production mà nhìn code rất "hợp lý".

## Giới hạn của GitHub phát hiện bằng test thật

**Installation token KHÔNG tạo được repo trong user account.** `POST /user/repos` trả
`403 {"message":"Rate Limit Exceeded"}` dù quota còn 4996/5000, header chỉ ra quyền
`administration=write; repository_creation=write` (App đã có `administration: write`).
Tài liệu endpoint chỉ ghi scope cho OAuth/PAT → đây là **giới hạn của GitHub**, không phải lỗi code.

Hệ quả thiết kế: với account cá nhân, **owner tạo repo 1 lần trên GitHub**, app chỉ **bind** repo đó
rồi mint token. Với **Organization**, tạo tự động vẫn chạy (`POST /orgs/:org/repos`).

## Còn lại

| # | Việc | Ghi chú |
|---|---|---|
| 1 | Client Rust: dùng token để clone/pull/push (`git2` credential) + conflict UI | **M7** |
| 2 | Set 4 biến môi trường: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_SLUG` | `docs/DEPLOY-VPS.md` |
| 3 | Webhook URL sau deploy (App → General → Webhook) | deploy |

## UI đã có (TeamPanel → mục GitHub)

| Trạng thái | UI |
|---|---|
| Chưa kết nối | owner: hiện link cài + nút **Sao chép link cài App**; member khác: "chờ chủ team" |
| Đã kết nối, chưa có repo | hiện account, nút **Sao chép link tạo repo** (điền sẵn tên deterministic), nút **Đã tạo xong — kiểm tra** (server tự dò repo cùng tên), hoặc dán `owner/repo` để bind |
| Đã có repo | hiện `owner/repo` + branch + **Sao chép link** |

Tên repo **deterministic** (`coopnote-<team>-<6 ký tự id>`) để link tạo repo và bước tự dò luôn khớp.

## Bảo mật

- Private key chỉ ở Worker Secret; mất/lộ → xoá key trong App, tạo key mới, `wrangler secret put` lại.
- Token trả client: **1 repo**, `contents: write`, hết hạn ≤ 1 giờ, không có quyền admin.
- `POST /repos/:id/token` kiểm membership **trước** khi mint; người ngoài nhận 404 (không lộ repo tồn tại).
- Webhook: không có secret → 500 (fail rõ), chữ ký sai → 401, không xử lý payload.

## Sửa lỗi 2026-11-26 — GitHub phát private key PKCS#1

GitHub App trả `pem` dạng **PKCS#1** (`-----BEGIN RSA PRIVATE KEY-----`), còn
`jose.importPKCS8` / WebCrypto chỉ nhận **PKCS#8** (`-----BEGIN PRIVATE KEY-----`).
Hệ quả: ký App JWT ném `"pkcs8" must be PKCS#8 formatted string` → `POST /repos/:id/token`
trả **500**, tức toàn bộ sync GitHub không chạy được.

Đã sửa: `privateKeyToPkcs8()` trong `src/lib/github.ts` (dùng `node:crypto`), có 2 test.
Kiểm lại với GitHub thật: mint token **200**, `git ls-remote` repo đúng OK, repo khác bị chặn.
