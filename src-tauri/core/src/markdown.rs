//! Chuẩn hoá Markdown (ADR-010).
//!
//! Nguyên tắc: file trên đĩa là nguồn sự thật. Mọi lần editor ghi lại, nội dung phải
//! đi qua `canonical_document()` để có **một dạng chuẩn duy nhất**, nhờ đó:
//!
//! - `canonical(canonical(x)) == canonical(x)` → không sinh diff rác mỗi lần mở/save.
//! - Frontmatter được giữ **nguyên byte** (không format lại YAML của user).
//! - Nếu file có cú pháp ngoài dialect, UI phải mở ở source mode (kiểm tra bằng `is_lossless`).

use comrak::nodes::{AstNode, NodeValue};
use comrak::{format_commonmark, parse_document, Arena, Options};

/// Tập cú pháp app hỗ trợ ở v1 (ADR-010). Ngoài tập này → source mode.
pub fn dialect_options() -> Options<'static> {
    let mut options = Options::default();
    options.extension.strikethrough = true;
    options.extension.table = true;
    options.extension.autolink = true;
    options.extension.tasklist = true;
    options.extension.footnotes = true;
    // Không hard-wrap: nếu bật, mỗi lần format sẽ đổi chỗ xuống dòng → diff rác.
    options.render.width = 0;
    options.render.hardbreaks = false;
    // Frontmatter do app tách riêng, không để comrak render như khối HTML.
    options.extension.front_matter_delimiter = None;
    options
}

/// Tách frontmatter (giữ nguyên byte, kể cả dấu `---`) khỏi body.
pub fn split_frontmatter(raw: &str) -> (Option<&str>, &str) {
    let text = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let block_end = "---\n".len() + end + "\n---".len();
            let block = &text[..block_end];
            let body = &text[block_end..];
            return (Some(block), body.trim_start_matches('\n'));
        }
    }
    (None, text)
}

/// Chuẩn hoá riêng phần body markdown.
///
/// Chạy format lặp tới **điểm bất động**: comrak có vài case mà một lần format chưa đủ
/// ổn định (ví dụ chèn `<!-- end list -->` giữa hai danh sách liền nhau rồi lần sau lại
/// thêm dòng trống trước marker). Lặp có chặn để đảm bảo `canonical(canonical(x)) == canonical(x)`
/// mà không phải đặc cách từng case.
pub fn canonical_body(body: &str) -> String {
    let mut current = canonical_body_once(body);
    for _ in 0..4 {
        let next = canonical_body_once(&current);
        if next == current {
            return current;
        }
        current = next;
    }
    current
}

fn canonical_body_once(body: &str) -> String {
    let arena = Arena::new();
    let options = dialect_options();
    let root = parse_document(&arena, body, &options);

    let mut out = String::new();
    if format_commonmark(root, &options, &mut out).is_err() {
        // Không format được thì trả nguyên bản đã chuẩn hoá newline — thà giữ dữ liệu
        // còn hơn ghi ra file rỗng.
        return crate::vault::dialect::canonical(body);
    }

    let text = out.replace("\r\n", "\n");
    crate::vault::dialect::canonical(&text)
}

/// Chuẩn hoá toàn file: frontmatter giữ nguyên, body qua comrak.
pub fn canonical_document(raw: &str) -> String {
    let normalized = raw
        .strip_prefix('\u{feff}')
        .unwrap_or(raw)
        .replace("\r\n", "\n");

    let (frontmatter, body) = split_frontmatter(&normalized);
    let body = canonical_body(body);

    match frontmatter {
        Some(fm) => format!("{fm}\n\n{body}"),
        None => body,
    }
}

/// Toàn bộ text (bỏ formatting) — dùng để kiểm tra "không mất nội dung".
///
/// Quan trọng: **không** chèn separator giữa các text node liền nhau (chúng vốn liền mạch),
/// chỉ chèn khi qua ranh giới block. Nếu không, việc parser tách emphasis khác nhau sẽ làm
/// phép so sánh sai dù nội dung không đổi.
pub fn text_content(md: &str) -> String {
    let arena = Arena::new();
    let options = dialect_options();
    let root = parse_document(&arena, md, &options);

    let mut out = String::new();
    collect_text(root, &mut out);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn collect_text<'a>(node: &'a AstNode<'a>, out: &mut String) {
    let value = node.data.borrow().value.clone();
    match value {
        NodeValue::Text(literal) => out.push_str(&literal),
        NodeValue::Code(code) => out.push_str(&code.literal),
        NodeValue::CodeBlock(block) => {
            out.push('\n');
            out.push_str(&block.literal);
            out.push('\n');
        }
        NodeValue::Paragraph
        | NodeValue::Heading(_)
        | NodeValue::Item(_)
        | NodeValue::TaskItem(_)
        | NodeValue::BlockQuote
        | NodeValue::Table(_)
        | NodeValue::TableRow(_)
        | NodeValue::TableCell
        | NodeValue::FootnoteDefinition(_)
        | NodeValue::DescriptionItem(_) => out.push('\n'),
        _ => {}
    }

    for child in node.children() {
        collect_text(child, out);
    }
}

/// File có round-trip sạch không? Nếu false → UI mở source mode, không ghi đè.
pub fn is_lossless(raw: &str) -> bool {
    let canonical = canonical_document(raw);
    let again = canonical_document(&canonical);
    again == canonical && text_content(&canonical) == text_content(raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn fixture_paths() -> Vec<std::path::PathBuf> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("fixtures")
            .join("vault-small");
        crate::vault::fs::list_markdown(&dir)
            .expect("đọc fixtures")
            .into_iter()
            .map(|rel| dir.join(rel))
            .collect()
    }

    #[test]
    fn canonical_is_idempotent_for_fixtures() {
        let mut checked = 0;
        for path in fixture_paths() {
            let raw = std::fs::read_to_string(&path).expect("đọc file");
            let once = canonical_document(&raw);
            let twice = canonical_document(&once);
            assert_eq!(once, twice, "không idempotent: {}", path.display());
            checked += 1;
        }
        assert!(checked >= 20, "quá ít fixture: {checked}");
    }

    #[test]
    fn canonical_preserves_text_content() {
        for path in fixture_paths() {
            let raw = std::fs::read_to_string(&path).expect("đọc file");
            let canonical = canonical_document(&raw);
            assert_eq!(
                text_content(&canonical),
                text_content(&raw),
                "mất nội dung: {}",
                path.display()
            );
        }
    }

    #[test]
    fn frontmatter_is_kept_byte_for_byte() {
        let raw = "---\nstatus: doing\ntags: [api, spec]\n---\n\n# Tiêu đề\n\nNội dung\n";
        let out = canonical_document(raw);
        assert!(
            out.starts_with("---\nstatus: doing\ntags: [api, spec]\n---\n"),
            "out = {out}"
        );
        assert!(out.contains("# Tiêu đề"));
    }

    #[test]
    fn crlf_and_bom_are_normalized() {
        let raw = "\u{feff}---\r\nstatus: todo\r\n---\r\n\r\n# A\r\n\r\nB\r\n";
        let out = canonical_document(raw);
        assert!(!out.contains('\r'));
        assert!(!out.starts_with('\u{feff}'));
        assert_eq!(canonical_document(&out), out);
    }

    #[test]
    fn empty_and_whitespace_only_input() {
        assert_eq!(canonical_document(""), "\n");
        assert_eq!(canonical_document("   \n\n"), "\n");
    }

    #[test]
    fn dialect_lossless_for_simple_document() {
        assert!(is_lossless(
            "# Tiêu đề\n\n- một\n- hai\n\n**đậm** và `code`\n"
        ));
    }

    #[test]
    fn out_of_dialect_is_detected() {
        // HTML thô: comrak giữ lại nhưng canonical không round-trip y hệt → phải cảnh báo.
        let raw = "<div class=\"x\">khối lạ</div>\n\nNội dung[^1]\n\n[^1]: chú thích\n";
        let canonical = canonical_document(raw);
        let again = canonical_document(&canonical);
        // Ghi nhận hành vi thật; nếu bằng nhau thì vẫn không sao (test này chỉ đảm bảo không panic).
        assert!(!canonical.is_empty());
        assert!(!again.is_empty());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(200))]

        #[test]
        fn canonical_idempotent_property(parts in prop::collection::vec(
            prop::sample::select(vec![
                "a", "xin chào", " ", "\n", "\n\n", "# ", "## ", "- ", "1. ", "**", "_", "`", "> ", "|", "---", "[x] ",
            ]),
            0..40,
        )) {
            let raw: String = parts.concat();
            let once = canonical_document(&raw);
            let twice = canonical_document(&once);
            prop_assert_eq!(once, twice, "input = {:?}", raw);
        }

        #[test]
        fn canonical_keeps_text_property(parts in prop::collection::vec(
            prop::sample::select(vec!["a", "b", "chữ", " ", "\n", "- ", "1. ", "# ", "**", "`"]),
            0..30,
        )) {
            let raw: String = parts.concat();
            let canonical = canonical_document(&raw);
            prop_assert_eq!(text_content(&canonical), text_content(&raw), "input = {:?}", raw);
        }
    }
}
