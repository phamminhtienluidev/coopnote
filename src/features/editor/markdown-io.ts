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
export function mdToHtml(md: string, resolveAsset?: (rel: string) => string): string {
  const html = marked.parse(md, { async: false }) as string;
  const template = document.createElement("template");
  template.innerHTML = html;

  normalizeTaskLists(template.content);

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

export function htmlToMd(html: string): string {
  const md = turndown.turndown(html);
  return `${md.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
