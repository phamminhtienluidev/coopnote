# M6a — Team / invite / role (báo cáo)

Ngày: 2026-11-25 · Trạng thái: **gate đạt (server + UI), còn 2 việc nhỏ**

Quyết định **B3 đã chốt: lời mời bắt buộc đúng email được mời** (link rò rỉ không cho người lạ vào).

## Đã làm — `backend/`

| Hạng mục | Chi tiết |
|---|---|
| Schema | `migrations/0002_teams.sql`: `teams`, `memberships` (role owner/editor/viewer, status active/removed), `invites` |
| Tạo team | bắt buộc **email đã xác nhận** (B2: verify chặn share); tạo team + membership owner trong 1 batch |
| Lời mời | owner/editor mời; vai trò mời chỉ `editor`/`viewer`; token 24B lưu SHA-256, hạn 7 ngày, dùng 1 lần |
| Nhận lời mời | **403 `invite_email_mismatch`** nếu email tài khoản khác email được mời (B3) |
| Xem trước lời mời | trả team name, role, email + `matches` (đúng email hiện tại hay không) |
| Xoá thành viên | owner xoá người khác; thành viên tự rời được; **owner không tự rời** → `transfer_owner_first` |
| Đổi vai trò | owner only, không đụng owner |
| Chuyển owner | owner only; owner cũ → editor, `teams.owner_id` cập nhật |
| Không lộ tồn tại | người ngoài gọi `/teams/:id` → **404** (không 403) |
| Email | `sendInviteMail` dùng chung webhook/dev-outbox; subject chứa tên team |

### Endpoint

| Method | Path | Quyền |
|---|---|---|
| GET | `/teams` | mọi user đã đăng nhập (chỉ team còn là member) |
| POST | `/teams` | user đã verify email |
| GET | `/teams/:id` | member active |
| POST | `/teams/:id/invites` | owner/editor đã verify |
| GET | `/invites/:token` | user đã đăng nhập (chỉ xem trước) |
| POST | `/invites/:token/accept` | đúng email + đã verify |
| DELETE | `/teams/:id/members/:uid` | owner (hoặc chính mình, trừ owner) |
| PATCH | `/teams/:id/members/:uid` | owner |
| POST | `/teams/:id/owner` | owner |

## Đã làm — client (trong app)

| Hạng mục | Chi tiết |
|---|---|
| Transport | `AuthApi`: `teams`, `create_team`, `team`, `invite_member`, `remove_member`, `set_member_role`, `transfer_owner`, `invite_preview`, `accept_invite` (thêm `DELETE`/`PATCH` vào client) |
| Commands | `team_list`, `team_create`, `team_get`, `team_invite`, `team_member_remove`, `team_member_role`, `team_transfer_owner`, `invite_preview`, `invite_accept` |
| UI | `TeamPanel` (nút **Team** trên status bar khi đã đăng nhập): danh sách team, tạo team, xem thành viên, mời theo email + vai trò, đổi role, chuyển owner (icon vương miện), xoá thành viên, rời team, dán mã lời mời → xem trước → tham gia |
| B3 trong UI | nếu email đang đăng nhập khác email được mời, nút **Tham gia** bị khoá và hiện cảnh báo — không để user bấm rồi nhận 403 |
| Quyền trong UI | chỉ owner thấy nút đổi role / chuyển owner / xoá; server vẫn kiểm tra lại (UI không phải lớp bảo mật) |

## Kiểm chứng

| Bước | Kết quả |
|---|---|
| `npm run typecheck` | ✅ |
| `npm test` | ✅ **36/36** (16 auth + **18 team** + 2 prune), ~6 s |
| `cargo test -p coopnote-core` | ✅ **75/75** ubuntu + macOS, 74/74 Windows |
| FE typecheck + build | ✅ |
| CI | [45609470266](https://github.com/phamminhtienluidev/coopnote/actions/runs/45609470266) — **7/7 xanh** |

14 ca team: tạo team → owner; chưa verify → 403; tên rỗng → 400; mời + nhận đúng email; mã dùng
1 lần; sai email → 403 và không vào team; xem trước `matches` đúng/sai; viewer không mời được;
không mời được role owner; lời mời hết hạn → 400; người ngoài → 404; owner xoá member → mất quyền;
owner tự rời → 400 `transfer_owner_first`; chuyển owner đúng; member không đổi role người khác.

## Còn lại của M6a

| # | Việc | Ghi chú |
|---|---|---|
| 1 | Bấm thử UI team trên app thật (cần backend deploy) | deploy |

Đã bổ sung: giới hạn **50 lời mời chờ/team**, mời lại cùng email thì **cập nhật** lời mời cũ (không
tạo 2 mã cùng sống), `GET /teams/:id/invites` + `DELETE .../invites/:id` (huỷ), UI hiện danh sách
chờ; cron dọn invite/token hết hạn (`src/jobs/prune.ts`). Hướng dẫn deploy: `docs/DEPLOY-VPS.md`.

## Ghi chú thiết kế

- `memberships.status = 'removed'` thay vì xoá row: giữ lịch sử, và nhận lại lời mời chỉ cần
  `ON CONFLICT ... UPDATE status='active'` (đã làm trong accept).
- Không có endpoint "liệt kê lời mời đang chờ" — owner chưa xem lại được mình đã mời ai. Thêm khi
  làm UI nếu cần.
- Quyền team **chưa** gắn với Git: mint token GitHub là M6b, và ở đó phải kiểm tra membership
  trước khi cấp token (gate của M6b).

---

## Cập nhật 2026-11-26 — mời bằng ID tài khoản (bỏ email)

Quyết định: **không gửi email cho lời mời**. Mỗi tài khoản có `public_id` ngắn
(8 ký tự, bỏ ký tự dễ nhầm), owner mời bằng ID đó; người được mời thấy thông báo
trong tài khoản.

| Endpoint | Việc |
|---|---|
| `POST /teams/:id/invites { publicId, role }` | mời; ID lạ → 404, tự mời → 400, đã là member → 409 |
| `GET /teams/:id/invites` | danh sách chờ kèm `publicId` + `displayName` |
| `DELETE /teams/:id/invites/:id` | huỷ (không đổi) |
| `GET /users/lookup?publicId=` | xem tên trước khi mời; **không trả email**; rate limit 60/giờ |
| `GET /me/invites` | thông báo trong tài khoản: lời mời đang chờ |
| `POST /me/invites/:id/accept` | vào team ngay trong app |
| `POST /me/invites/:id/decline` | từ chối; owner mời lại được |

Đã bỏ: `GET /invites/:token`, `POST /invites/:token/accept`, `sendInviteMail`.
Migration `0006`: `users.public_id`, bảng `invites` chuyển sang `invitee_id`
(lời mời cũ gắn email nên không map được — bỏ).

Kiểm chứng: backend **72/72** test, smoke **19/19** bước
(`npm run smoke`: đăng ký → team → tra ID → mời → thấy trong tài khoản → accept).

**Còn lại:** badge đếm lời mời ở status bar (hiện chỉ hiện trong `TeamPanel`) và bấm thử UI thật.
Client Rust + `TeamPanel` đã cập nhật: hiện ID của mình + sao chép, tra ID trước khi mời,
danh sách "Lời mời của bạn" với Tham gia / Từ chối.
