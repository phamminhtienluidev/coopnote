import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { EditorContent, useEditor, type Editor as TipTapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import BaseImage from "@tiptap/extension-image";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ipc, isTauri } from "@/lib/ipc";
import { prepareImage } from "@/lib/image";
import { mdToHtml } from "./markdown-io";
import { WikiLink } from "./wikilink";

/**
 * Ảnh có thêm `data-rel` = đường dẫn tương đối trong vault. Khi lưu, markdown dùng
 * `data-rel` (xem markdown-io) nên file vẫn dùng được ngoài app.
 */
const Image = BaseImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      "data-rel": {
        default: null,
        parseHTML: (element) => element.getAttribute("data-rel"),
        renderHTML: (attributes) =>
          attributes["data-rel"] ? { "data-rel": attributes["data-rel"] } : {},
      },
    };
  },
});

interface SlashItem {
  id: string;
  label: string;
  hint: string;
  run: (editor: TipTapEditor) => void;
}

const SLASH_ITEMS: SlashItem[] = [
  { id: "h1", label: "Tiêu đề 1", hint: "H1", run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: "h2", label: "Tiêu đề 2", hint: "H2", run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: "h3", label: "Tiêu đề 3", hint: "H3", run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: "bullet", label: "Danh sách", hint: "•", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "ordered", label: "Danh sách số", hint: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "task", label: "Checklist", hint: "[ ]", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "quote", label: "Trích dẫn", hint: "❝", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "code", label: "Khối code", hint: "</>", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: "hr", label: "Đường kẻ", hint: "—", run: (e) => e.chain().focus().setHorizontalRule().run() },
];

interface Props {
  /** Đổi khi mở note khác — dùng để nạp lại nội dung. */
  noteId: string;
  /** Đổi khi file bị sửa từ bên ngoài (watcher) để buộc nạp lại. */
  reloadKey: number;
  body: string;
  onChange: (html: string) => void;
  /** Tên note đang tồn tại (chữ thường) — để tô khác link gãy. */
  knownLinks?: Set<string>;
  /** Tên file → đường dẫn trong vault (embed ảnh ![[...]]). */
  embeds?: Record<string, string>;
  /** Bấm vào chip [[...]] → mở note đích. */
  onOpenWiki?: (target: string) => void;
  /** `.assets/…` → URL hiển thị được trong webview (Tauri asset protocol). */
  resolveAsset?: (rel: string) => string;
}

export interface EditorHandle {
  /** Chọn kết quả khớp tiếp theo (hoặc trước đó). Trả về vị trí/tổng số. */
  find: (query: string, forward?: boolean) => { index: number; total: number };
  clearFind: () => void;
}

interface Match {
  from: number;
  to: number;
}

export const Editor = forwardRef<EditorHandle, Props>(function Editor({
  noteId,
  reloadKey,
  body,
  onChange,
  resolveAsset,
  knownLinks,
  embeds,
  onOpenWiki,
}: Props, ref) {
  const editorRef = useRef<TipTapEditor | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);

  const insertImageFile = useCallback(
    async (file: File) => {
      setPasteError(null);
      try {
        const prepared = await prepareImage(file);
        const saved = await ipc.assetSave(prepared.base64);
        const src = isTauri() ? convertFileSrc(saved.abs) : `data:${prepared.mime};base64,${prepared.base64}`;
        editorRef.current
          ?.chain()
          .focus()
          .setImage({
            src,
            alt: file.name,
            "data-rel": saved.rel,
          } as never)
          .run();
      } catch (err) {
        setPasteError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const [, setTick] = useState(0);
  const [slash, setSlash] = useState<{ index: number; x: number; y: number } | null>(null);
  const slashRef = useRef<{ index: number; x: number; y: number } | null>(null);
  slashRef.current = slash;

  /** Bỏ ký tự "/" vừa gõ rồi chạy lệnh của menu. */
  const runSlash = useCallback((item: SlashItem | undefined) => {
    const instance = editorRef.current;
    setSlash(null);
    if (!instance || !item) return;
    const from = instance.state.selection.from;
    if (from > 0) {
      instance.chain().focus().deleteRange({ from: from - 1, to: from }).run();
    }
    item.run(instance);
  }, []);

  /** Đóng slash menu khi bấm ra ngoài. */
  useEffect(() => {
    if (!slash) return;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".slash-menu")) return;
      setSlash(null);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [slash]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Đã tự cấu hình Link bên dưới
        link: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
      }),
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: "Bắt đầu viết… gõ / để xem lệnh (sắp có)" }),
      // Checklist: "- [ ] việc" (GFM) ⇄ task item có tick bấm được.
      TaskList,
      TaskItem.configure({ nested: true }),
      // Bảng Markdown: sửa ô trực tiếp, thêm/xoá dòng cột.
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Image.configure({ inline: false, allowBase64: false }),
      WikiLink,
    ],
    content: mdToHtml(body, resolveAsset, knownLinks, embeds),
    editorProps: {
      attributes: {
        class: "coopnote-editor",
        "aria-label": "Nội dung ghi chú",
        role: "textbox",
        "aria-multiline": "true",
      },
      handleKeyDown: (_view, event) => {
        const instance = editorRef.current;
        if (!instance) return false;
        const menu = slashRef.current;
        if (menu) {
          if (event.key === "Escape") {
            setSlash(null);
            return true;
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setSlash({
              ...menu,
              index: (menu.index + step + SLASH_ITEMS.length) % SLASH_ITEMS.length,
            });
            return true;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            runSlash(SLASH_ITEMS[menu.index] ?? SLASH_ITEMS[0]);
            return true;
          }
        }
        if (event.key === "/" && instance.state.selection.empty) {
          const { $from } = instance.state.selection;
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
          if (before === "") {
            window.setTimeout(() => {
              const coords = instance.view.coordsAtPos(instance.state.selection.from);
              setSlash({ index: 0, x: coords.left, y: coords.bottom + 4 });
            }, 0);
          }
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
          file.type.startsWith("image/"),
        );
        if (files.length === 0) return false;
        event.preventDefault();
        const [first] = files;
        if (first) void insertImageFile(first);
        return true;
      },
    },
    onSelectionUpdate: () => setTick((v) => v + 1),
    onTransaction: () => setTick((v) => v + 1),
    onUpdate: ({ editor: instance }) => {
      // Không serialize markdown ở đây: chi phí O(kích thước note) mỗi keystroke
      // (đo được 14ms @20KB, 55ms @98KB). App chỉ chuyển khi thực sự lưu.
      onChange(instance.getHTML());
    },
  });

  editorRef.current = editor;

  const findState = useRef<{ query: string; matches: Match[]; index: number }>({
    query: "",
    matches: [],
    index: -1,
  });

  useImperativeHandle(
    ref,
    () => ({
      find(query: string, forward = true) {
        const instance = editorRef.current;
        const needle = query.trim();
        if (!instance || !needle) {
          findState.current = { query: "", matches: [], index: -1 };
          return { index: 0, total: 0 };
        }

        if (findState.current.query !== needle) {
          const matches: Match[] = [];
          const lower = needle.toLowerCase();
          instance.state.doc.descendants((node, pos) => {
            if (!node.isText || !node.text) return;
            const text = node.text.toLowerCase();
            let at = text.indexOf(lower);
            while (at >= 0) {
              matches.push({ from: pos + at, to: pos + at + lower.length });
              at = text.indexOf(lower, at + 1);
            }
          });
          findState.current = { query: needle, matches, index: -1 };
        }

        const current = findState.current;
        if (current.matches.length === 0) return { index: 0, total: 0 };

        const step = forward ? 1 : -1;
        current.index =
          (current.index + step + current.matches.length) % current.matches.length;
        const match = current.matches[current.index];
        if (!match) return { index: 0, total: current.matches.length };

        instance.commands.setTextSelection({ from: match.from, to: match.to });
        instance.commands.scrollIntoView();
        return { index: current.index + 1, total: current.matches.length };
      },
      clearFind() {
        findState.current = { query: "", matches: [], index: -1 };
      },
    }),
    [],
  );

  // Mở note khác hoặc file đổi từ bên ngoài → nạp lại, không phát sinh update giả.
  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(mdToHtml(body, resolveAsset, knownLinks, embeds), { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, noteId, reloadKey]);

  if (!editor) return null;

  return (
    <>
      {pasteError ? (
        <div className="callout" data-tone="danger" role="alert" style={{ margin: "0 0 8px" }}>
          <span>Không dán được ảnh: {pasteError}</span>
        </div>
      ) : null}
      <div className="editor-toolbar" role="toolbar" aria-label="Định dạng">
        {[
          { key: "h1", label: "H1", active: editor.isActive("heading", { level: 1 }), run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
          { key: "h2", label: "H2", active: editor.isActive("heading", { level: 2 }), run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
          { key: "h3", label: "H3", active: editor.isActive("heading", { level: 3 }), run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
        ].map((b) => (
          <button key={b.key} type="button" className="btn" aria-pressed={b.active} onClick={b.run}>
            {b.label}
          </button>
        ))}

        <span className="tb-sep" aria-hidden="true" />

        <button type="button" className="btn" aria-pressed={editor.isActive("bold")} title="Đậm (Ctrl B)" style={{ fontWeight: 700 }} onClick={() => editor.chain().focus().toggleBold().run()}>B</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("italic")} title="Nghiêng (Ctrl I)" style={{ fontStyle: "italic" }} onClick={() => editor.chain().focus().toggleItalic().run()}>I</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("strike")} title="Gạch ngang" style={{ textDecoration: "line-through" }} onClick={() => editor.chain().focus().toggleStrike().run()}>S</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("code")} title="Code inline" onClick={() => editor.chain().focus().toggleCode().run()}>{"</>"}</button>

        <span className="tb-sep" aria-hidden="true" />

        <button type="button" className="btn" aria-pressed={editor.isActive("bulletList")} title="Danh sách" onClick={() => editor.chain().focus().toggleBulletList().run()}>•</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("orderedList")} title="Danh sách số" onClick={() => editor.chain().focus().toggleOrderedList().run()}>1.</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("taskList")} title="Checklist" onClick={() => editor.chain().focus().toggleTaskList().run()}>☑</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("blockquote")} title="Trích dẫn" onClick={() => editor.chain().focus().toggleBlockquote().run()}>❝</button>
        <button type="button" className="btn" aria-pressed={editor.isActive("codeBlock")} title="Khối code" onClick={() => editor.chain().focus().toggleCodeBlock().run()}>{"{ }"}</button>
        <button type="button" className="btn" title="Đường kẻ" onClick={() => editor.chain().focus().setHorizontalRule().run()}>—</button>
        <button
          type="button"
          className="btn"
          title="Chèn bảng 3×3"
          onClick={() =>
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
          }
        >
          ▦
        </button>
        {editor.isActive("table") ? (
          <>
            <button type="button" className="btn" title="Thêm dòng" onClick={() => editor.chain().focus().addRowAfter().run()}>
              +dòng
            </button>
            <button type="button" className="btn" title="Thêm cột" onClick={() => editor.chain().focus().addColumnAfter().run()}>
              +cột
            </button>
            <button type="button" className="btn" title="Xoá bảng" onClick={() => editor.chain().focus().deleteTable().run()}>
              ⊟
            </button>
          </>
        ) : null}

        <span className="tb-sep" aria-hidden="true" />

        <button type="button" className="btn" title="Hoàn tác (Ctrl Z)" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>↶</button>
        <button type="button" className="btn" title="Làm lại (Ctrl Shift Z)" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>↷</button>
      </div>

      <div
        className="editor-click-layer"
        onClick={(e) => {
          const chip = (e.target as HTMLElement).closest("[data-wiki]");
          if (!chip) return;
          e.preventDefault();
          onOpenWiki?.(chip.getAttribute("data-wiki") ?? "");
        }}
      >
        <EditorContent editor={editor} />
      </div>

      {slash ? (
        <div
          className="slash-menu"
          role="menu"
          aria-label="Chèn khối"
          style={{ left: Math.min(slash.x, window.innerWidth - 240), top: slash.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {SLASH_ITEMS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className="row w-full"
              data-active={index === slash.index}
              onMouseEnter={() => setSlash({ ...slash, index })}
              onClick={() => runSlash(item)}
            >
              <span className="truncate">{item.label}</span>
              <span className="slash-hint">{item.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
});
