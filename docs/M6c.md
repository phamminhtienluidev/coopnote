# M6c — Repo cá nhân / multi-device (báo cáo)

Ngày: 2026-11-26 · Trạng thái: **server + client + UI xong; chưa chạy với GitHub thật**

## Đã làm

### Sửa lỗi thiết kế trước khi thêm tính năng

`github_installations` cũ gắn `team_id` trực tiếp → **một account cài App cho 2 team sẽ ghi đè nhau**
(installation là của account, không phải của team). Migration `0004`:

- `github_installations`: chỉ còn thông tin installation (account, thời gian, removed_at).
- `installation_links`: `(installation_id, team_id | user_id)` — một installation phục vụ **nhiều team
  + repo cá nhân** cùng lúc.
- `repos`: cho phép `team_id` **hoặc** `user_id` (CHECK đúng một trong hai), unique 1 repo active mỗi bên.

### Server

| Endpoint | Việc |
|---|---|
| `GET /github/install-url/personal` | link cài App cho repo cá nhân (state ký **audience riêng**, 10 phút) |
| `GET /me/repo/setup` | trạng thái: đã cài App chưa, repo hiện tại, `installUrl`, `createUrl`, tên gợi ý |
| `POST /me/repo {fullName?}` | bind repo owner đã tạo; `fullName` trống → tự dò repo cùng tên gợi ý |
| `POST /repos/:id/token` | **team**: membership active · **cá nhân**: `repo.user_id == caller`; còn lại 404 |

Tên repo cá nhân **deterministic** (`coopnote-notes-<8 ký tự user id>`) để link tạo và bước tự dò khớp.

### Client / UI

| Hạng mục | Chi tiết |
|---|---|
| Config | `.git/coopnote-sync.json` thêm `kind` (`team`/`personal`); file cũ (chỉ có `teamId`) vẫn đọc được |
| Commands | `sync_personal_setup`, `sync_bind_personal(fullName?)` — set remote + lưu config |
| UI `SyncPanel` | khi vault chưa gắn: mục **Repo cá nhân** — sao chép link cài App → sao chép link tạo repo → **Đã tạo xong — kiểm tra** (tự dò) hoặc dán `owner/repo`; repo đã có → **Dùng repo cá nhân này** |

## Kiểm chứng

| Bước | Kết quả |
|---|---|
| `npm test` (backend) | ✅ **57/57** (6 ca M6c mới) |
| `npm run typecheck` | ✅ |
| `cargo test -p coopnote-core` | ✅ 90/90 (không đổi lõi sync) |
| FE typecheck + build | ✅ |

6 ca M6c: setup cá nhân trả `installUrl` + tên gợi ý deterministic · cài App với state **user** lưu
link `user_id` (không phải team) · **một installation phục vụ cả team và cá nhân** (2 link, không ghi
đè) · bind repo cá nhân + lần 2 → 409 · tự dò repo theo tên gợi ý · token repo cá nhân: chủ được,
người khác 404 và token chỉ xin đúng 1 repo.

## Gate: "không scenario nào login/logout làm mất note local"

Kiểm bằng đường code (chưa có test tự động cho UI):

- Auth commands (`auth_login`, `auth_logout`, `auth_refresh`, `auth_reset`) chỉ đụng keyring + biến
  trong RAM; **không** mở/ghi/xoá file vault.
- Sync commands chỉ ghi trong `.git/` (config, object, ref) và file note khi pull/merge — mà pull/merge
  chỉ chạy khi người dùng bấm; abort/không merge xong thì note local vẫn còn (test `abort_merge`).
- Logout xoá refresh token, **không** xoá vault, không đụng `.git`.

## Còn lại

| # | Việc | Ghi chú |
|---|---|---|
| 1 | **Máy thứ 2**: đăng nhập → thấy repo → clone vào vault trống | cần deploy + test thật |
| 2 | Banner "Mở trên thiết bị khác?" chỉ hiện **sau note đầu tiên**, không chặn viết | ✅ đã làm: chỉ hiện khi đã đăng nhập + có ≥1 note + vault chưa gắn repo; có nút **Để sau** (nhớ bằng localStorage) |
| 3 | Repo bị xoá trên GitHub → app hạ cấp local, không mất note | webhook đã ngắt repo; UI cần thông báo rõ |
| 4 | Logout khi đang có conflict dở | ✅ đã chặn 2 lớp: `auth_logout` từ chối khi `merge_in_progress()`; nút Đăng xuất bị disable kèm tooltip |
| 5 | Chạy thật với GitHub (token, clone, push) | deploy backend |
