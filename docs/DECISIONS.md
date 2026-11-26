# Quyết định kiến trúc (ADR) — coopnote

Mỗi mục: bối cảnh → quyết định → hệ quả. Đổi quyết định thì sửa file này, không sửa ngầm trong code.

---

## ADR-001 · Rust core + Tauri 2 cho UI

**Trạng thái:** Đã chốt (2026-11-24)

**Bối cảnh:** Cần app desktop nhẹ, local-first, có editor rich-text kiểu Notion.

**Quyết định:** Rust cho toàn bộ logic (git, file, index, search, ảnh, auth). UI là React/TypeScript chạy trong Tauri 2.

**Lý do:**
- Rust chưa có editor WYSIWYG Markdown trưởng thành → tự viết tốn 6–12 tháng cho 1 người.
- Giá trị cạnh tranh nằm ở git engine + database trên Markdown, không ở việc tự vẽ caret.
- Tauri dùng WebView hệ điều hành → installer ~10MB, không bundle Chromium như Electron.

**Hệ quả:** ~70–80% logic là Rust. Ranh giới IPC phải giữ cứng (UI không I/O).

**Đã cân nhắc & loại:** GPUI / Dioxus / Slint (thuần Rust) — thời gian tới MVP ước 8–14 tháng. Electron — RAM và kích thước tệ hơn hẳn.

---

## ADR-002 · Markdown là source of truth

**Trạng thái:** Đã chốt

**Quyết định:** Nội dung thật nằm trong `.md`. Không có database nào là nguồn chính.

**Hệ quả:**
- Index SQLite là **disposable** — xoá được, rebuild từ file.
- User rời app vẫn còn nguyên dữ liệu, mở được bằng Obsidian/VS Code.
- Mọi tính năng mới phải trả lời được: "thông tin này lưu vào `.md` ở đâu?"

**Đã loại:** lưu block trong JSON/CRDT làm nguồn chính (như Notion) — phá vỡ cam kết local-first.

---

## ADR-003 · Index DB và token nằm ngoài vault

**Trạng thái:** Đã chốt

**Quyết định:** `index.sqlite`, cache ảnh, token đặt ở `%APPDATA%/app.coopnote.desktop/vaults/<hash>/`.

**Lý do:** DB binary trong repo → diff rác mỗi lần ghi, conflict không thể resolve, phình repo.

**Hệ quả:** Mất index khi đổi máy → index lại (chấp nhận được, vài giây).

**Ngoại lệ:** `.vault/views/*.json` **nằm trong** repo — cấu hình Kanban/Table cần share cho team, và nó là text nhỏ, ít conflict.

---

## ADR-004 · `git2` (libgit2) thay vì `gix` cho v1

**Trạng thái:** Đã chốt cho v1

**Lý do:** `git2` có API merge/auth/credential trưởng thành. `gix` nhanh hơn nhưng API còn biến động → rủi ro giữa dự án.

**Hệ quả:** Bọc sau module `git/` để đổi engine ở v2 mà không đụng phần còn lại. Không shell ra binary `git` (để chạy được trên máy chưa cài Git).

---

## ADR-005 · Auth v1: OAuth App + device flow

**Trạng thái:** ⚠️ **Bị thay thế bởi ADR-015/016** (nghiệp vụ mới: đăng nhập email, GitHub App thay OAuth App)

**Bối cảnh (lịch sử):** Cần đăng nhập GitHub từ desktop app mà không nhúng client secret / private key, không cần backend.

**Quyết định (lịch sử):** OAuth App + device flow, token trong `keyring`, scope `repo`.

**Lý do (lịch sử):** Docs GitHub ghi rõ app desktop nên dùng device flow; đúng flow `gh auth login`.

**Vì sao bị thay thế:** nghiệp vụ chốt lại là user đăng nhập bằng email, và member của team
không được bắt tạo tài khoản GitHub → cần backend + GitHub App. Xem ADR-015, ADR-016.

---

## ADR-006 · SQLite FTS5 thay vì Tantivy

**Trạng thái:** Đã chốt cho v1

**Lý do:** FTS5 đủ nhanh tới ~100k note; bớt 1 dependency nặng, bớt 1 format file phải quản lý, không phải sync index riêng.

**Hệ quả:** Nếu sau này cần ranking phức tạp / highlight nâng cao → thêm Tantivy như index phụ, không thay FTS5.

**Lưu ý:** phải chốt tokenizer cho tiếng Việt (`unicode61 remove_diacritics 2`) ở M4 và test `nghieng` ↔ `nghiêng`.

---

## ADR-007 · Đăng nhập là tuỳ chọn, không phải điều kiện

**Trạng thái:** ⚠️ **Bị thay thế bởi ADR-016** (đăng nhập bắt buộc)

**Quyết định (lịch sử):** Mở app → tạo/mở vault → dùng được ngay. Đăng nhập là bước riêng, có thể bỏ qua.

**Hệ quả còn giữ lại:** toàn bộ hạ tầng vẫn phải chạy được khi **offline** và khi **chưa cấu hình
remote** — không có case nào app chặn việc đọc/ghi file. Điều này vẫn đúng sau ADR-016
(đã có session thì viết offline bình thường).

---

## ADR-008 · Ghi file atomic

**Trạng thái:** Đã chốt

**Quyết định:** write tạm → `fsync` → `rename` (atomic trên cùng volume). Không bao giờ truncate file đích trước khi ghi xong.

**Lý do:** Crash/hết dung lượng giữa lúc ghi không được để lại file 0 byte.

---

## ADR-009 · Không tự động `git reset --hard`

**Trạng thái:** Đã chốt, không có ngoại lệ

**Lý do:** Một lệnh sai là mất việc của user. Mọi thao tác phá huỷ phải qua xác nhận của người dùng, và phải có đường lùi.

**Hệ quả:** Conflict huỷ → `merge --abort`. Không "tự sửa cho nhanh".

---

## ADR-010 · Dialect Markdown + source mode

**Trạng thái:** Đã chốt

**Quyết định:** Định nghĩa tập cú pháp app hỗ trợ (GFM + table + callout + `[[link]]` + frontmatter + LaTeX + Mermaid). File chứa cú pháp ngoài tập này → mở ở **source mode**, editor không ghi đè.

**Lý do:** TipTap/BlockNote không bảo toàn 100% markdown; mở rồi lưu sẽ âm thầm phá file (footnote, nested list lạ, HTML inline).

**Hệ quả:** Test `proptest` round-trip idempotent là test chặn gate ở M1.

---

## ADR-011 · Target v1 là dev / team kỹ thuật

**Trạng thái:** ⚠️ **Sửa đổi bởi ADR-017** (member không cần tài khoản GitHub)

**Lý do (lịch sử):** Mô hình zero-cost-server dựa trên giả định user đã có tài khoản GitHub.

**Hệ quả còn giữ:** định vị sản phẩm vẫn là **công cụ cho team làm việc trên tài liệu**, không
phải app ghi chú cá nhân cho người dùng phổ thông. UI vẫn được phép dùng thuật ngữ kỹ thuật ở
chỗ không tránh được (repo, commit) nhưng phải giấu sau hành động thường ngày.

---

## ADR-012 · Toolchain dev local: MSVC là chuẩn, GNU là đường dự phòng

**Trạng thái:** Đã chốt cho máy dev hiện tại (2026-11-24)

**Bối cảnh:** Máy dev Windows không có MSVC linker (VS Build Tools cài thất bại nhiều lần, exit 1602/5004 do UAC). Smart App Control (enforce) chặn mọi binary tải về không có chữ ký — kể cả `rustfmt` và `rustc` bản GNU.

**Quyết định:**
- CI và bản phát hành dùng **MSVC** (`stable-x86_64-pc-windows-msvc`) — chuẩn của Tauri trên Windows.
- Máy dev hiện tại dùng **GNU** (`stable-x86_64-pc-windows-gnu`) qua `rustup override set ... --path D:\coopnote`, không đặt trong repo.
- Smart App Control phải tắt trên máy này để build/test chạy được.

**Hệ quả:**
- Không commit `rust-toolchain.toml` (sẽ làm CI Linux/macOS fail).
- `rustup override` là trạng thái của máy, không ảnh hưởng máy khác.
- Cần MinGW-w64 (`gcc` trong PATH) khi build bằng GNU.
- Rủi ro: GNU có thể khác MSVC ở một số edge case của `windows` crate; nếu gặp lỗi riêng GNU, kiểm chứng lại trên CI (MSVC) trước khi kết luận code sai.

---

## ADR-013 · Tách crate `coopnote-core` khỏi Tauri

**Trạng thái:** Đã chốt (2026-11-24, phát sinh trong Phase 0)

**Bối cảnh:** Unit test của crate Tauri link cả `WebView2Loader.dll` và runtime MinGW. Test binary
fail ngay khi khởi động (`STATUS_ENTRYPOINT_NOT_FOUND` / `STATUS_DLL_NOT_FOUND`), dù logic test
không hề dùng GUI.

**Quyết định:** Workspace gồm 2 crate:
- `coopnote-core` — vault, markdown dialect, auth store, error. Không phụ thuộc Tauri.
- `coopnote` — shell Tauri: state, commands, `run()`.

**Hệ quả:**
- Test nghiệp vụ chạy bằng `cargo test -p coopnote-core` → nhanh, sạch, chạy được cả trên runner
  không có WebView2.
- `cargo build` vẫn build app; CI chạy clippy workspace + test core + build app.
- Đổi UI framework sau này không đụng lõi.

---

## ADR-014 · Tên sản phẩm: **coopnote**

**Trạng thái:** Đã chốt (2026-11-24)

**Bối cảnh:** Cần tên trước M1 vì bundle identifier và đường dẫn `%APPDATA%` không đổi được sau khi phát hành.

**Đã cân nhắc:**
- `inkbranch`, `patchpad`, `markbranch` — chứa từ của Git, chỉ dev hiểu, và "Git" là trademark của SFC (không nên đặt trong tên sản phẩm).
- `loomnote` — trung tính nhưng không gợi làm việc nhóm.
- `coopnote` — cooperative + note, đọc được với cả người không kỹ thuật, không jargon.

**Quyết định:** `coopnote`, identifier `app.coopnote.desktop`, crate `coopnote` + `coopnote-core`.

**Kiểm tra trùng (2026-11-24):** npm free, GitHub free. Domain `.com`/`.dev` chưa kiểm tra — phải check lúc đăng ký.

**Đã đổi:** thư mục `D:\coopnote`, `rustup override`, tên crate, bundle id, `productName`, tiêu đề cửa sổ, key `localStorage`, toàn bộ tài liệu.

---

## ADR-015 · Có backend: danh tính + team + cấp token, KHÔNG lưu nội dung note

**Trạng thái:** Đã chốt (2026-11-24)

**Bối cảnh:** Nghiệp vụ chốt lại: user đăng nhập bằng email, ghi chú ngay mà không cần GitHub;
chỉ khi chia sẻ cho team mới cần GitHub. Member của team không được bắt tạo tài khoản GitHub.

**Quyết định:** Thêm backend nhẹ, giữ đúng 3 việc:
1. Xác thực (email + mật khẩu, verify + reset qua email).
2. Quản lý team/member/invite/role.
3. Giữ GitHub App private key và **mint installation token ngắn hạn, scoped 1 repo**.

**Không làm:** không lưu nội dung note, không proxy git, không lưu token GitHub của user.

**Hệ quả:**
- App vẫn là local-first: note nằm trên máy + trong repo của chính team.
- Client push/pull **trực tiếp** lên GitHub bằng token ~1h do backend cấp.
- Chi phí: 1 backend nhỏ; storage note vẫn là của GitHub (free).
- Nghĩa vụ mới: bảo mật mật khẩu (Argon2id), rate limit, reset flow, chính sách dữ liệu tối thiểu.

**Chi tiết:** `docs/BACKEND.md`

---

## ADR-016 · Đăng nhập là bắt buộc (thay ADR-007)

**Trạng thái:** Đã chốt (2026-11-24) — **thay thế ADR-007**

**Quyết định:** Mở app phải đăng nhập. Note mặc định vẫn lưu local; user được **đề xuất tạo repo**
(repo cá nhân trên GitHub của họ) khi muốn mở trên thiết bị khác.

**Lý do:** một user có nhiều thiết bị, cần một danh tính ổn định để gắn team + thiết bị.

**Hệ quả / đánh đổi:**
- Lần cài đầu tiên cần mạng. Sau khi có session trong keyring thì viết offline bình thường.
- Bắt buộc phải có email provider (verify + reset) — nếu không, user quên mật khẩu là mất tài khoản.
- Tài khoản phải có dữ liệu server tối thiểu (tên, thiết bị, team, cài đặt) để việc đăng nhập có ý nghĩa.
- UI cần thêm: đăng ký, verify, đăng nhập, quên mật khẩu, đặt lại, quản lý thiết bị.

---

## ADR-017 · Repo cá nhân nằm trên GitHub của user

**Trạng thái:** Đã chốt (2026-11-24)

**Quyết định:** Repo cá nhân (multi-device) tạo trong account GitHub của chính user, qua cùng
GitHub App đã dùng cho team. Backend chỉ bind `installation_id` + mint token.

**Lý do:** dữ liệu thuộc user, bạn không tốn storage và không thành data controller cho note cá nhân.

**Hệ quả:**
- Muốn multi-device thì user cần kết nối GitHub 1 lần (đúng như luồng đã chốt: chỉ cần khi share/mở rộng).
- Xoá repo trên GitHub = mất bản cloud, bản local vẫn còn → app phải hạ cấp êm về local.
- Team cũng dùng chung hạ tầng token này → M6b làm 1 lần, dùng cho cả team và cá nhân.

---

## ADR-018 · Lưu note có kiểm tra file bị sửa bên ngoài

**Trạng thái:** Đã chốt (2026-11-25)

**Quyết định:** `note_save` nhận `baseHash` (hash nội dung lúc UI đọc file). Rust so với file
trên đĩa; khác (hoặc file đã bị xoá/đổi tên) → trả `AppError::Conflict` và **không ghi gì**.
UI hiện banner 2 lựa chọn: *Tải bản trên đĩa* hoặc *Ghi đè bằng bản của tôi*; autosave dừng
cho tới khi người dùng chọn.

**Lý do:** trước đây app chỉ cảnh báo bằng chữ rồi vẫn ghi đè ở lần autosave kế tiếp — mất
thay đổi người dùng vừa sửa bằng Obsidian/Notepad/git pull.

**Hệ quả:**
- Không có đường code nào tự ghi đè khi hash lệch (`baseHash: null` chỉ xuất hiện khi người
  dùng bấm *Ghi đè*).
- Hash là FNV-1a (không phải bảo mật, chỉ phát hiện thay đổi) → sau này sync có thể đổi sang
  blob SHA-1 của Git mà không đổi giao diện.

---

## ADR-019 · Tự phục hồi `index.lock` mồ côi của Git

**Trạng thái:** Đã chốt (2026-11-25) — bắt buộc sau khi chaos 100× `kill -9` phát hiện lỗi

**Quyết định:** `commit_all` gặp lỗi lock thì chờ writer thật tối đa **5s**; nếu file `.lock` trong
`.git` (`index.lock`, `HEAD.lock`, `packed-refs.lock`, `refs/**/*.lock`) đã cũ hơn **2s** thì coi là
mồ côi, xoá và thử lại.

**Lý do:** app bị SIGKILL giữa lúc commit để lại lock; nếu không dọn, **mọi commit sau đó fail vĩnh
viễn** — người dùng mất tính năng lịch sử mà không hiểu vì sao. Chaos 100 lần tái hiện được **hai**
lỗi này ngay trên CI: `the index is locked`, rồi `failed to lock file '.../refs/heads/master.lock'`.

**Rủi ro chấp nhận:** hai instance coopnote cùng mở một vault, instance A giữ lock > 2s (index
lớn) thì B có thể xoá lock của A. Xác suất thấp (ghi index 500 file < 100ms) và hậu quả chỉ là
một lần commit phải làm lại; đổi lại là app luôn tự hồi phục sau crash.

---

| # | Câu hỏi | Ảnh hưởng | Khi nào cần chốt |
|---|---|---|---|
| Q1 | Có cần tương thích ngược với vault Obsidian có sẵn (`.obsidian/`, asset path, key frontmatter) không? | Rất lớn — đổi từ M1 | Trước M1 |
| Q2 | ~~Tên sản phẩm~~ → **đã chốt: coopnote** (ADR-014) | — | Xong |
| Q3 | Windows-only v1 hay 3 OS ngay? | CI + đóng gói, giảm ~20% công | Trước M8 |
| Q4 | ~~Auto-commit mặc định bật hay tắt?~~ → **đã chốt: bật sau khi người dùng bật lịch sử; debounce 20s sau lần lưu cuối** | UX + số commit rác | Xong (M5) |
| Q5 | Cho phép mở nhiều vault cùng lúc ở v1? | State management | Trước M2 |
| **B1** | ~~Backend: TS Workers hay Rust axum?~~ → **đã chốt: Cloudflare Workers (TypeScript)** (ADR-020) | Ngôn ngữ, chi phí, tốc độ làm | Xong (2026-11-25) |
| **B2** | ~~Verify email có chặn dùng app?~~ → **đã chốt: không chặn, chỉ chặn tạo team/share** | UX đăng ký | Xong (2026-11-25) |
| **B3** | ~~Invite bắt buộc đúng email?~~ → **đã chốt: bắt buộc đúng email được mời** | Rò rỉ link mời | Xong (2026-11-25) |
| **B4** | Owner revoke GitHub App → team chuyển local-only hay chặn đồng bộ? | Xử lý lỗi | Trước M6b |
| **B5** | Domain backend (`api.coopnote.app`?) và địa chỉ gửi email | Cấu hình DNS + email provider | Trước M5.5 |

**Đã chốt trong đợt 2026-11-24:** tên `coopnote` · đăng nhập bắt buộc (email + mật khẩu) ·
repo team thuộc GitHub của owner · repo cá nhân thuộc GitHub của user · member **không** cần
tài khoản GitHub · backend **không** lưu nội dung note · có verify + reset qua email.

**Đã chốt trong đợt 2026-11-25:** B1 backend = Cloudflare Workers (TypeScript) · B2 chưa verify vẫn
dùng app local được, chỉ chặn tạo team/share · Q4 auto-commit bật sau khi bật lịch sử (debounce 20s).

---

## ADR-020 · Backend: Cloudflare Workers (TypeScript)

**Trạng thái:** Đã chốt (2026-11-25) — thay câu hỏi B1 · **mở rộng bởi ADR-022**: cùng app
chạy được trên Node + SQLite (VPS/máy dev)
· ⛔ **2026-11-26: đường Workers bị chặn cho auth** (Argon2id/`hash-wasm` không compile được WASM
trên Workers — xem đính chính bên dưới), nên ADR-022 trở thành đường chạy chính

**Quyết định:** Backend (auth, team, invite, mint token GitHub) viết bằng **TypeScript trên
Cloudflare Workers**, dữ liệu ở **D1**, secret ở Workers Secret. Client gọi API qua Rust core.

**Lý do:**
- $0 khi chưa có user; không phải trông VPS, không phải lo TLS/backup/uptime.
- D1 là SQLite → cùng mô hình dữ liệu với index local, dễ đọc/kiểm tra.
- Argon2id chạy được bằng WASM (`hash-wasm`), JWT bằng `jose`; đã kiểm bằng 16 test.
  ⚠️ **Sai — đính chính 2026-11-26:** 16 test đó chạy trên **Node**, không phải workerd. Trên
  Workers thật, `hash-wasm` ném `CompileError: WebAssembly.compile(): Wasm code generation
  disallowed by embedder` → mọi request auth trả **1101**. Workers **cấm compile WASM từ bytes**;
  WASM phải import như module lúc build. Xem ADR-022.

**Hệ quả / rủi ro chấp nhận:**
- Repo có thêm một ngôn ngữ (TS) bên cạnh Rust — chấp nhận để đổi lấy vận hành bằng 0.
- Phụ thuộc Cloudflare: muốn rời đi phải viết lại tầng HTTP + đổi D1 sang Postgres/SQLite khác.
- Giới hạn CPU free tier 10 ms/request. Đo thật (2026-11-26, `hash-wasm` WASM): Argon2id
  19 MiB/2 vòng = **60 ms hash / 54 ms verify**, tức vượt khoảng 6 lần. **Không hạ tham số
  cho vừa 10 ms** (phải xuống ~3 MiB, dưới mức tối thiểu OWASP) → dùng paid plan hoặc ADR-022.
- Test hiện chạy trên Node + `node:sqlite` (SQLite thật), **không phải workerd** → phải smoke test
  trên Workers trước khi deploy.
---

## ADR-021 · Chưa cấu hình backend → app chạy local (không khoá người dùng)

**Trạng thái:** Đã chốt (2026-11-25)

**Quyết định:** ADR-016 (đăng nhập bắt buộc) chỉ áp dụng khi có `COOPNOTE_API_URL`. Không set biến
này → app mở thẳng vào vault, không hiện màn đăng nhập.

**Lý do:** bản build hiện tại chưa có backend deploy. Nếu ép đăng nhập thì **không ai mở được app**
(server không tồn tại) — biến một bản build dùng được thành bản chết. Khi deploy xong, chỉ cần set
biến môi trường là bật đúng luồng bắt buộc đăng nhập.

**Hệ quả:** bản phát hành phải set `COOPNOTE_API_URL` (hoặc build-time config) trước khi gửi user;
nếu quên, app chạy local-only và không có team/sync.
---

## ADR-022 · Backend chạy được trên Node + SQLite (VPS/máy dev), giữ Workers là tuỳ chọn

**Trạng thái:** Đã chốt (2026-11-26) — mở rộng ADR-020, không thay thế

**Quyết định:** Giữ nguyên app Hono và toàn bộ route. Thêm **entrypoint thứ hai** cho Node
(`src/server.ts`) và **adapter D1 → SQLite** (`src/db/sqlite.ts`), để cùng một codebase chạy được:

- Cloudflare Workers + D1 (`src/index.ts`, `wrangler deploy`) — như ADR-020;
- Node ≥ 24 + `node:sqlite` (`npm run build:node && npm start`) — trên VPS hoặc chính máy dev.

**Lý do:**
- Workers Free giới hạn **10 ms CPU/request**; Argon2id 19 MiB/2 vòng đo được **55–60 ms**.
- **Quan trọng hơn (phát hiện 2026-11-26):** `hash-wasm` **không chạy được trên Workers** —
  nó compile WASM từ bytes lúc chạy, Workers cấm (`Wasm code generation disallowed by embedder`)
  → mọi request auth trả **1101**, kể cả gói Paid. Vậy đường Workers không chỉ "tốn tiền là xong".
- Bề mặt phụ thuộc Cloudflare của backend rất nhỏ: chỉ dùng `prepare/bind/first/all/run/batch/exec`,
  không KV/R2/Durable Object/Queues. Adapter ~180 dòng là đủ.
- Máy dev làm "VPS" mở khoá test thật ngay: auth → team → invite → (sau này) GitHub → sync,
  không cần chờ mua VPS hay thẻ tín dụng.

**Hệ quả:**
- `batch()` phải là **transaction thật** (bản test cũ chạy từng câu rời → sai ngữ nghĩa D1).
- Bật `PRAGMA foreign_keys = ON` (D1 bật; SQLite mặc định tắt) — test cũ che mất lỗi khoá ngoại.
- Migration cần bảng theo dõi `schema_migrations`: các file `.sql` **không idempotent**
  (`0004` drop bảng), chạy lại toàn bộ mỗi lần khởi động sẽ hỏng dữ liệu.
- Test backend chạy trên **adapter production** (66/66) thay vì shim riêng → code test = code deploy.
- Vận hành trên VPS là của người dùng: patch OS, TLS (Caddy), backup (`VACUUM INTO`), uptime.
- SQLite một process/một file; không chạy nhiều instance cùng DB. Quy mô team nhỏ: đủ.

**Phương án bị loại:**
- Hạ Argon2id xuống ~3 MiB cho vừa 10 ms — dưới mức tối thiểu OWASP, mất phần lớn tác dụng
  trước tấn công offline.
- Chuyển sang Supabase Auth — CPU Worker giảm còn ~1–2 ms nhưng đổi kiến trúc (bỏ `users`/`sessions`
  nội bộ), mất thu hồi token tức thì, phụ thuộc project Free bị pause sau 7 ngày ít hoạt động.
- Chỉ dùng Workers Paid — **không đủ**: trả tiền không sửa được lỗi compile WASM. Muốn dùng
  Workers phải viết lại tầng hash (import `.wasm` tĩnh hoặc chuyển PBKDF2/WebCrypto) — ~1–2 ngày
  và vẫn phải trả phí vì PBKDF2 600k vòng > 10 ms.

---

## ADR-023 · Không chạy tác vụ nền: chỉ kiểm tra 1 lần khi mở

**Trạng thái:** Đã chốt (2026-11-26) — thay bản nháp trước (polling 30 giây)

**Quyết định:** App **không** có timer, không polling, không vòng lặp nền. Khi mở vault (và đã đăng
nhập) app kiểm tra remote **một lần**, nếu có commit mới thì kéo về. Sau đó chỉ thay đổi khi:

- người dùng bấm **Kiểm tra bản mới** / **Kéo từ remote** / **Đẩy lên remote**;
- hoặc có tín hiệu push từ server (chưa làm — ADR-024).

**Chặn an toàn:** không kéo khi đang gõ/chưa lưu, đang xung đột, hoặc đang lưu. Kéo về mà xung đột
thì mở panel cho người dùng chọn, không tự giải quyết. Push luôn thủ công.

**Lý do:** người dùng không muốn có tác vụ chạy nền lặp lại.

**Hệ quả:** bản mới của đồng đội **không hiện ngay** khi họ push; chỉ có khi mở app, bấm tay, hoặc
khi ADR-024 được làm.

---

## ADR-024 · Kênh push để nhận bản mới ngay

**Trạng thái:** Code xong (2026-11-26) — còn cấu hình GitHub App `push` + deploy HTTPS

**Vấn đề:** muốn nhận bản mới **ngay khi đồng đội push** mà không polling thì phải có kênh báo.
Git không tự báo; GitHub báo cho server qua webhook. Backend đã là bắt buộc cho team/invite/GitHub App
nên không phải thêm hạ tầng.

**Đã làm:**
- `GET /events` (SSE, cần đăng nhập): server giữ kết nối; mỗi client chỉ nhận repo mình có quyền.
- Webhook `push` (verify HMAC) → `publishPush` tới đúng client; đọc `Coopnote-Machine` từ commit.
- Client Rust: `stream_events` (ureq, không timeout toàn cục) + thread nối lại sau 5 giây nếu đứt;
  phát event Tauri `coopnote://remote-push`; đóng kênh khi logout/đổi server.
- Frontend: nghe event → `sync_pull` **một lần** (guard: không kéo khi đang gõ/chưa lưu/đang conflict).
- Test backend: 77/77 (lọc repo, client lỗi, webhook đúng/sai chữ ký, parse machine id).

**Còn lại (bắt buộc để chạy thật):**
1. GitHub App → **Permissions & events** → bật event **`push`**. Việc này **không làm được bằng API**:
   `PATCH /app` trả 404 (đã kiểm 2026-11-26). Chỉ sửa được webhook URL bằng
   `PATCH /app/hook/config` — script `scripts/configure-github-app.mjs` làm phần đó.
2. Deploy backend có **HTTPS công khai** để GitHub gọi webhook.
3. ✅ Client gắn 2 trailer vào mọi commit: `Coopnote-Account: <public_id>` (ai push) và
   `Coopnote-Machine: <machine_id>` (máy nào). Server tra tên hiển thị từ `public_id`;
   UI hiện "Đã nhận bản mới từ <tên> (máy <id>)".

**Không tự động:** push vẫn bấm tay; xung đột vẫn mở panel cho người dùng chọn.
