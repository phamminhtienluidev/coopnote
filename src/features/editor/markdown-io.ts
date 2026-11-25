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

/** Ảnh trong vault dùng đường dẫn tương đối trong markdown; hiển thị cần asset URL. */
function isVaultRelative(src: string): boolean {
  return (
    src.length > 0 &&
    !src.startsWith("http://") &&
    !src.startsWith("https://") &&
    !src.startsWith("data:") &&
    !src.startsWith("asset:") &&
    !src.startsWith("blob:")
  );
}

/**
 * Markdown → HTML cho editor.
 *
 * `resolveAsset` (tuỳ chọn) biến `.assets/…` thành URL hiển thị được (asset protocol),
 * đồng thời ghi lại `data-rel` để khi lưu trả về đúng đường dẫn tương đối.
 */
export function mdToHtml(md: string, resolveAsset?: (rel: string) => string): string {
  const html = marked.parse(md, { async: false }) as string;
  if (!resolveAsset) return html;

  const template = document.createElement("template");
  template.innerHTML = html;
  for (const img of template.content.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src") ?? "";
    if (!isVaultRelative(src)) continue;
    img.setAttribute("data-rel", src);
    img.setAttribute("src", resolveAsset(src));
  }
  return template.innerHTML;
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

// Ảnh: luôn dùng `data-rel` (đường dẫn trong vault) thay vì asset URL của webview,
// để markdown còn dùng được ngoài app (Obsidian, GitHub, máy khác).
turndown.addRule("coopnoteImages", {
  filter: "img",
  replacement: (_content, node) => {
    const el = node as HTMLElement;
    const rel = el.getAttribute("data-rel") ?? el.getAttribute("src") ?? "";
    const alt = (el.getAttribute("alt") ?? "").replace(/[[\]]/g, "");
    return rel ? `![${alt}](${rel})` : "";
  },
});

export function htmlToMd(html: string): string {
  const md = turndown.turndown(html);
  return `${md.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
