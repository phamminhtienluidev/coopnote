# Phase 0 — Báo cáo thực hiện

Ngày: 2026-11-24 · Máy: Windows, ổ `D:\coopnote` · Trạng thái: **PASS**
Tên sản phẩm: **coopnote** · identifier `app.coopnote.desktop` (ADR-014)

## Kết quả kiểm chứng (chạy thật, không phải ước lượng)

| Bước | Lệnh | Kết quả |
|---|---|---|
| Cài dependency FE | `npm install` | ✅ 90 package |
| Typecheck | `npx tsc --noEmit` | ✅ 0 lỗi |
| Build FE | `npm run build` | ✅ 1586 module · 255KB JS · 38KB CSS + font self-host |
| Fixtures | `node scripts/seed-fixtures.mjs` | ✅ 30 file · 23 note hợp lệ |
| Unit test lõi | `cargo test -p coopnote-core` | ✅ **19/19 pass** |
| Clippy | `cargo clippy --workspace --all-targets -- -D warnings` | ✅ exit 0 |
| Format | `cargo fmt --all -- --check` | ✅ exit 0 |
| Build app | `cargo build` | ✅ `target/debug/coopnote.exe` (213MB debug) |
| **Smoke test** | chạy `coopnote.exe` | ✅ cửa sổ mở, title `coopnote`, process sống |
| UI (browser) | Playwright + Vite dev | ✅ light/dark, palette `Ctrl K`, thu gọn sidebar `Ctrl B` |

Bug thật đã phát hiện và sửa trong quá trình test:
- `normalize_value` sinh `api,  spec` (2 dấu cách) → sửa thành split + trim + join.
- Test fs thiếu tạo `.git/hooks` → sửa fixture.
- `AppError::serialize` trả nhầm `Result` alias → dùng `std::result::Result`.

## Kiến trúc đã điều chỉnh trong Phase 0

Tách **`src-tauri/core`** = `coopnote-core` (workspace member): vault, dialect, auth store.
Không phụ thuộc Tauri → test chạy sạch, không cần WebView2.

Lý do phát hiện: test binary của crate Tauri link `WebView2Loader.dll` và runtime MinGW, chạy
liền fail `STATUS_ENTRYPOINT_NOT_FOUND`. Tách crate là cách đúng, không phải workaround.

## Vấn đề môi trường đã xử lý

| Vấn đề | Xử lý |
|---|---|
| Không có MSVC linker (`exit 1602/5004` do UAC) | Dùng **GNU toolchain** + MinGW-w64 (WinLibs) — xem ADR-012 |
| Smart App Control chặn `rustfmt`, `rustc` GNU, binary tự build | Người dùng tắt SAC (`VerifiedAndReputablePolicyState = 0`) |
| `cdylib` không link được bằng MinGW (`export ordinal too large`) | `crate-type = ["rlib"]` (desktop-only; mobile dùng MSVC) |
| Font tiếng Việt rơi về Times New Roman | Self-host `@fontsource/*`, bỏ Google Fonts CDN, siết CSP |
| Thiếu `icons/icon.ico` | `scripts/gen-icon.mjs` sinh PNG → `npx tauri icon` |

## Đã có gì

**Rust core (`coopnote-core`)**
- `vault::fs::atomic_write` — ghi `.tmp` → fsync → rename, không để file 0 byte.
- `vault::fs::resolve_in_root` — chặn absolute path và `..`.
- `vault::fs::list_markdown` — bỏ `.git`, dot-dir, `node_modules`, `target`, `dist`.
- `vault::dialect::parse` — frontmatter (CRLF, BOM, YAML hỏng không panic), `canonical()` idempotent.
- `vault::Vault` — tree / read / save / info, `id` ổn định khi thiếu frontmatter.
- `auth::store::SecretStore` + `MemoryStore` (M6 thay bằng keyring).

**Tauri shell**
- 8 command: `vault_open`, `vault_info`, `vault_tree`, `note_read`, `note_save`, `search`, `sync_status`, `auth_status`.
- `AppState` giữ vault trong `Mutex<Option<Vault>>` — dùng được khi chưa mở vault.

**UI**
- App shell 3 vùng (sidebar 272 · workspace · status bar 30), command palette, light/dark.
- Chế độ Đọc/Nguồn trong DocView — nền tảng cho source mode (ADR-010).
- Font self-host: IBM Plex Sans + JetBrains Mono (đủ subset vietnamese).

## Ảnh chụp

- `docs/screenshots/phase0-light.png`
- `docs/screenshots/phase0-dark.png`
- `docs/screenshots/phase0-palette.png`

## Việc tiếp theo (M1)

1. `cargo add notify notify-debouncer-full comrak` (trong `core`).
2. `core::vault::watch` → phát event `vault:changed` (debounce 800ms).
3. TipTap editor thật + autosave + **test round-trip idempotent** (gate M1).
4. Test IME tiếng Việt (Telex/VNI) ngay trong M1, không để cuối.
