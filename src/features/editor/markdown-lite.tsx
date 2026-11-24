import { Fragment, type ReactNode } from "react";

/**
 * Renderer tối giản cho Phase 0 — chỉ đủ để shell hiển thị nội dung thật.
 * M1 sẽ thay bằng editor đầy đủ (TipTap) + round-trip test idempotent.
 *
 * Hỗ trợ: heading 1–3, đoạn, list, blockquote, code fence, **bold**, `code`.
 */

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`)/g;

function renderInline(text: string, key: string): ReactNode[] {
  return text
    .split(INLINE)
    .filter((part) => part !== "")
    .map((part, i) => {
      const k = `${key}-${i}`;
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={k}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return <code key={k}>{part.slice(1, -1)}</code>;
      }
      return <Fragment key={k}>{part}</Fragment>;
    });
}

export function MarkdownLite({ body }: { body: string }) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (line.startsWith("```")) {
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        buf.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={`b${key++}`}>
          <code>{buf.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (line.startsWith("### ")) {
      blocks.push(
        <h3 key={`b${key++}`} className="text-[15px] font-semibold mt-6 mb-2">
          {renderInline(line.slice(4), `h${key}`)}
        </h3>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("## ")) {
      blocks.push(<h2 key={`b${key++}`}>{renderInline(line.slice(3), `h${key}`)}</h2>);
      i += 1;
      continue;
    }

    if (line.startsWith("# ")) {
      // h1 của tài liệu đã được DocView render từ title; h1 trong body hạ xuống h2
      // để không lặp tiêu đề.
      blocks.push(
        <h2 key={`b${key++}`} style={{ fontSize: 22, marginTop: 8 }}>
          {renderInline(line.slice(2), `h${key}`)}
        </h2>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("> ")) {
      const buf: string[] = [line.slice(2)];
      i += 1;
      while (i < lines.length && (lines[i] ?? "").startsWith("> ")) {
        buf.push((lines[i] ?? "").slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote key={`b${key++}`}>{renderInline(buf.join(" "), `q${key}`)}</blockquote>,
      );
      continue;
    }

    if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith("- ")) {
        items.push((lines[i] ?? "").slice(2));
        i += 1;
      }
      blocks.push(
        <ul key={`b${key++}`}>
          {items.map((item, idx) => {
            const task = item.startsWith("[ ] ") ? "todo" : item.startsWith("[x] ") ? "done" : null;
            const text = task ? item.slice(4) : item;
            return (
              <li key={`li${idx}`} className={task ? "flex items-start gap-2 list-none" : undefined}>
                {task ? (
                  <span
                    aria-hidden="true"
                    className="mt-[5px] size-[13px] shrink-0 rounded-[3px] border"
                    style={{
                      borderColor: "var(--border)",
                      background: task === "done" ? "var(--accent)" : "transparent",
                    }}
                  />
                ) : null}
                <span>{renderInline(text, `li${idx}`)}</span>
              </li>
            );
          })}
        </ul>,
      );
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const para: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^(#{1,3} |```|> |- )/.test(lines[i] ?? "")
    ) {
      para.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push(<p key={`b${key++}`}>{renderInline(para.join(" "), `p${key}`)}</p>);
  }

  return <>{blocks}</>;
}
