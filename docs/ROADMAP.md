# Lộ trình phát triển — coopnote

1 dev. Ước lượng **đã bao gồm** thời gian viết test.

| Chế độ | Thời gian tới bản dùng được |
|---|---|
| Full-time (6–8h/ngày) | 10–12 tuần (đã gồm backend M5.5) |
| Bán thời gian (2–3h/ngày) | 4–6 tháng |
| Cuối tuần | 7–9 tháng |

> Bản gốc 6–8 tuần không còn đúng: nghiệp vụ chốt lại cần **backend** (đăng nhập, team, invite,
> cấp token GitHub) — xem `docs/BACKEND.md`.

Quy ước:
- **Gate** = điều kiện bắt buộc. Không đạt gate thì **không** được sang mốc tiếp theo.
- Mọi mốc đều có test tự động; phần "Manual" là checklist bấm tay trước khi đóng mốc.

---

## Trạng thái (cập nhật 2026-11-26)

Ký hiệu: 🟢 xong · 🟡 gate đạt nhưng còn mục con · ⬜ chưa làm

| # | Mốc | Trạng thái | Bằng chứng | Còn thiếu để đóng |
|---|---|---|---|---|
| 1 | **Phase 0** — hạ tầng test | 🟢 (local) | scaffold 2 crate, fixtures 23 note, `.github/workflows/ci.yml`, app smoke, `docs/PHASE-0.md` | **CI chưa từng chạy** (repo chưa push GitHub) → gate "3 OS xanh" chưa xác nhận |
| 2 | **M1** — editor + watcher + round-trip | 🟡 | `cargo test -p coopnote-core` **30/30**, 2 proptest (200 case), clippy/fmt sạch, autosave 800ms, guard source mode, `docs/M1.md` | ① IME Telex/VNI chưa test với bộ gõ thật ② bảng/callout chưa là node editor ③ chưa đo perf vault 10k ④ chưa click-through app thật |
| 3 | **M2** — index SQLite + frontmatter | 🟢 | schema notes/props/links, sync incremental (mtime+size), rebuild test, CLI `--index-report`, nối vào `vault_open`/`vault_tree`/watcher; `docs/M2.md` | chỉ còn đo perf vault 10k |

| 4 | **M3** — Table + Kanban | 🟢 | `set_prop` đổi đúng 1 dòng (test byte), `Index::page/sync_one`, Table virtualized, Kanban dnd + hoàn tác; `docs/M3.md` | đánh đổi: chưa sort trong cột, chưa sửa cell inline, undo 1 bước |
| 5 | **M4** — Search + backlinks | 🟢 | FTS5 bỏ dấu, snippet, backlinks, link mồ côi, palette tìm trong nội dung; `docs/M4.md` | `[[...]]` chưa click được trong editor; chưa tạo note từ link mồ côi |
| 6 | **M5** — Git local | 🟡 gate đạt | CI **6/6 xanh** ([45594881132](https://github.com/phamminhtienluidev/coopnote/actions/runs/45594881132)): 70/70 test ubuntu+macOS, 69/69 Windows, clippy/fmt sạch; chaos **100× kill -9** → 12.164 commit, `git fsck --full --strict` sạch, cây sạch; commit 500 file **65 ms**; chặn ghi đè file sửa ngoài (ADR-018); tự phục hồi lock mồ côi (ADR-019); `docs/M5.md` | chỉ còn **bấm thử UI trên app thật** |
| 7 | **M5.5** — Backend auth | 🟡 code xong | server: Node + SQLite + Argon2id, 10 endpoint, rotate + reuse revoke, cron dọn dữ liệu · client: Rust `ureq` + keyring + `AuthGate`; core **75/75**, backend **66/66**, smoke **18/18**; `docs/M5.5.md` | ① provider email (B5) ② deploy theo `docs/DEPLOY-VPS.md` ③ bấm thử UI |
| 8 | **M6a** — Team/invite/role | 🟡 gate đạt | server: 11 endpoint (tạo team phải verify, mời theo **email** B3, accept 1 lần, role, chuyển owner, 50 lời mời chờ/team, huỷ lời mời, người ngoài → 404) · UI: `TeamPanel` đầy đủ · **36/36** test backend; `docs/M6a.md` | chỉ còn bấm thử UI trên app thật (cần deploy) |
| 9 | **M6b** — GitHub App + mint token | 🟡 gate đạt | App 5920848 đã cài · JWT RS256, setup state 10m, webhook HMAC, bind/tạo repo, mint token 1 repo ≤1h · xác minh thật: commit 201/200, repo khác 404, DELETE 204 · UI TeamPanel (link cài, tạo repo, tự dò, bind) · **51/51** test backend; `docs/M6b.md` | ① client clone/pull/push → **M7** ② deploy + webhook URL |
| 10 | **M6c** — Repo cá nhân | 🟡 code xong | migration 0004: `installation_links` (1 installation dùng cho nhiều team + cá nhân), `repos.user_id`; `GET /me/repo/setup`, `POST /me/repo`, cài App state riêng; token theo chủ sở hữu · client `sync_personal_setup/bind_personal` + UI trong SyncPanel · **57/57** backend (6 ca M6c); `docs/M6c.md` | ① máy thứ 2 clone vào vault trống ② chạy thật với GitHub · ✅ banner "thiết bị khác" (Để sau được) + chặn logout khi đang merge (Rust + UI) |
| 11 | **M7** — Conflict UI + sync | 🟡 gate đạt (chưa chạy GitHub thật) | `core/git/remote`: clone/fetch/pull/push, ff chỉ khi worktree sạch, merge + conflict ours/theirs/base, resolve, finish, abort, phát hiện merge dở · `SyncPanel` (kéo/đẩy, 2 cột + tự sửa, huỷ merge) · **7 test** (core 90/90); `docs/M7.md` | ① chạy với GitHub thật ② polling ③ auto pull-rồi-push ④ join team máy mới (M6c) |
| 12 | **M8** — Ảnh & đính kèm | 🟡 lõi xong | `core/assets`: magic bytes, chặn 100MB, SHA-1 dedupe, `.assets/YYYY/MM/<sha1>.<ext>`, atomic write, **8 test** · UI: dán clipboard → nén WebP ≤2048px → chèn ảnh, `data-rel` giữ markdown portable · core **83/83**; `docs/M8.md` | ① bấm thử GUI ② đo tỉ lệ nén ③ placeholder khi ảnh bị xoá ④ kéo–thả file |
| 13 | **M9** — Đóng gói | ⬜ | icon + bundle config có sẵn | ký số, notarize, update path |

**Tiến độ theo số mốc: 10/13.** Theo khối lượng ước tính: ~90%.

> **Backend không còn bị chặn bởi Cloudflare** (ADR-022): cùng app Hono chạy được trên
> Node + SQLite (`docs/DEPLOY-VPS.md`). Đã smoke 18/18 bước auth → team → invite trên máy
> dev; backend test trên adapter production **66/66**.
>
> ⛔ **Đường Workers đã đo trên Workers thật (2026-11-26): không dùng được cho auth.**
> `hash-wasm` bị chặn compile WASM lúc chạy → 1101, kể cả gói Paid. Muốn quay lại Workers phải
> viết lại tầng hash (import `.wasm` tĩnh hoặc PBKDF2) — xem ADR-022.
>
> **Màn Cài đặt trong app** đã có: nhập địa chỉ server, không cần biến môi trường
> (`settings.json` trong app data dir; đổi server thì xoá token cũ, không đụng ghi chú).
>
> **Đăng nhập Google (server xong 2026-11-26)**: `POST /auth/google` + migration 0005 +
> 8 test (stub Google). Giữ cả email/mật khẩu; quy tắc liên kết tài khoản chống chiếm
> đã có test. Còn client PKCE + nút UI + nhận lời mời không cần link — xem `docs/GOOGLE-LOGIN.md`.

**Điều kiện để M1 đóng hẳn** (nên làm trước M2 hoặc ngay đầu M2):
1. Test Telex/VNI bằng bộ gõ thật trên note tiếng Việt.
2. Quyết định: bảng GFM hiển thị trong editor hay đẩy sang source mode (đang là source mode).
3. Đo mở vault 10k note + cold index (khi có M2).

---
## Phase 0 — Hạ tầng test (2–3 ngày)

### Việc
- Scaffold repo: `src-tauri/` + `src/` + CI GitHub Actions matrix Windows/macOS/Linux.
- `fixtures/vault-small/`: 20 note đủ case (frontmatter đầy đủ, thiếu `id`, YAML hỏng, ảnh, `[[link]]`, emoji, tên tiếng Việt, file ngoài dialect).
- `scripts/gen-vault.mjs`: sinh vault 10k note.
- Remote giả: bare repo trong thư mục tạm → test push/pull **offline, không cần GitHub**.
- Mock GitHub API bằng `wiremock`.
- `SecretStore` trait + impl in-memory (CI không có Credential Manager).
- `cargo nextest`, `proptest`, `insta`.

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| CI | Push bất kỳ | 3 OS xanh, `clippy -D warnings` sạch, `cargo fmt --check` |
| Smoke | `pnpm tauri dev` | Cửa sổ mở, không lỗi console |

### Gate
CI xanh trên cả 3 OS.

---

## M1 — Vault + cây file + editor + autosave (Tuần 1) 🟡 **gate đạt, còn 3 mục** (docs/M1.md)

### Việc
Chọn thư mục → cây file → mở `.md` → TipTap hiển thị → sửa → autosave. `notify` watch thay đổi bên ngoài.

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Unit | Ghi atomic | Không bao giờ có file 0 byte khi crash giữa lúc ghi |
| Unit | Lọc file | Chỉ `.md`; bỏ `.git/`, `.obsidian/`, `node_modules/` |
| **Property** | Round-trip markdown | `md → AST → doc → md` ×2 phải **byte-identical** |
| Property | Fuzz frontmatter | Không panic với YAML bất kỳ |
| Manual | Sửa bằng Notepad khi app đang mở | App reload, không ghi đè |
| Manual | App và Obsidian mở cùng lúc | Obsidian thấy nội dung mới, không lock |
| Manual | Tên file có dấu TV + space + emoji | Mở/ghi/lưu đúng encoding |
| Manual | Gõ Telex/VNI (tiếng Việt) | Không mất dấu, không nhảy caret |
| Edge | Xoá file đang mở | Báo "file đã bị xoá", không crash, không tạo lại |
| Edge | Ổ read-only / hết dung lượng | Báo lỗi, **giữ buffer trong memory** |
| Edge | Vault 10k file | Mở < 3s, cuộn cây 60fps |

### Gate
Round-trip idempotent + không mất dữ liệu khi ghi lỗi. Sai round-trip → sửa dialect trước, không làm gì khác.

---

## M2 — Index SQLite + frontmatter (Tuần 2, đầu) 🟢 **xong 2026-11-24** (`docs/M2.md`)

### Việc
Parse frontmatter → `notes` + `props` (EAV) + `hash`/`mtime`. Index ở `%APPDATA%`. Re-index incremental.

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Unit | YAML hỏng | Note vẫn mở, thiếu props, index không hỏng |
| Unit | Thiếu `id` | Sinh ULID + ghi lại **1 lần**, không sinh lại mỗi mở |
| Unit | `Doing` vs `doing` | Chuẩn hoá 1 giá trị |
| Unit | Key lạ trong frontmatter | Giữ nguyên, lưu vào `props` |
| Integration | Đổi tên file | `id` giữ, `path` đổi, link cũ resolve |
| Integration | Xoá `index.sqlite` | Rebuild 100% từ `.md`, không mất gì |
| Integration | Sửa 1 note trong 10k | Re-index 1 file < 50ms |
| Perf | Cold index 10k | < 10s; warm start < 800ms |
| Security | `<script>` trong body / `__proto__` trong frontmatter | Không thực thi, không crash |

### Gate
Xoá index không mất dữ liệu + incremental đúng.

---

## M3 — Table view + Kanban (Tuần 2 cuối → 3) 🟢 **xong 2026-11-24** (`docs/M3.md`, trừ 3 mục nhỏ)

### Việc
`props` → bảng (TanStack Table, virtualized); kéo thẻ Kanban → ghi `status` vào `.md`; sửa cell inline.

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Integration | Kéo thẻ | File đổi đúng 1 dòng `status:`, phần còn lại **không đổi byte nào** |
| Integration | Ctrl+Z sau kéo | UI và file cùng quay lại |
| Unit | `status` lạ ngoài config (`blocked`) | Hiện cột "Khác", không mất note |
| Edge | Note không frontmatter | Vẫn hiện trong bảng, giá trị rỗng |
| Edge | Filter + sort 10k | Cuộn mượt (virtualized), DOM không phình |
| Manual | Sửa `status` trong editor | Bảng cập nhật < 300ms |

### Gate
View **không bao giờ** sửa body của file.

---

## M4 — Search + link/backlinks (Tuần 3, đầu) 🟢 **xong 2026-11-25** (`docs/M4.md`)

### Test
- FTS5 tiếng Việt: `nghieng` ↔ `nghiêng` (chốt: `unicode61 remove_diacritics 2`).
- Search 10k < 100ms.
- `[[Note chưa tồn tại]]` → link mồ côi, click tạo file đúng tên.
- Rename note → mọi backlink cập nhật.
- A↔B trỏ nhau → không loop khi render.

### Gate
Rename không làm gãy link nào trong `vault-small`.

---

## M5 — Git local: init / commit / history / restore (Tuần 3) 🟡 **gate đạt 2026-11-25** (`docs/M5.md`)

**Mốc rủi ro cao nhất.** Gate đã đạt trên CI Linux thật: **100 lần SIGKILL** giữa lúc commit → 12.164 commit, `git fsck --full --strict` sạch, cây sạch. Commit 500 file: **65 ms**. Chaos 100 lần tìm ra 2 lỗi lock mồ côi (ADR-019).

### Việc
`git init`, auto-commit debounce, xem history, restore 1 note về bản cũ. **Chưa có remote.**

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Integration | Sửa 5 note → commit | Đúng 1 commit, không có `.tmp` trong tree |
| **Data loss** | Kill app (SIGKILL) giữa lúc commit | Repo không hỏng; mở lại `fsck` sạch |
| **Data loss** | File đổi bên ngoài khi có thay đổi chưa commit | Cảnh báo, không âm thầm ghi đè |
| Integration | Restore 1 note về commit cũ | Chỉ note đó đổi, note khác nguyên vẹn |
| Edge | Vault đã có `.git` của user (nhiều commit, `.gitignore` riêng) | Không xoá `.git`, không sửa `.gitignore` của user |
| Edge | Vault là subfolder của repo lớn hơn | Phát hiện + cảnh báo, không commit lung tung |
| Edge | File bị đổi tên/xoá ngoài app | Commit ghi nhận đúng rename/delete |
| Perf | Commit 500 file | < 2s |
| Chaos | 100 lần kill ngẫu nhiên rồi `git fsck` | Luôn sạch |

### Gate
`git fsck` sạch sau chaos test. **Không đạt → cấm làm M6.** Push dữ liệu hỏng lên remote là lỗi không cứu được.

---

## M5.5 — Backend: danh tính (Tuần 4–6) 🟡 **code xong 2026-11-25** (`docs/M5.5.md`)

Spec: `docs/BACKEND.md`. **B1 (đổi 2026-11-26): TypeScript + Node + SQLite** (ADR-022) · **B2: chưa verify vẫn dùng local được**. Server auth đã xong (`backend/`, 66 test + smoke 18/18); còn UI đăng nhập + provider email.

### Việc
- Đăng ký / verify email / đăng nhập / quên + đặt lại mật khẩu / refresh session.
- Bảng `users`, `sessions`, `auth_tokens`; Argon2id; rate limit.
- Endpoint `/me`, `/me/devices`.
- Client: màn Onboarding 5 bước + lưu refresh token trong **keyring**.

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Unit | Đăng ký → verify → login | Vào được; verify sai/ hết hạn bị chặn |
| Unit | Login sai 10 lần | Bị rate limit, không lộ email có tồn tại hay không |
| Unit | Refresh rotate | Token cũ dùng lại → revoke cả họ token |
| Unit | Reset mật khẩu | Đổi được, **mọi session cũ bị revoke** |
| Security | Grep DB | Không có mật khẩu thô, không có refresh token thô (chỉ hash) |
| Security | Log server | Không chứa `Authorization`, mật khẩu, token |
| Edge | Mất mạng sau khi đã login | Vẫn mở app + viết note local bình thường |
| Edge | Cài máy mới khi offline | Chặn có thông báo rõ (không crash) |

### Gate
Không có plaintext secret trong DB/log + reset thu hồi được session.

---

## M6a — Team: tạo / mời / join / role (Tuần 6–7) 🟡 **gate đạt 2026-11-25** (`docs/M6a.md`)

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Unit | Invite token | Dùng 1 lần, hết hạn 7 ngày → từ chối |
| Unit | Join sai email (nếu B3 = bắt buộc email) | Từ chối |
| Unit | Role viewer gọi API mint token | 403 |
| Security | Đoán `team_id` của team khác | 404/403, không lộ tồn tại |
| Security | Xoá member | Token đã cấp hết hiệu lực trong ≤ 1h, lần mint sau bị chặn |
| Edge | Owner rời team | Phải chuyển owner trước, không để team mồ côi |

### Gate
Không có đường nào mint token cho người không phải member.

---

## M6b — GitHub App: tạo repo + mint token (Tuần 7–8) 🟡 **server xong 2026-11-25** (`docs/M6b.md`)

### Test
| Loại | Ca | Kỳ vọng |
|---|---|---|
| Unit | `state` bị sửa / hết hạn | Từ chối callback |
| Unit | `installation_id` của người khác | Từ chối, không gắn vào team |
| Integration | Tạo repo | Private, `auto_init:false`, có commit đầu tiên từ client |
| **Security** | Token trả về client | Chỉ mở đúng 1 repo, hết hạn ≤ 1h, không có quyền admin |
| Security | Uninstall App (webhook) | Team chuyển trạng thái "mất kết nối", không crash |
| Edge | Owner revoke quyền giữa phiên | Push fail có thông báo, note local vẫn an toàn |
| Manual | 2 máy cùng team | Máy B thấy commit mới < 15s; push chéo không conflict ngoài dự kiến |

### Gate
Token không vượt quá 1 repo + không tồn tại case mất note local khi GitHub lỗi.

---

## M6c — Repo cá nhân (multi-device) (Tuần 8) 🟡 **code xong 2026-11-26** (`docs/M6c.md`)

- Banner "Mở trên thiết bị khác?" chỉ hiện sau khi có note đầu tiên, không chặn việc viết.
- Tạo repo cá nhân qua cùng GitHub App (ADR-017).
- Máy thứ 2 đăng nhập → thấy repo → clone → có toàn bộ note.
- Xoá repo trên GitHub → app hạ cấp về local, **không mất note trên máy**.

### Gate
Không có scenario nào login/logout làm mất note local.


---

## M7 — Conflict UI (Tuần 5) 🟡 **gate đạt 2026-11-25** (`docs/M7.md`)

### Test
- 2 clone sửa **cùng 1 dòng** → 3 pane, resolve sạch, không còn conflict marker.
- 2 clone sửa **2 note khác nhau** → auto fast-forward, **không** hiện conflict.
- 2 clone kéo **cùng 1 thẻ** sang 2 cột → conflict 1 dòng frontmatter, resolve 1 click.
- Bấm Hủy giữa conflict → `merge --abort`, repo về trạng thái trước.
- Crash khi đang merge → mở lại phát hiện `MERGE_HEAD`, hỏi user.

### Gate
Không tồn tại đường code nào tự động `git reset --hard`.

---

## M8 — Ảnh & đính kèm (Tuần 5 cuối) 🟡 **lõi xong 2026-11-25** (`docs/M8.md`)

- Paste clipboard → `.assets/2026/11/<sha1>.webp` → chèn link đúng vị trí caret.
- Paste cùng ảnh 2 lần → 1 file (dedupe theo hash).
- Ảnh 12MB → nén < 1MB, giữ tỉ lệ.
- File `.exe` đổi tên `.png` → từ chối, không crash.
- File > 100MB → chặn trước khi push, báo đường dẫn.
- Ảnh bị xoá khỏi `.assets/` → placeholder, không crash editor.

---

## M9 — Đóng gói & phát hành (Tuần 6)

- Installer Windows (xử lý SmartScreen), macOS notarize, AppImage/deb.
- Máy **chưa cài Git** → chạy đầy đủ (không shell ra `git` binary).
- Update v1.0 → v1.0.1: index migrate, không hỏng.
- Gỡ app **không** xoá vault.
- Test Windows 10/11, macOS Intel/ARM, Ubuntu 22/24.

---

## Sau v1 (chưa lên lịch)

| Ưu tiên | Việc |
|---|---|
| v1.1 | Nhập PAT (dùng với GitLab/Gitea/self-host), template note, tag pane |
| v1.2 | Graph view (force-graph), daily note, quick switcher nâng cao |
| v2 | Webhook relay để sync < 1s, phân quyền theo team, audit log |
| v2 | Nhiều vault cùng lúc, share view config, export PDF |
| v3 | CRDT co-editing (Loro/Yrs) — chỉ khi có nhu cầu thật |

---

## Fast-track (nếu cần demo trong 1 tuần)

Chỉ làm: M1 + M5-lite (`init` + commit, chưa restore) + M6 phần push.

Bỏ tạm: M2, M3, M4, M7, M8.

Rủi ro: không kiểm chứng được giá trị cốt lõi (Table/Kanban từ frontmatter) — chỉ nên dùng để demo, không phát hành.
