//! Ảnh & đính kèm (M8).
//!
//! Nguyên tắc:
//! - Nội dung là nguồn sự thật: ảnh là file thật trong `.assets/`, markdown chỉ trỏ tới.
//! - **Không tin phần mở rộng**: loại file xác định bằng magic bytes.
//! - Dedupe theo nội dung (SHA-1) → paste cùng ảnh 2 lần chỉ có 1 file.
//! - Đặt tên theo nội dung (`<sha1>.<ext>`), chia thư mục theo năm/tháng.

use crate::error::{AppError, Result};
use base64::Engine as _;
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::path::Path;

/// Chặn trước khi ghi/push (roadmap M8: file > 100MB).
pub const MAX_INGEST_BYTES: usize = 100 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAsset {
    /// Đường dẫn tương đối trong vault, dùng trong markdown: `.assets/2026/11/<sha1>.webp`
    pub rel: String,
    /// Đường dẫn tuyệt đối (forward slash) — UI dùng cho asset protocol.
    pub abs: String,
    /// true = file đã tồn tại, không ghi lại.
    pub deduped: bool,
    pub bytes: usize,
    /// `png` | `jpg` | `gif` | `webp` (từ magic bytes, không từ tên file).
    pub kind: String,
}

/// Lưu ảnh từ base64 (UI gửi lên để tránh JSON mảng số).
pub fn save_asset_base64(root: &Path, encoded: &str) -> Result<SavedAsset> {
    let data = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| AppError::InvalidInput("dữ liệu base64 không hợp lệ".into()))?;
    save_asset(root, &data)
}

pub fn save_asset(root: &Path, data: &[u8]) -> Result<SavedAsset> {
    save_asset_limited(root, data, unix_now(), MAX_INGEST_BYTES)
}

fn save_asset_limited(
    root: &Path,
    data: &[u8],
    now_secs: u64,
    max_bytes: usize,
) -> Result<SavedAsset> {
    if data.is_empty() {
        return Err(AppError::InvalidInput("file rỗng".into()));
    }
    if data.len() > max_bytes {
        return Err(AppError::InvalidInput(format!(
            "file quá lớn: {} MB (giới hạn {} MB)",
            data.len() / (1024 * 1024),
            max_bytes / (1024 * 1024)
        )));
    }

    let kind = detect_image(data).ok_or_else(|| {
        AppError::Unsupported(
            "không phải ảnh hợp lệ (kiểm tra magic bytes, không tin phần mở rộng)".into(),
        )
    })?;

    let (year, month) = year_month(now_secs);
    let hash = hex(&Sha1::digest(data));
    let rel = format!(".assets/{year:04}/{month:02}/{hash}.{kind}");
    let abs = crate::vault::fs::resolve_in_root(root, &rel)?;

    let deduped = abs.exists();
    if !deduped {
        crate::vault::fs::atomic_write(&abs, data)?;
    }

    Ok(SavedAsset {
        rel,
        abs: abs.to_string_lossy().replace('\\', "/"),
        deduped,
        bytes: data.len(),
        kind: kind.to_string(),
    })
}

fn detect_image(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("png");
    }
    if data.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("jpg");
    }
    if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        return Some("gif");
    }
    // WebP tối thiểu đúng 12 byte header: "RIFF" + size(4) + "WEBP".
    if data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

fn hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Ngày → (năm, tháng) theo lịch Gregory, bằng số ngày từ epoch
/// (thuật toán civil_from_days của Howard Hinnant — không cần thêm crate).
fn year_month(unix_secs: u64) -> (i64, u32) {
    let days = (unix_secs / 86_400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52,
    ];

    fn root() -> tempfile::TempDir {
        tempfile::tempdir().expect("tempdir")
    }

    #[test]
    fn saves_png_under_year_month_and_keeps_bytes() {
        let dir = root();
        // 2023-11-14T22:13:20Z
        let saved =
            save_asset_limited(dir.path(), PNG, 1_700_000_000, MAX_INGEST_BYTES).expect("save");

        assert_eq!(saved.kind, "png");
        assert!(
            saved.rel.starts_with(".assets/2023/11/"),
            "rel: {}",
            saved.rel
        );
        assert!(saved.rel.ends_with(".png"));
        assert!(!saved.deduped);

        let on_disk = std::fs::read(dir.path().join(&saved.rel)).expect("read");
        assert_eq!(on_disk, PNG);
    }

    #[test]
    fn same_content_is_deduped() {
        let dir = root();
        let first =
            save_asset_limited(dir.path(), PNG, 1_700_000_000, MAX_INGEST_BYTES).expect("1");
        let second =
            save_asset_limited(dir.path(), PNG, 1_700_000_000, MAX_INGEST_BYTES).expect("2");

        assert_eq!(first.rel, second.rel);
        assert!(second.deduped);
    }

    #[test]
    fn different_content_gets_different_name() {
        let dir = root();
        let mut other = PNG.to_vec();
        other.push(0x01);

        let a = save_asset_limited(dir.path(), PNG, 1_700_000_000, MAX_INGEST_BYTES).expect("a");
        let b = save_asset_limited(dir.path(), &other, 1_700_000_000, MAX_INGEST_BYTES).expect("b");
        assert_ne!(a.rel, b.rel);
    }

    #[test]
    fn rejects_text_renamed_to_png() {
        let dir = root();
        let err = save_asset_limited(
            dir.path(),
            b"day khong phai anh",
            1_700_000_000,
            MAX_INGEST_BYTES,
        )
        .expect_err("phải từ chối");
        assert_eq!(err.code(), "unsupported");
        // Không tạo file rác.
        assert!(!dir.path().join(".assets").exists());
    }

    #[test]
    fn rejects_over_limit_before_writing() {
        let dir = root();
        let err = save_asset_limited(dir.path(), PNG, 1_700_000_000, 8).expect_err("quá lớn");
        assert_eq!(err.code(), "invalid_input");
        assert!(!dir.path().join(".assets").exists());
    }

    #[test]
    fn detects_webp_and_jpeg_by_magic() {
        let mut webp = b"RIFF".to_vec();
        webp.extend_from_slice(&[0, 0, 0, 0]);
        webp.extend_from_slice(b"WEBP");
        assert_eq!(detect_image(&webp), Some("webp"));

        assert_eq!(detect_image(&[0xff, 0xd8, 0xff, 0x00]), Some("jpg"));
        assert_eq!(detect_image(b"GIF89a...."), Some("gif"));
        assert_eq!(detect_image(b"<html>"), None);
    }

    #[test]
    fn base64_roundtrip() {
        let dir = root();
        let encoded = base64::engine::general_purpose::STANDARD.encode(PNG);
        let saved = save_asset_base64(dir.path(), &encoded).expect("save");
        assert_eq!(saved.bytes, PNG.len());
    }

    #[test]
    fn year_month_matches_known_dates() {
        assert_eq!(year_month(0), (1970, 1));
        assert_eq!(year_month(86_400 * 31), (1970, 2));
        assert_eq!(year_month(1_700_000_000), (2023, 11));
    }
}
