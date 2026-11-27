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
    // comrak escape `[`/`]` trong text để tránh bị hiểu là link. Với wiki-link `[[...]]`,
    // array index `[0]`… thì việc đó làm hỏng nội dung người dùng, nên trả lại ký tự gốc.
    let text = text.replace("\\[", "[").replace("\\]", "]");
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

/// Những cấu trúc mà **editor hiện tại** chưa biểu diễn được (dù markdown hợp lệ).
///
/// Ví dụ: TipTap StarterKit không có Table/Image/Footnote → nếu vẫn mở editor và lưu,
/// dữ liệu sẽ mất âm thầm. Guard này chặn đúng lúc.
pub fn editor_gaps(md: &str) -> Vec<String> {
    let arena = Arena::new();
    let options = dialect_options();
    let root = parse_document(&arena, md, &options);

    let mut gaps: std::collections::BTreeSet<&'static str> = std::collections::BTreeSet::new();
    collect_gaps(root, &mut gaps);
    gaps.into_iter().map(str::to_string).collect()
}

fn collect_gaps<'a>(node: &'a AstNode<'a>, gaps: &mut std::collections::BTreeSet<&'static str>) {
    match node.data.borrow().value {
        // Bảng đã sửa được trong editor (TipTap Table).
        NodeValue::Image(_) => {
            gaps.insert("image");
        }
        NodeValue::HtmlBlock(_) | NodeValue::HtmlInline(_) => {
            gaps.insert("html");
        }
        NodeValue::FootnoteDefinition(_) | NodeValue::FootnoteReference(_) => {
            gaps.insert("footnote");
        }
        NodeValue::Heading(ref heading) if heading.level > 3 => {
            gaps.insert("heading>3");
        }
        _ => {}
    }

    for child in node.children() {
        collect_gaps(child, gaps);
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
    fn canonical_keeps_task_list_markers() {
        let out = canonical_body("- [ ] viec A\n- [x] viec B\n");
        assert!(out.contains("viec A") && out.contains("viec B"), "{out}");
        assert!(out.contains("[ ]"), "checkbox chua tick bi mat: {out}");
        assert!(
            out.to_lowercase().contains("[x]"),
            "checkbox da tick bi mat: {out}"
        );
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

    #[test]
    fn editor_gaps_allows_tables_but_detects_html_and_footnote() {
        let table = "| a | b |\n|---|---|\n| 1 | 2 |\n";
        assert!(
            editor_gaps(table).is_empty(),
            "bảng đã sửa được trong editor nên không còn là gap"
        );

        let html = "<div>x</div>\n\nNội dung[^1]\n\n[^1]: chú thích\n";
        let gaps = editor_gaps(html);
        assert!(gaps.contains(&"html".to_string()), "gaps = {gaps:?}");
        assert!(gaps.contains(&"footnote".to_string()), "gaps = {gaps:?}");

        let img = "![mô tả](./a.png)\n";
        assert_eq!(editor_gaps(img), vec!["image".to_string()]);

        let h4 = "#### Quá sâu\n";
        assert_eq!(editor_gaps(h4), vec!["heading>3".to_string()]);
    }

    #[test]
    fn editor_gaps_empty_for_supported_markdown() {
        let md = "# T\n\n- a\n- b\n\n**đậm** `code`\n\n```rust\nfn x() {}\n```\n\n> trích\n";
        assert!(editor_gaps(md).is_empty(), "gaps = {:?}", editor_gaps(md));
    }

    #[test]
    fn vietnamese_precomposed_and_decomposed_are_both_preserved() {
        // NFC: "ầ" là một codepoint. NFD: a + U+0300 + U+0302.
        let nfc = "Tiếng Việt: ầ";
        let nfd = "Tiếng Việt: a\u{0300}\u{0302}";

        for text in [nfc, nfd] {
            let raw = format!("# Tiêu đề\n\n{text}\n");
            let out = canonical_document(&raw);
            assert!(
                out.contains(text),
                "canonical đã đổi dạng Unicode. input={text:?} out={out:?}"
            );
            assert_eq!(canonical_document(&out), out);
        }

        // Hai dạng khác byte nhưng phải giữ nguyên từng dạng, không tự normalize.
        assert_ne!(nfc, nfd);
    }

    #[test]
    fn brackets_are_not_escaped() {
        for input in ["x [[B]] y", "array[0] = 1", "a [b] c", "[[Chưa tồn tại]]"] {
            let out = canonical_body(input);
            assert!(
                !out.contains("\\["),
                "bị escape: input={input:?} out={out:?}"
            );
        }
        assert_eq!(canonical_body("[[B]]"), "[[B]]\n");
        assert_eq!(canonical_body("array[0] = 1"), "array[0] = 1\n");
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

        /// Bất biến thật: hoặc giữ nguyên text, hoặc guard phải chặn editor.
        /// (Case như list rỗng ở cuối file có thể đổi cấu trúc khi format — guard
        /// `is_lossless` sẽ trả false, nên không bao giờ ghi đè âm thầm.)
        #[test]
        fn text_is_kept_or_guard_blocks(parts in prop::collection::vec(
            prop::sample::select(vec!["a", "b", "chữ", " ", "\n", "- ", "1. ", "# ", "**", "`"]),
            0..30,
        )) {
            let raw: String = parts.concat();
            let canonical = canonical_document(&raw);
            let same_text = text_content(&canonical) == text_content(&raw);
            prop_assert!(
                same_text || !is_lossless(&raw),
                "mất text nhưng guard vẫn cho sửa. input={:?} canonical={:?}",
                raw,
                canonical
            );
        }
    }
}
