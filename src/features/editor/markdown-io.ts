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

/** `<li>` có checkbox (GFM task list) → chuyển sang markup TipTap TaskItem. */
function convertTaskItem(li: HTMLElement): HTMLElement {
  const box = li.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!box) return li;
  const checked = box.hasAttribute("checked");
  box.remove();
  li.setAttribute("data-type", "taskItem");
  li.setAttribute("data-checked", checked ? "true" : "false");
  li.removeAttribute("class");
  return li;
}

/**
 * marked xuất `- [ ] việc` thành `<ul><li><input type="checkbox">…`, còn TipTap
 * cần `ul[data-type=taskList] > li[data-type=taskItem][data-checked]`. Nếu danh
 * sách trộn task và thường, tách thành nhiều `<ul>` để không mất dấu tick.
 */
function normalizeTaskLists(root: ParentNode) {
  const lists = Array.from(root.querySelectorAll("ul"));
  for (const ul of lists) {
    if (ul.getAttribute("data-type") === "taskList") continue;

    const items = Array.from(ul.children).filter(
      (el): el is HTMLElement => el.tagName === "LI",
    );
    if (items.length === 0) continue;

    const isTask = (li: HTMLElement) => li.querySelector('input[type="checkbox"]') !== null;
    if (!items.some(isTask)) continue;

    if (items.every(isTask)) {
      ul.setAttribute("data-type", "taskList");
      for (const li of items) convertTaskItem(li);
      continue;
    }

    // Trộn task + thường: chia thành các nhóm liên tiếp cùng loại.
    const parent = ul.parentNode;
    if (!parent) continue;

    const groups: Array<{ task: boolean; items: HTMLElement[] }> = [];
    for (const li of items) {
      const task = isTask(li);
      const last = groups[groups.length - 1];
      if (last && last.task === task) last.items.push(li);
      else groups.push({ task, items: [li] });
    }

    for (const group of groups) {
      const list = document.createElement("ul");
      if (group.task) list.setAttribute("data-type", "taskList");
      for (const li of group.items) {
        list.appendChild(group.task ? convertTaskItem(li) : li);
      }
      parent.insertBefore(list, ul);
    }
    parent.removeChild(ul);
  }
}

/**
 * Markdown → HTML cho editor.
 *
 * `resolveAsset` (tuỳ chọn) biến `.assets/…` thành URL hiển thị được (asset protocol),
 * đồng thời ghi lại `data-rel` để khi lưu trả về đúng đường dẫn tương đối.
 */
const WIKI_RE = /\[\[([^[\]]+)\]\]/g;
const EMBED_RE = /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i;

function isKnownTarget(target: string, known?: Set<string>): boolean {
  if (!known) return true;
  const key = target.trim().toLowerCase().replace(/\.md$/, "");
  return known.has(key);
}

/**
 * [[Tên note]] -> <span data-wiki="Tên note">Tên note</span> để editor hiển thị
 * chip gọn thay vì nguyên dấu ngoặc. Bỏ qua code/pre (giữ nguyên văn).
 */
/** Embed ảnh kiểu Obsidian: ![[ảnh.png]] -> <img> nếu tìm được file trong vault. */
function decorateEmbeds(
  root: ParentNode,
  embeds: Record<string, string> | undefined,
  resolveAsset?: (rel: string) => string,
) {
  if (!embeds) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.nodeValue?.includes("![[")) texts.push(node);
  }

  for (const text of texts) {
    const parent = text.parentElement;
    if (!parent || parent.closest("code, pre")) continue;

    const value = text.nodeValue ?? "";
    EMBED_RE.lastIndex = 0;
    let last = 0;
    let match: RegExpExecArray | null;
    let fragment: DocumentFragment | null = null;

    while ((match = EMBED_RE.exec(value)) !== null) {
      const name = (match[1] ?? "").trim();
      if (!name || !IMAGE_EXT.test(name)) continue;
      const rel = embeds[name];
      if (!rel) continue;

      fragment ??= document.createDocumentFragment();
      if (match.index > last) {
        fragment.appendChild(document.createTextNode(value.slice(last, match.index)));
      }
      const img = document.createElement("img");
      img.setAttribute("src", resolveAsset ? resolveAsset(rel) : rel);
      img.setAttribute("data-rel", rel);
      img.setAttribute("alt", (match[2] ?? name).trim());
      fragment.appendChild(img);
      last = match.index + match[0].length;
    }

    if (!fragment) continue;
    if (last < value.length) fragment.appendChild(document.createTextNode(value.slice(last)));
    text.replaceWith(fragment);
  }
}

const CALLOUT_TONES = new Set(["note", "info", "tip", "success", "warning", "danger", "error", "quote"]);

/** Obsidian callout: > [!note] Tiêu đề -> blockquote có data-callout (bỏ marker). */
function decorateCallouts(root: ParentNode) {
  for (const quote of Array.from(root.querySelectorAll("blockquote"))) {
    const first = quote.querySelector("p");
    if (!first) continue;
    const text = first.textContent ?? "";
    const match = /^\s*\[!([a-zA-Z]+)\][+-]?\s*/.exec(text);
    if (!match) continue;

    const kind = (match[1] ?? "note").toLowerCase();
    const node = first.firstChild;
    if (node && node.nodeType === Node.TEXT_NODE) {
      node.nodeValue = (node.nodeValue ?? "").replace(match[0], "");
    }
    quote.setAttribute("data-callout", CALLOUT_TONES.has(kind) ? kind : "note");
  }
}

function decorateWikiLinks(root: ParentNode, known?: Set<string>) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.nodeValue?.includes("[[")) texts.push(node);
  }

  for (const text of texts) {
    const parent = text.parentElement;
    if (!parent || parent.closest("code, pre")) continue;

    const value = text.nodeValue ?? "";
    WIKI_RE.lastIndex = 0;
    let last = 0;
    let match: RegExpExecArray | null;
    let fragment: DocumentFragment | null = null;

    while ((match = WIKI_RE.exec(value)) !== null) {
      fragment ??= document.createDocumentFragment();
      if (match.index > last) {
        fragment.appendChild(document.createTextNode(value.slice(last, match.index)));
      }
      if (match.index > 0 && value[match.index - 1] === "!") continue;
      const target = (match[1] ?? "").trim();
      if (!target) continue;
      const span = document.createElement("span");
      span.setAttribute("data-wiki", target);
      if (!isKnownTarget(target, known)) span.setAttribute("data-missing", "true");
      span.className = "wikilink";
      span.textContent = target;
      fragment.appendChild(span);
      last = match.index + match[0].length;
    }

    if (!fragment) continue;
    if (last < value.length) fragment.appendChild(document.createTextNode(value.slice(last)));
    text.replaceWith(fragment);
  }
}

export function mdToHtml(
  md: string,
  resolveAsset?: (rel: string) => string,
  knownLinks?: Set<string>,
  embeds?: Record<string, string>,
): string {
  const html = marked.parse(md, { async: false }) as string;
  const template = document.createElement("template");
  template.innerHTML = html;

  normalizeTaskLists(template.content);
  decorateEmbeds(template.content, embeds, resolveAsset);
  decorateCallouts(template.content);
  decorateWikiLinks(template.content, knownLinks);

  if (resolveAsset) {
    for (const img of template.content.querySelectorAll("img[src]")) {
      const src = img.getAttribute("src") ?? "";
      if (!isVaultRelative(src)) continue;
      img.setAttribute("data-rel", src);
      img.setAttribute("src", resolveAsset(src));
    }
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

// Checklist: TipTap TaskItem → `- [ ]` / `- [x]` (giữ dấu tick qua round-trip).
turndown.addRule("coopnoteTaskList", {
  filter: (node) =>
    node.nodeName === "UL" && (node as HTMLElement).getAttribute("data-type") === "taskList",
  replacement: (_content, node) => {
    const items = Array.from((node as HTMLElement).children).filter(
      (el) => el.tagName === "LI",
    );
    const lines = items.map((li) => {
      const checked = li.getAttribute("data-checked") === "true";
      const clone = li.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("label, input").forEach((el) => el.remove());
      const inner = turndown.turndown(clone.innerHTML).trim();
      const [first = "", ...rest] = inner.split("\n");
      const head = `- ${checked ? "[x]" : "[ ]"} ${first}`.trimEnd();
      if (rest.length === 0) return head;
      return [head, ...rest.map((line) => (line.trim() ? `  ${line}` : ""))].join("\n");
    });
    return `\n${lines.join("\n")}\n`;
  },
});

// Wiki link: chip trong editor -> trả lại [[Tên note]] trong markdown.
turndown.addRule("coopnoteWikiLink", {
  filter: (node) => node.nodeName === "SPAN" && (node as HTMLElement).hasAttribute("data-wiki"),
  replacement: (_content, node) => {
    const target = (node as HTMLElement).getAttribute("data-wiki") ?? "";
    return target ? "[[" + target + "]]" : "";
  },
});

/**
 * Làm sạch HTML trước khi hiển thị ở chế độ Xem: bỏ script/style/iframe,
 * thuộc tính on* và URL javascript:.
 */
export function sanitizeHtml(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;

  template.content
    .querySelectorAll("script, style, iframe, object, embed, link, meta, base, form")
    .forEach((el) => el.remove());

  for (const el of Array.from(template.content.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (
        (name === "href" || name === "src" || name === "xlink:href") &&
        /^\s*javascript:/i.test(attr.value)
      ) {
        el.removeAttribute(attr.name);
      }
    }
  }

  return template.innerHTML;
}

// Bảng: TipTap xuất <table> (có thể kèm <colgroup>, ô bọc <p>). gfm không nhận ra
// heading row trong trường hợp đó nên giữ nguyên HTML — ghi đè để luôn ra bảng pipe.
turndown.addRule("coopnoteTable", {
  filter: (node) => node.nodeName === "TABLE",
  replacement: (_content, node) => {
    const table = node as HTMLTableElement;
    const rows = Array.from(table.rows ?? []);
    if (rows.length === 0) return "";

    const cellText = (cell: HTMLTableCellElement) =>
      turndown
        .turndown(cell.innerHTML)
        .replace(/\s*\n+\s*/g, " ")
        .trim()
        .replace(/\|/g, "\\|");

    const lines = rows.map((row) => {
      const cells = Array.from(row.cells).map(cellText);
      return `| ${cells.join(" | ")} |`;
    });
    const cols = Math.max(...rows.map((row) => row.cells.length));
    const separator = `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`;
    lines.splice(1, 0, separator);
    return `\n\n${lines.join("\n")}\n\n`;
  },
});

// Heading: turndown escape `0.` thành `0\.`; bỏ escape và giữ đúng cấp 1–6.
turndown.addRule("coopnoteHeading", {
  filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
  replacement: (content, node) => {
    const level = Number(node.nodeName.slice(1));
    const text = content
      .replace(/\\([.\-+*_`#>])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    return `\n\n${"#".repeat(level)} ${text}\n\n`;
  },
});

// Ô bảng: TipTap bọc nội dung trong <p> nên content có xuống dòng — gộp lại
// và thoát dấu | để bảng không vỡ khi lưu.
turndown.addRule("coopnoteTableCell", {
  filter: ["th", "td"],
  replacement: (content, node) => {
    const index = Array.prototype.indexOf.call(node.parentNode?.childNodes ?? [], node);
    const prefix = index === 0 ? "| " : " ";
    const text = content
      .replace(/\s*\n+\s*/g, " ")
      .trim()
      .replace(/\|/g, "\\|");
    return prefix + text + " |";
  },
});

export function htmlToMd(html: string): string {
  const md = turndown.turndown(html);
  return `${md.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
