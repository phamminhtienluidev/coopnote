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
gh run download <run-id> -n coopnote-android-arm64-debug -D build-android
```

APK là bản **debug** (ký bằng debug keystore) nên cài trực tiếp được:

1. Bật "Cài từ nguồn không xác định" cho trình quản lý file / trình duyệt
2. Chép APK sang máy, mở, cài
3. Mở app → vault trống → dùng nút `+` để tạo ghi chú

## Chưa có

- Git sync trên mobile (chưa quyết định: git2 trên Android hay sync qua backend)
- Đăng nhập / team / invite trên mobile
- Nhập–xuất vault (SAF/document picker)
- iOS (cần Mac + Apple Developer để build lên máy thật)
- Kiểm thử trên thiết bị thật (touch, bàn phím ảo, app bị OS treo)

## Rủi ro đã biết

- `git2` (libgit2 vendored) được biên dịch cả trên mobile dù chưa dùng — nếu NDK/cmake lỗi,
  build sẽ dừng ở bước Rust. Khi đó cần tách `git` thành feature chỉ bật cho desktop.
- Keyring bị thay bằng memory store → đăng xuất khi tắt app (chấp nhận ở bản offline).
- Watcher (`notify`) có thể không chạy khi app xuống nền; UI vẫn có nút làm mới khi mở lại.
