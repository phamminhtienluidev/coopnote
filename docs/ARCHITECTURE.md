# Kiến trúc hệ thống — coopnote

Cập nhật: 2026-11-24 · Trạng thái: **đã chốt cho v1**

---

## 1. Mục tiêu / Phi mục tiêu

**Mục tiêu v1**

- Đăng nhập bắt buộc bằng email + mật khẩu (verify + reset qua email).
- Mở một thư mục bất kỳ trên máy, hiển thị và sửa `.md` như Obsidian.
- Đọc YAML frontmatter → hiển thị dưới dạng Table và Kanban, sửa ngược lại vào file.
- Team: tạo team → backend tạo repo private trên GitHub của owner → mời/join member.
- Member **không** cần tài khoản GitHub; họ chỉ cần tài khoản coopnote.
- Đồng bộ qua Git, tự phát hiện thay đổi từ xa; không cần cài Git trên máy.

**Phi mục tiêu v1 (cố tình cắt)**

- Co-editing thời gian thực (CRDT/WebSocket).
- Mobile app, web app.
- Plugin system, marketplace.
- AI, graph view, publish web, Git LFS.
- Người dùng phổ thông không có tài khoản GitHub (xem ADR-011).

---

## 2. Nguyên tắc thiết kế

| # | Nguyên tắc | Hệ quả kỹ thuật |
|---|---|---|
| 1 | Markdown là source of truth | Index DB là **disposable**, rebuild 100% từ `.md` |
| 2 | Local-first thật | Không có network/auth nào chặn việc mở app và gõ |
| 3 | Không mất dữ liệu | Ghi atomic, không `reset --hard`, mọi overwrite phải qua UI xác nhận |
| 4 | Ranh giới cứng Rust ↔ UI | UI không tự I/O, mọi thao tác qua IPC command |
| 5 | Ít dependency nặng | Bỏ Tantivy, dùng SQLite FTS5 |

---

## 3. Sơ đồ tầng

```
┌──────────────────────────────────────────────────────┐
│  UI (React + TS)  — chỉ hiển thị + thu thập ý định   │
│  Editor · Table · Kanban · Search · Conflict · Sync  │
└───────────────────────┬──────────────────────────────┘
                        │ Tauri IPC (commands / events)
┌───────────────────────┴──────────────────────────────┐
│  Rust core (Tauri 2)                                 │
│                                                      │
│  commands/    ← hợp đồng IPC, không chứa logic       │
│  vault/       ← đọc/ghi file, watch, dialect MD      │
│  index/       ← parse frontmatter, SQLite + FTS5     │
│  git/         ← commit, fetch, push, merge (git2)    │
│  auth/        ← session, keyring (backend ở M5.5)    │
│  assets/      ← ảnh, nén, hash, dedupe               │
└───────────────────────┬──────────────────────────────┘
                        │
        ┌───────────────┴────────────────┐
        │                                │
   <vault>/  (git repo)          %APPDATA%/coopnote/
   .md, .assets, .vault/         index.sqlite, cache/, session

                        │ HTTPS (JSON, qua Rust core)
┌───────────────────────┴──────────────────────────────┐
│  Backend (KHÔNG lưu nội dung note)                   │
│  auth · session · teams · memberships · invites      │
│  GitHub App private key → mint installation token     │
└───────────────────────┬──────────────────────────────┘
                        │ GitHub App API
┌───────────────────────┴──────────────────────────────┐
│  GitHub — repo private của owner (team) hoặc user    │
│  (nội dung note chỉ nằm ở đây + trên máy user)       │
└──────────────────────────────────────────────────────┘
```

Client push/pull **trực tiếp** lên GitHub bằng token backend cấp (≈1h, scoped 1 repo).
Backend không proxy git → không thành điểm nghẽn và không thấy nội dung note.

Spec backend: `docs/BACKEND.md` · quyết định: ADR-015/016/017.

---

## 4. Tech stack và lý do chọn

**Backend (Rust)**

| Việc | Crate | Lý do |
|---|---|---|
| Git | `git2` (libgit2) | API trưởng thành cho merge/auth/credential. `gix` để v2 |
| Watch file | `notify` + `notify-debouncer-full` | Debounce, tránh loop khi app tự ghi |
| Markdown | `comrak` | GFM table, frontmatter, AST đầy đủ |
| Frontmatter | `gray_matter` | Tách YAML an toàn |
| Index/Search | `rusqlite` (bundled) + FTS5 | Đủ nhanh tới 100k note, bớt 1 format file |
| Ảnh | `image` | Nén `.webp` trước khi ghi |
| HTTP | `reqwest` (rustls) | Gọi backend coopnote + GitHub REST |
| Token | `keyring` | Windows Credential Manager / macOS Keychain |
| Serialize | `serde`, `serde_json` | IPC + config |
| Thời gian/ID | `chrono`, `ulid` | `id` ổn định khi rename file |
| Test | `nextest`, `proptest`, `insta`, `wiremock` | round-trip, golden file, mock API |

**Frontend**: React + TypeScript + Vite · `@tiptap/react` (M1) · `dnd-kit` (M3) · `@tanstack/react-table` (M3) · `@tanstack/react-query` · Tailwind 4 · `@fontsource/*` (self-host, offline).

**Không dùng**: Tantivy (v1), Yjs/Loro (v1), gix (v1), Electron, Google Fonts CDN.

---

## 5. Cấu trúc thư mục dự án

```
coopnote/
├─ README.md
├─ docs/                      ARCHITECTURE · ROADMAP · DECISIONS · PHASE-0
├─ design-system/             MASTER.md + pages/app-shell.md
├─ src-tauri/
│  ├─ Cargo.toml              workspace (root package + member "core")
│  ├─ tauri.conf.json
│  ├─ core/                   ← LÕI: không phụ thuộc Tauri
│  │  └─ src/
│  │     ├─ lib.rs
│  │     ├─ error.rs          AppError → {code,message,hint}
│  │     ├─ vault/            mod · fs(atomic write) · dialect(Markdown)
│  │     └─ auth/             mod · store(SecretStore trait)
│  └─ src/                    ← SHELL Tauri: mỏng, chỉ IPC + wiring
│     ├─ main.rs
│     ├─ lib.rs               run(), generate_handler!
│     ├─ state.rs             AppState { vault, secrets }
│     └─ commands/            validate + gọi core
├─ src/                       (React)
│  ├─ main.tsx
│  ├─ app/                    App, TopBar
│  ├─ features/
│  │  ├─ explorer/            cây file
│  │  ├─ editor/              DocView + markdown-lite (TipTap ở M1)
│  │  ├─ palette/             command palette
│  │  └─ sync/                status bar
│  └─ lib/                    ipc wrapper, types, mock
├─ tests/
├─ fixtures/
│  ├─ vault-small/            30 file, 23 note hợp lệ
│  └─ gen-vault.mjs           sinh vault N note
└─ scripts/                   seed-fixtures · gen-vault · gen-icon
```

**Ranh giới quan trọng:** `core` không biết gì về Tauri/GUI → unit test chạy được ở mọi môi trường,
và UI có thể thay mà lõi không đổi. Mọi test nghiệp vụ dùng `cargo test -p coopnote-core`.

---

## 6. Vị trí dữ liệu lúc chạy

```
<vault>/                          ← chính là git repo; Obsidian mở được
  notes/*.md
  .assets/2026/11/<sha1>.webp     ← tên theo hash nội dung → không bao giờ trùng
  .vault/views/*.json             ← cấu hình Table/Kanban (COMMIT, để team share)
  .git/

%APPDATA%/app.coopnote.desktop/vaults/<hash-of-abs-path>/
  index.sqlite                    ← metadata + props + links + FTS5
  cache/thumbs/
```

Quy tắc: **index DB và token không bao giờ vào repo.** Index là binary, mỗi lần ghi sẽ tạo diff rác và conflict vô nghĩa; nó luôn rebuild được.

---

## 7. Data model

### 7.1 Một note = một file

```markdown
---
id: 01JC8Q7K3M9X2P
title: Thiết kế API thanh toán
status: doing
assignee: [pham]
due: 2026-11-30
tags: [api, spec]
---

Nội dung markdown...
```

- `id` là ULID, sinh **một lần**, không đổi khi rename/move → link `[[...]]` không gãy.
- Frontmatter thiếu `id` → app sinh và ghi lại đúng 1 lần.
- Thuộc tính lạ (key user tự thêm) được giữ nguyên, không bị strip.

### 7.2 SQLite schema

```sql
CREATE TABLE notes(
  id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL,
  mtime INTEGER, size INTEGER, hash TEXT,
  title TEXT, status TEXT, body TEXT
);
CREATE TABLE props(note_id TEXT, key TEXT, value TEXT, PRIMARY KEY(note_id,key));
CREATE TABLE links(src_id TEXT, dst_raw TEXT, dst_id TEXT);  -- dst_id NULL = link mồ côi
CREATE TABLE views(id TEXT PRIMARY KEY, name TEXT, kind TEXT, config TEXT);
CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, content='notes', content_rowid='id');
```

`props` dạng EAV: user thêm cột mới không cần `ALTER TABLE` (giống Notion).

### 7.3 View config (`.vault/views/*.json`)

```json
{ "kind": "kanban", "source": "notes/", "groupBy": "status",
  "columns": ["todo","doing","done"], "cardFields": ["assignee","due"] }
```

---

## 8. Luồng chính

### 8.1 Gõ và lưu

```
keystroke → debounce 800ms → serialize markdown → atomic write (.tmp → rename)
          → emit vault:changed → incremental re-index (chỉ file đó)
```

Chỉ ghi file khi **thực sự** có thay đổi (so sánh hash) → không tạo commit rác.

### 8.2 Commit / push

```
debounce 20s hoặc Ctrl+S        → git commit (message auto)
bấm Đồng bộ / auto-sync bật     → git push
```

### 8.3 Nhận thay đổi từ xa

```
mỗi 10s: git fetch (chỉ vài KB) → so sánh OID
├─ fast-forward  → checkout + re-index chỉ file trong diff tree → emit sync:status
└─ không FF      → emit sync:status("có thay đổi từ đồng đội") → user chọn Merge / Rebase / Xem diff
```

### 8.4 Conflict

- Mỗi note là một file → conflict khu trú trong 1 file.
- Kanban move chỉ sửa 1 dòng frontmatter → conflict vài byte.
- UI 3 pane (base/ours/theirs) + chọn theo từng block. **Không** hiển thị `<<<<<<<`.
- Hủy → `git merge --abort`, không để trạng thái nửa vời.

### 8.5 Đăng nhập + tạo repo

```
Đăng nhập (M5.5)
  POST /auth/login → access JWT (15m) + refresh (30 ngày, rotate)
  refresh → keyring; access → memory

Tạo repo team (M6a/M6b)
  POST /teams → team_id
  mở browser: github.com/apps/<app>/installations/new?state=<HMAC(team_id,nonce)>
  GitHub → backend /github/setup?installation_id=…&state=…
  backend: mint installation token → POST repo private → lưu repos
  app: repo_token(repo_id) → lease ~1h → push commit đầu tiên

Tạo repo cá nhân (M6c)
  cùng luồng, nhưng gắn user_id thay vì team_id
```

Idempotent: bấm lại không tạo repo trùng — `repos` unique trên (`teams.id`) và (`users.id`).

---

## 9. Hợp đồng IPC

**Commands** (UI → Rust, mỏng, không logic)

```rust
// Vault / note (Phase 0 — đã có)
vault_open(path) -> VaultInfo
vault_tree() -> Vec<TreeNode>
note_read(id) -> NoteDoc
note_save(id, md) -> SaveResult{mtime, hash}
prop_set(note_id, key, value_json) -> ()
view_save(view) -> ()
assets_import(path_or_bytes) -> AssetRef{url, width, height}
search(q, limit) -> Vec<Hit>
sync_status() -> SyncStatus
sync_push() / sync_pull() -> SyncStatus
conflict_list() / conflict_resolve(file, choice) -> ()

// Auth (M5.5 — đi qua reqwest trong core, KHÔNG dùng fetch ở webview)
auth_register(email, password, display_name) -> ()
auth_verify(email, code) -> ()
auth_login(email, password, device_name) -> Session{display_name, expires_at}
auth_refresh() -> Session
auth_logout() -> ()
auth_status() -> AuthStatus{signed_in, email, verified}
device_list() / device_revoke(id) -> ()

// Team + repo (M6a/M6b)
team_list() -> Vec<Team>
team_create(name) -> Team
team_invite(team_id, email, role) -> InviteLink
team_join(token) -> Team
team_members(team_id) -> Vec<Member>
repo_bind(team_id_or_personal) -> RepoRef{full_name, default_branch}
repo_token(repo_id) -> TokenLease{token, expires_at}
```

**Events** (Rust → UI)

```rust
vault:changed      { paths }
index:progress     { done, total }
sync:status        { state, incoming, ahead, behind }
auth:state         { state }       // signed_out | signed_in | expired
team:changed       { team_id }
error              { code, message, hint }
```

Nguyên tắc: không truyền nội dung lớn qua IPC theo chiều UI→Rust; UI gửi ý định, Rust đọc/ghi.

---

## 10. Bảo mật

| Rủi ro | Biện pháp |
|---|---|
| Token lộ qua file/log | Refresh token trong `keyring`; access token trong memory; log redact |
| Mật khẩu | Argon2id, không log, không gửi qua lại sau khi hash |
| Markdown độc hại (XSS) | Render qua AST đã sanitize; cấm raw HTML từ file (trừ whitelist) |
| Repo hỏng / path traversal | Validate mọi path nằm trong vault root; `..` bị chặn |
| Ảnh giả mạo (`.exe` đổi `.png`) | Kiểm tra magic bytes bằng `image` decode thật |
| Push nhầm repo | Hiện rõ `owner/repo` trước lần push đầu; lưu `remote` trong config |
| Mất dữ liệu khi ghi | Atomic write + `git fsck` khi khởi động nếu phát hiện tắt đột ngột |
| Token GitHub bị đánh cắp | Installation token ≤1h, scoped đúng 1 repo, không lưu DB, không gửi qua webview |
| Lộ link mời | Token 1 lần, 7 ngày, hash trong DB, gắn email nếu B3 = bắt buộc |
| Dò email tồn tại | `login` sai và `forgot` luôn trả cùng kết quả |

---

## 11. Ngân sách hiệu năng (đo trên vault 10k note)

| Thao tác | Mục tiêu |
|---|---|
| Cold index toàn bộ | < 10s |
| Warm start | < 800ms |
| Incremental re-index 1 file | < 50ms |
| Search FTS5 | < 100ms |
| Gõ phím → caret vẽ | < 16ms |
| Commit 500 file | < 2s |
| RAM idle | < 200MB |
| Kéo thẻ Kanban → file đổi | < 300ms |

---

## 12. Rủi ro lớn nhất

1. **Round-trip Markdown không idempotent** (TipTap làm mất định dạng lạ) → giải pháp: định nghĩa "dialect", file ngoài dialect mở ở source mode, test `proptest` idempotent.
2. **Data loss do app** → gate M5 không được vượt nếu `git fsck` fail.
3. **IME tiếng Việt** trong editor → test Telex/VNI ngay M1, không để cuối.
4. **Backend trở thành bề mặt tấn công mới** (mật khẩu, token, invite) → test bảo mật ở M5.5 là gate, không phải "làm sau".

Chi tiết cách chặn từng rủi ro: xem `docs/ROADMAP.md`.
