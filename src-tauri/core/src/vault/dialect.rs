use std::collections::BTreeMap;

/// Phase 0: parser frontmatter tối giản, đủ cho shell đọc dữ liệu thật.
/// M2 sẽ thay bằng `gray_matter` + schema chặt (EAV props), test idempotent vẫn giữ nguyên.
///
/// ADR-010: nếu file chứa cú pháp ngoài dialect, UI phải mở ở source mode và
/// không được ghi đè. Phase 0 chỉ hiển thị, chưa ghi nội dung.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedNote {
    pub frontmatter: BTreeMap<String, String>,
    pub body: String,
}

/// Tách frontmatter và body. Chấp nhận cả CRLF, có/không có BOM.
pub fn parse(raw: &str) -> ParsedNote {
    let text = raw
        .strip_prefix('\u{feff}')
        .unwrap_or(raw)
        .replace("\r\n", "\n");

    let mut frontmatter = BTreeMap::new();

    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let block = &rest[..end];
            for line in block.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some((key, value)) = line.split_once(':') {
                    let key = key.trim();
                    if key.is_empty() {
                        continue;
                    }
                    frontmatter.insert(key.to_string(), normalize_value(value));
                }
            }
            let body_start = end + "\n---".len();
            let body = rest[body_start..].trim_start_matches('\n').to_string();
            return ParsedNote { frontmatter, body };
        }
    }

    ParsedNote {
        frontmatter,
        body: text,
    }
}

fn normalize_value(raw: &str) -> String {
    let v = raw.trim();

    // [api, spec] → "api, spec": chuẩn hoá khoảng trắng và bỏ quote từng phần tử
    if let Some(inner) = v.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        return inner
            .split(',')
            .map(|part| part.trim().trim_matches('"').trim_matches('\''))
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
    }

    if v.len() >= 2
        && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\'')))
    {
        v[1..v.len() - 1].to_string()
    } else {
        v.to_string()
    }
}

/// Dạng chuẩn của file markdown: LF, đúng một newline cuối file.
/// Đây là bước đầu của round-trip idempotent (gate M1).
pub fn canonical(raw: &str) -> String {
    let text = raw
        .strip_prefix('\u{feff}')
        .unwrap_or(raw)
        .replace("\r\n", "\n");
    let trimmed = text.trim_end_matches('\n');
    format!("{trimmed}\n")
}

/// Tiêu đề hiển thị: ưu tiên heading `# ` đầu tiên trong body, rồi `title` trong
/// frontmatter, cuối cùng là tên file.
pub fn display_title(parsed: &ParsedNote, file_stem: &str) -> String {
    for line in parsed.body.lines() {
        if let Some(h) = line.strip_prefix("# ") {
            let h = h.trim();
            if !h.is_empty() {
                return h.to_string();
            }
        }
    }
    if let Some(t) = parsed.frontmatter.get("title") {
        if !t.trim().is_empty() {
            return t.clone();
        }
    }
    file_stem.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_and_body() {
        let raw = "---\nstatus: doing\ntags: [api, spec]\nassignee: \"pham\"\n---\n\nNội dung\n";
        let note = parse(raw);

        assert_eq!(
            note.frontmatter.get("status").map(String::as_str),
            Some("doing")
        );
        assert_eq!(
            note.frontmatter.get("tags").map(String::as_str),
            Some("api, spec")
        );
        assert_eq!(
            note.frontmatter.get("assignee").map(String::as_str),
            Some("pham")
        );
        assert_eq!(note.body, "Nội dung\n");
    }

    #[test]
    fn handles_missing_frontmatter() {
        let note = parse("# Chỉ có nội dung\n");
        assert!(note.frontmatter.is_empty());
        assert_eq!(note.body, "# Chỉ có nội dung\n");
    }

    #[test]
    fn handles_unclosed_frontmatter_as_body() {
        let raw = "---\nstatus: doing\nkhông có dấu đóng\n";
        let note = parse(raw);
        assert!(note.frontmatter.is_empty());
        assert!(note.body.contains("status: doing"));
    }

    #[test]
    fn canonical_is_idempotent_and_normalizes_newlines() {
        let raw = "a\r\nb\r\n\r\n\r\n";
        let once = canonical(raw);
        assert_eq!(once, "a\nb\n");
        assert_eq!(canonical(&once), once);
    }

    #[test]
    fn canonical_strips_bom() {
        assert_eq!(canonical("\u{feff}# Tiêu đề\n"), "# Tiêu đề\n");
    }

    #[test]
    fn title_prefers_heading_then_frontmatter_then_filename() {
        let with_heading = parse("---\ntitle: FM\n---\n# Heading\n");
        assert_eq!(display_title(&with_heading, "file"), "Heading");

        let with_fm = parse("---\ntitle: FM\n---\ntext\n");
        assert_eq!(display_title(&with_fm, "file"), "FM");

        let plain = parse("text\n");
        assert_eq!(display_title(&plain, "file"), "file");
    }
}
