# coopnote

Ứng dụng ghi chú cho **team làm việc trên tài liệu**, kết hợp:

- **Obsidian**: dữ liệu là file `.md` thuần trên ổ cứng, không khoá vào cloud.
- **Notion**: metadata (YAML frontmatter) được index thành Table / Kanban / filter.
- **GitHub**: đồng bộ qua Git — nhưng **member không cần tài khoản GitHub**.

Luồng chính: đăng nhập bằng email → viết ghi chú ngay (local) → khi cần chia sẻ mới tạo team,
backend tạo repo private trên GitHub của owner và cấp token ngắn hạn cho từng thành viên.

> Trạng thái: **Phase 0 → M5 xong (gate đạt)** — editor, autosave, watcher, round-trip có property test, index SQLite + FTS5 (tìm không dấu), Table/Kanban, backlinks, Git local (commit/lịch sử/khôi phục 1 file, chống ghi đè file bị sửa ngoài, tự phục hồi lock sau crash, chaos 100× `kill -9` + `git fsck` sạch trên CI). Backend auth (M5.5): server TypeScript + Node + SQLite (66 test) và client trong app (Rust `ureq` + keyring + màn đăng nhập). Chưa deploy lên server công khai; chưa cấu hình server (biến môi trường `COOPNOTE_API_URL` hoặc Cài đặt trong app) thì app chạy local.
>
> Build/installer làm trên GitHub Actions (`.github/workflows/build.yml`) — artifact Windows/macOS/Linux; CI 3 OS: `.github/workflows/ci.yml`.

## Tài liệu

| File | Nội dung |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc, tech stack, data model, IPC, ngân sách hiệu năng |
| [docs/BACKEND.md](docs/BACKEND.md) | Spec backend: auth, team, invite, GitHub App, mint token, bảo mật |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Lộ trình M0 → M9 + M5.5/M6a-c, test gate từng mốc |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 20 ADR + câu hỏi còn mở |
| [docs/PHASE-0.md](docs/PHASE-0.md) | Báo cáo Phase 0 kèm kết quả kiểm chứng |
| [docs/M1.md](docs/M1.md) | Báo cáo M1: editor, watcher, round-trip, bug đã sửa |
| [docs/M2.md](docs/M2.md) | Báo cáo M2: index SQLite, sync incremental, rebuild |
| [docs/M3.md](docs/M3.md) | Báo cáo M3: Table/Kanban, sửa 1 dòng frontmatter, hoàn tác |
| [docs/M4.md](docs/M4.md) | Báo cáo M4: FTS5, backlinks, link mồ côi |
| [docs/M5.md](docs/M5.md) | Báo cáo M5: Git local, chaos gate `git fsck`, 2 bug cross-platform |
| [docs/M5.5.md](docs/M5.5.md) | Báo cáo M5.5: API auth (Node + SQLite), Argon2id, refresh rotate, client keyring, 16+5 test |
| [docs/M6a.md](docs/M6a.md) | Báo cáo M6a: team, invite theo email (B3), role, chuyển owner, 18 test |
| [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md) | Deploy backend (Node + SQLite) trên VPS/máy dev — đường chạy chính |
| [docs/GOOGLE-LOGIN.md](docs/GOOGLE-LOGIN.md) | Đăng nhập Google: luồng PKCE, quy tắc liên kết tài khoản, trạng thái triển khai |
| [docs/GITHUB-APP.md](docs/GITHUB-APP.md) | Tạo GitHub App (manifest flow) + quyền tối thiểu |
| [docs/M8.md](docs/M8.md) | Báo cáo M8: lưu ảnh an toàn, dedupe SHA-1, nén, markdown portable |
| [docs/M6b.md](docs/M6b.md) | Báo cáo M6b: App JWT, bind repo, mint token 1 repo, webhook, 15 test |
| [docs/SYNC-UX.md](docs/SYNC-UX.md) | Đánh giá ảnh hưởng người dùng của luồng sync qua App token |
| [docs/M7.md](docs/M7.md) | Báo cáo M7: pull/push/merge/conflict, abort, phát hiện merge dở, 7 test |
| [docs/M6c.md](docs/M6c.md) | Báo cáo M6c: repo cá nhân, installation_links, token theo chủ sở hữu |
| [design-system/coopnote/MASTER.md](design-system/coopnote/MASTER.md) | Token thiết kế |
| [design-system/coopnote/pages/app-shell.md](design-system/coopnote/pages/app-shell.md) | Override cho app shell |

## Yêu cầu môi trường

- Node 22+
- Rust stable
- **Trên Windows, chọn 1 trong 2:**
  - *MSVC (chuẩn, dùng cho CI/bản phát hành)*: Visual Studio Build Tools + workload *Desktop development with C++*
  - *GNU (nhẹ, không cần admin)*: toolchain `stable-x86_64-pc-windows-gnu` + MinGW-w64 (`gcc` trong PATH). Đặt override theo thư mục:
    ```powershell
    rustup override set stable-x86_64-pc-windows-gnu --path D:\coopnote
    ```
- **Smart App Control phải Off** trên Windows nếu bật — nó chặn binary không chữ ký do rustup tải về và binary do bạn tự build.
- WebView2 (có sẵn trên Win 10/11)

## Chạy

```bash
npm install

# UI thuần trong browser (dùng mock, không cần Rust)
npm run dev

# App desktop thật (Rust + IPC)
npm run tauri dev
```

## Kiểm tra

```bash
npm run typecheck
npm run build

cd src-tauri
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test -p coopnote-core      # test nghiệp vụ, không cần WebView2
cargo build                      # build app
```

## Fixtures

```bash
# vault nhỏ, phủ case biên (frontmatter hỏng, unicode, CRLF, file ngoài dialect…)
node scripts/seed-fixtures.mjs

# vault lớn để đo hiệu năng
node scripts/gen-vault.mjs 10000 fixtures/vault-10k
```

## Cấu trúc

```
src-tauri/
  core/       LÕI: vault, markdown dialect, auth store — không phụ thuộc Tauri
  src/        SHELL Tauri: commands (IPC mỏng), state, lib.rs
src/
  app/        App shell, TopBar
  features/   explorer · editor · palette · sync
  lib/        ipc bridge, types, mock
```

## Nguyên tắc bất biến

1. File `.md` là **source of truth**. Index DB xoá được, dữ liệu không mất.
2. Không có thao tác nào của app được **âm thầm** ghi đè hoặc xoá dữ liệu người dùng.
3. Đã đăng nhập thì app phải dùng được **khi offline** — mất mạng không được chặn việc đọc/ghi note.
4. Không bao giờ `git reset --hard` tự động.
5. Mọi I/O đi qua Rust; UI không tự đọc/ghi file.
6. Backend **không** lưu nội dung note và **không** lưu token GitHub dài hạn.
