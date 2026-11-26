import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor as TipTapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { TaskItem, TaskList } from "@tiptap/extension-list";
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

interface Props {
  /** Đổi khi mở note khác — dùng để nạp lại nội dung. */
  noteId: string;
  /** Đổi khi file bị sửa từ bên ngoài (watcher) để buộc nạp lại. */
  reloadKey: number;
  body: string;
  onChange: (html: string) => void;
  /** Tên note đang tồn tại (chữ thường) — để tô khác link gãy. */
  knownLinks?: Set<string>;
  /** Bấm vào chip [[...]] → mở note đích. */
  onOpenWiki?: (target: string) => void;
  /** `.assets/…` → URL hiển thị được trong webview (Tauri asset protocol). */
  resolveAsset?: (rel: string) => string;
}

export function Editor({
  noteId,
  reloadKey,
  body,
  onChange,
  resolveAsset,
  knownLinks,
  onOpenWiki,
}: Props) {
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

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Đã tự cấu hình Link bên dưới
        link: false,
        heading: { levels: [1, 2, 3] },
      }),
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: "Bắt đầu viết… gõ / để xem lệnh (sắp có)" }),
      // Checklist: "- [ ] việc" (GFM) ⇄ task item có tick bấm được.
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ inline: false, allowBase64: false }),
      WikiLink,
    ],
    content: mdToHtml(body, resolveAsset, knownLinks),
    editorProps: {
      attributes: {
        class: "coopnote-editor",
        "aria-label": "Nội dung ghi chú",
        role: "textbox",
        "aria-multiline": "true",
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
    onUpdate: ({ editor: instance }) => {
      // Không serialize markdown ở đây: chi phí O(kích thước note) mỗi keystroke
      // (đo được 14ms @20KB, 55ms @98KB). App chỉ chuyển khi thực sự lưu.
      onChange(instance.getHTML());
    },
  });

  editorRef.current = editor;

  // Mở note khác hoặc file đổi từ bên ngoài → nạp lại, không phát sinh update giả.
  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(mdToHtml(body, resolveAsset, knownLinks), { emitUpdate: false });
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
    </>
  );
}
