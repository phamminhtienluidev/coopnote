import { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { mdToHtml } from "./markdown-io";

interface Props {
  /** Đổi khi mở note khác — dùng để nạp lại nội dung. */
  noteId: string;
  /** Đổi khi file bị sửa từ bên ngoài (watcher) để buộc nạp lại. */
  reloadKey: number;
  body: string;
  onChange: (html: string) => void;
}

export function Editor({ noteId, reloadKey, body, onChange }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Đã tự cấu hình Link bên dưới
        link: false,
        heading: { levels: [1, 2, 3] },
      }),
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: "Bắt đầu viết… gõ / để xem lệnh (sắp có)" }),
    ],
    content: mdToHtml(body),
    editorProps: {
      attributes: {
        class: "coopnote-editor",
        "aria-label": "Nội dung ghi chú",
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: ({ editor: instance }) => {
      // Không serialize markdown ở đây: chi phí O(kích thước note) mỗi keystroke
      // (đo được 14ms @20KB, 55ms @98KB). App chỉ chuyển khi thực sự lưu.
      onChange(instance.getHTML());
    },
  });

  // Mở note khác hoặc file đổi từ bên ngoài → nạp lại, không phát sinh update giả.
  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(mdToHtml(body), { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, noteId, reloadKey]);

  if (!editor) return null;

  return <EditorContent editor={editor} />;
}
