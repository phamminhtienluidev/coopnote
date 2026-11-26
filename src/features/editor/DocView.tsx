import { useEffect, useState } from "react";
import { Calendar, Code2, Eye, Loader2, User } from "lucide-react";
import type { Backlink, EditorChange, NoteDoc, PropValue } from "@/lib/types";
import { ipc } from "@/lib/ipc";
import { Editor } from "./Editor";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

function formatValue(value: PropValue): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

function PropChip({ name, value }: { name: string; value: PropValue }) {
  if (name === "status") {
    return (
      <span className="chip">
        <span className="chip-dot" data-status={formatValue(value)} aria-hidden="true" />
        <b>{formatValue(value)}</b>
      </span>
    );
  }
  if (name === "due") {
    return (
      <span className="chip">
        <Calendar size={11} aria-hidden="true" />
        {formatValue(value)}
      </span>
    );
  }
  if (name === "assignee") {
    return (
      <span className="chip">
        <User size={11} aria-hidden="true" />
        {formatValue(value)}
      </span>
    );
  }
  return (
    <span className="chip">
      <span style={{ opacity: 0.7 }}>{name}</span>
      <b>{formatValue(value)}</b>
    </span>
  );
}

function SaveBadge({ state }: { state: SaveState }) {
  const text =
    state === "saving"
      ? "Đang lưu…"
      : state === "saved"
        ? "Đã lưu"
        : state === "dirty"
          ? "Chưa lưu"
          : state === "error"
            ? "Lỗi khi lưu"
            : state === "conflict"
              ? "Xung đột — chưa lưu"
              : "";
  if (!text) return null;

  return (
    <span
      className="flex items-center gap-1 font-mono text-[10.5px]"
      style={{
        color:
          state === "error" || state === "conflict" ? "var(--destructive)" : "var(--muted-fg)",
      }}
      role="status"
      aria-live="polite"
    >
      {state === "saving" ? <Loader2 size={10} className="animate-spin" aria-hidden="true" /> : null}
      {text}
    </span>
  );
}

interface Props {
  doc: NoteDoc | null;
  loading: boolean;
  saveState: SaveState;
  saveError: string | null;
  /** File bị sửa bên ngoài trong lúc đang gõ → cần người dùng chọn. */
  conflict?: boolean;
  onReloadDisk?: () => void;
  onForceSave?: () => void;
  /** Lỗi khi nạp file (file bị xoá/đổi tên bên ngoài). */
  loadError?: string | null;
  onChange: (change: EditorChange) => void;
  onOpenNote?: (path: string) => void;
  /** `.assets/…` → URL hiển thị được trong webview. */
  resolveAsset?: (rel: string) => string;
  /** Tạo ghi chú mới khi vault chưa có ghi chú nào. */
  onCreateNote?: () => void;
}

export function DocView({
  doc,
  loading,
  saveState,
  saveError,
  conflict = false,
  onReloadDisk,
  onForceSave,
  loadError,
  onChange,
  onOpenNote,
  resolveAsset,
  onCreateNote,
}: Props) {
  // File ngoài dialect, hoặc chứa cấu trúc editor chưa hỗ trợ (bảng, ảnh, footnote…)
  // → mở thẳng chế độ Nguồn (ADR-010), không để editor phá file.
  const [mode, setMode] = useState<"edit" | "source">("edit");
  const [backlinks, setBacklinks] = useState<Backlink[]>([]);

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void (async () => {
      try {
        const links = await ipc.backlinks(doc.path);
        if (!cancelled) setBacklinks(links);
      } catch {
        if (!cancelled) setBacklinks([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc?.path, doc?.updatedAt]);
  const canEdit = Boolean(doc?.lossless) && (doc?.editorGaps.length ?? 0) === 0;

  useEffect(() => {
    if (!doc) return;
    setMode(doc.lossless && doc.editorGaps.length === 0 ? "edit" : "source");
  }, [doc?.id, doc?.lossless, doc?.editorGaps]);

  if (loading) {
    return (
      <div className="doc" aria-busy="true">
        <div className="h-7 w-64 rounded" style={{ background: "var(--muted)" }} />
        <div className="mt-6 space-y-3">
          {[92, 78, 86, 60].map((w) => (
            <div key={w} className="h-3.5 rounded" style={{ width: `${w}%`, background: "var(--muted)" }} />
          ))}
        </div>
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="doc">
        <h1 style={{ fontSize: 20 }}>{loadError ? "Không mở được ghi chú" : "Chưa chọn ghi chú"}</h1>
        {loadError ? (
          <div className="callout" data-tone="danger" role="alert">
            <span>{loadError}</span>
          </div>
        ) : (
          <>
            <p style={{ color: "var(--muted-fg)" }}>
              Chọn một file ở cột trái, hoặc nhấn Ctrl K để mở nhanh.
            </p>
            {onCreateNote ? (
              <button
                type="button"
                className="btn"
                data-variant="primary"
                style={{ height: 34, padding: "0 14px", marginTop: 10 }}
                onClick={onCreateNote}
              >
                Tạo ghi chú đầu tiên
              </button>
            ) : null}
          </>
        )}
      </div>
    );
  }

  const entries = Object.entries(doc.props);

  return (
    <article className="doc">
      <header className="mb-6">
        <div className="mb-2 flex items-center gap-2 font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
          <span className="truncate">{doc.path}</span>
          <span aria-hidden="true">·</span>
          <SaveBadge state={saveState} />
        </div>

        <div className="flex items-start justify-between gap-4">
          <h1>{doc.title}</h1>
          <div
            className="mt-1 flex shrink-0 items-center rounded-[6px] border p-0.5"
            style={{ borderColor: "var(--border)", background: "var(--card)" }}
            role="group"
            aria-label="Chế độ hiển thị"
          >
            <button
              type="button"
              className="btn"
              style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
              aria-pressed={mode === "edit"}
              onClick={() => setMode("edit")}
              disabled={!canEdit}
              title={canEdit ? "Chế độ soạn thảo" : "File chứa cấu trúc editor chưa hỗ trợ — chỉ sửa nguồn"}
            >
              <Eye size={12} aria-hidden="true" />
              Soạn
            </button>
            <button
              type="button"
              className="btn"
              style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
              aria-pressed={mode === "source"}
              onClick={() => setMode("source")}
              title="Nguồn Markdown"
            >
              <Code2 size={12} aria-hidden="true" />
              Nguồn
            </button>
          </div>
        </div>

        {entries.length > 0 ? (
          <div className="props mt-4">
            {entries.map(([name, value]) => (
              <PropChip key={name} name={name} value={value} />
            ))}
          </div>
        ) : null}

        {!doc.lossless ? (
          <div className="callout" data-tone="warn">
            <span>
              File có cú pháp ngoài dialect nên app đang mở ở chế độ <b>Nguồn</b> để không làm
              hỏng nội dung.
            </span>
          </div>
        ) : doc.editorGaps.length > 0 ? (
          <div className="callout" data-tone="warn">
            <span>
              Editor chưa hỗ trợ: <b>{doc.editorGaps.join(", ")}</b>. Đang mở ở chế độ{" "}
              <b>Nguồn</b> — sửa ở đây vẫn an toàn, chỉ không có định dạng trực quan.
            </span>
          </div>
        ) : null}

        {saveError ? (
          <div className="callout" data-tone="danger" role="alert">
            <span>{saveError}</span>
            {conflict ? (
              <div className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn"
                  data-variant="primary"
                  style={{ height: 28, padding: "0 10px", fontSize: 12 }}
                  onClick={onReloadDisk}
                >
                  Tải bản trên đĩa
                </button>
                <button
                  type="button"
                  className="btn"
                  data-variant="outline"
                  style={{ height: 28, padding: "0 10px", fontSize: 12 }}
                  onClick={onForceSave}
                >
                  Ghi đè bằng bản của tôi
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </header>

      {mode === "edit" ? (
        <Editor
          noteId={doc.id}
          reloadKey={doc.updatedAt}
          body={doc.body}
          onChange={(html) => onChange({ kind: "html", value: html })}
          resolveAsset={resolveAsset}
        />
      ) : (
        <textarea
          className="source-editor"
          aria-label="Markdown nguồn"
          spellCheck={false}
          value={doc.body}
          onChange={(e) => onChange({ kind: "md", value: e.target.value })}
        />
      )}
      {backlinks.length > 0 ? (
        <section className="backlinks" aria-label="Được nhắc tới ở">
          <h2 className="section-label" style={{ padding: 0, marginBottom: 8 }}>
            Được nhắc tới ở ({backlinks.length})
          </h2>
          <ul className="space-y-1">
            {backlinks.map((link) => (
              <li key={link.id}>
                <button
                  type="button"
                  className="row"
                  style={{ height: 30, paddingLeft: 6 }}
                  onClick={() => onOpenNote?.(link.path)}
                >
                  <span className="row-mark" aria-hidden="true" />
                  <span className="truncate">{link.title}</span>
                  <span className="ml-auto truncate font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                    {link.path}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
