# Bản mobile (Android / iOS)

Trạng thái: **thử nghiệm, chưa test trên máy thật.** Mục tiêu của bản Android đầu tiên là
đọc/ghi ghi chú **offline** trong thư mục riêng của app. Không Git, không team, không
đăng nhập.

## Đã làm trong code

| Phần | Cách làm |
|---|---|
| Scaffold Android | `npx tauri android init` (chạy trong CI, không commit `src-tauri/gen/`) |
| Crate type | `staticlib`, `cdylib`, `rlib` (mobile cần staticlib/cdylib) |
| Entry point | `#[cfg_attr(mobile, tauri::mobile_entry_point)]` trên `run()` |
| Vault | `vault_open_default` → `<app data dir>/vault`, tạo nếu chưa có; tự mở lúc khởi động |
| Secret store | Trên mobile dùng `MemoryStore` (không có keyring/Secret Service) |
| UI | `html[data-mobile="1"]`: sidebar thành drawer, 1 cột, ẩn nút desktop-only, toolbar cuộn ngang |
| Chọn thư mục | Mobile bỏ qua dialog, luôn dùng vault mặc định |

## Build APK

Workflow `.github/workflows/android.yml`, chạy tay:

```
gh workflow run android.yml --ref main
gh run watch
gh run download <run-id> -n coopnote-android-arm64-release -D build-android
```

APK là bản **release** ký bằng keystore nội bộ nên cài trực tiếp được:

1. Bật "Cài từ nguồn không xác định" cho trình quản lý file / trình duyệt
2. Chép APK sang máy, mở, cài
3. Mở app → vault trống → dùng nút `+` để tạo ghi chú

## Đồng bộ (chọn hướng A — Git trên máy)

Quyết định: dùng lại lõi Git của desktop, không viết sync server mới.

- Nút **Đồng bộ** trên thanh tab (chỉ mobile) mở SyncPanel: gắn repo team/cá nhân, kéo, đẩy
- Quay lại app (visibilitychange/focus) → tự kiểm tra bản mới một lần, kéo nếu có
- Kênh SSE vẫn mở khi app đang chạy; OS treo app thì không có push (giới hạn của mobile)
- Xung đột: mở SyncPanel như desktop

## Nhập–xuất vault

- **Nhập file lẻ**: Sidebar → **Nhập file…** → chọn `.md`/`.txt` → mỗi file thành một note
  (tên lấy từ heading `# ...` đầu tiên, không có thì theo tên file)
- **Nhập .zip**: chọn file `.zip` → giải nén vào vault, **giữ thư mục + ảnh**
- **Xuất**: Sidebar → **Xuất vault…** → lưu `.zip` (toàn bộ note + ảnh, bỏ `.git`/`.trash`)
- Android: dialog trả `content://`; Rust đọc/ghi qua `tauri-plugin-fs` (AndroidFs),
  nên **không** cần quyền truy cập bộ nhớ ngoài

## Điều hướng trên điện thoại

Thanh dưới cùng: **Ghi chú** (mở/đóng drawer) · **Liên kết** · **Tìm** · **Menu**.
Menu gồm: Team & lời mời, Đồng bộ, Nhập file/.zip, Xuất vault, Thùng rác, Cài đặt server, Đăng xuất.

## Bản phát hành

- APK build ở chế độ **release** (strip + LTO), ký bằng keystore tự sinh trong CI
- Chỉ dùng để cài nội bộ; muốn lên Play Store phải ký bằng keystore của bạn

## Chưa có
- iOS (cần Mac + Apple Developer để build lên máy thật; chỉ scaffold được code)
- Team/invite UI trên mobile (panel đang gắn ở status bar đã ẩn)
- Kiểm thử trên thiết bị thật (touch, bàn phím ảo, app bị OS treo)

## Rủi ro đã biết

- `git2` (libgit2 vendored) được biên dịch cả trên mobile dù chưa dùng — nếu NDK/cmake lỗi,
  build sẽ dừng ở bước Rust. Khi đó cần tách `git` thành feature chỉ bật cho desktop.
- Keyring bị thay bằng memory store → đăng xuất khi tắt app (chấp nhận ở bản offline).
- Watcher (`notify`) có thể không chạy khi app xuống nền; UI vẫn có nút làm mới khi mở lại.

## Đăng nhập trên mobile (dùng máy bạn làm server)

Không cần VPS/domain. Điện thoại và máy tính **cùng Wi-Fi**:

1. Trên máy tính, chạy backend cho mạng LAN:
   ```powershell
   cd D:\coopnote\backend
   $env:HOST = "0.0.0.0"
   $env:ENVIRONMENT = "development"
   npm start
   ```
2. Mở cổng firewall (PowerShell **Admin**):
   ```powershell
   New-NetFirewallRule -DisplayName "coopnote 8787" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow
   ```
3. Lấy IP LAN: `ipconfig` → IPv4 Address (ví dụ `192.168.1.10`)
4. Trên điện thoại: mở app → **Cài đặt** (bánh răng) → nhập `http://192.168.1.10:8787` → Lưu
5. Đăng nhập bằng tài khoản đã xác nhận email

Token được lưu ở `secrets.json` trong vùng riêng của app (sandbox), nên **không mất phiên**
khi tắt app. Bản debug cho phép HTTP; bản phát hành phải dùng HTTPS.

Lưu ý: kênh nhận push (SSE) chỉ sống khi app đang mở — mobile không chạy nền như desktop.