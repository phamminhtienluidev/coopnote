import { marked } from "marked";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

/**
 * Cầu nối Markdown ↔ HTML cho TipTap (M1).
 *
 * Đây KHÔNG phải nguồn sự thật: nguồn là file `.md`. Mọi lần lưu, Rust vẫn chuẩn hoá
 * lại bằng comrak (core::markdown::canonical_document) và kiểm tra round-trip.
 */

marked.setOptions({ gfm: true, breaks: false });

export function mdToHtml(md: string): string {
  return marked.parse(md, { async: false }) as string;
}

const turndown = new TurndownService({
  headingStyle: "atx",
  hr: "---",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  fence: "```",
  emDelimiter: "*",
  strongDelimiter: "**",
  linkStyle: "inlined",
});

turndown.use(gfm);
// Không escape ký tự thường: nội dung tiếng Việt và dấu câu sẽ sạch hơn.
turndown.escape = (text: string) => text;

export function htmlToMd(html: string): string {
  const md = turndown.turndown(html);
  return `${md.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
