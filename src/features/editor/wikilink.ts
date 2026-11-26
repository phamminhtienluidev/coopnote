import { InputRule, Node, mergeAttributes } from "@tiptap/core";

/**
 * Node inline cho `[[Tên note]]`.
 *
 * Hiển thị **chỉ tên note** (không có dấu ngoặc) để câu văn không bị nặng mắt;
 * bấm vào để mở note đích. Khi markdown được lưu, `htmlToMd` trả lại nguyên
 * `[[Tên note]]` nên file vẫn chuẩn GFM/Obsidian.
 */
export const WikiLink = Node.create({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      target: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-wiki") ?? element.textContent ?? "",
        renderHTML: (attributes) => ({ "data-wiki": attributes.target }),
      },
      missing: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-missing") === "true",
        renderHTML: (attributes) => (attributes.missing ? { "data-missing": "true" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-wiki]" }];
  },

  /** Gõ `[[Tên]]` là biến ngay thành chip, không phải mở lại file. */
  addInputRules() {
    return [
      new InputRule({
        find: /\[\[([^[\]]+)\]\]$/,
        handler: ({ state, range, match }) => {
          const target = (match[1] ?? "").trim();
          if (!target) return;
          state.tr.replaceWith(range.from, range.to, this.type.create({ target, missing: false }));
        },
      }),
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "wikilink" }),
      node.attrs.target,
    ];
  },
});
