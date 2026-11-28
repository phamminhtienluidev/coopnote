import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, Code2, Eye, List, Loader2, X } from "lucide-react";
import type { Backlink, EditorChange, NoteDoc } from "@/lib/types";
import { ipc } from "@/lib/ipc";
import { Editor, type EditorHandle } from "./Editor";
import { PropsEditor } from "./PropsEditor";
import { mdToHtml, sanitizeHtml } from "./markdown-io";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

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

interface Heading {
  level: number;
  text: string;
}

/** Heading ngoài code fence — dùng cho panel mục lục. */
function parseHeadings(markdown: string): Heading[] {
  const out: Heading[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!match) continue;
    const text = (match[2] ?? "").trim();
    if (text) out.push({ level: (match[1] ?? "#").length, text });
  }
  return out;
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
  /** Tên note đang tồn tại (chữ thường) — chip [[...]] gãy sẽ khác màu. */
  knownLinks?: Set<string>;
  /** Bấm chip [[...]] → mở note đích. */
  onOpenWiki?: (target: string) => void;
  /** Sửa / thêm một prop frontmatter (byte-safe, chỉ đổi đúng dòng). */
  onSetProp?: (key: string, value: string) => void;
  /** Xoá một prop frontmatter. */
  onRemoveProp?: (key: string) => void;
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
  onSetProp,
  onRemoveProp,
  knownLinks,
  onOpenWiki,
  onCreateNote,
}: Props) {
  // File ngoài dialect, hoặc chứa cấu trúc editor chưa hỗ trợ (bảng, ảnh, footnote…)
  // → mở thẳng chế độ Nguồn (ADR-010), không để editor phá file.
  const [mode, setMode] = useState<"edit" | "source" | "preview">("edit");
  const [backlinks, setBacklinks] = useState<Backlink[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const editorApi = useRef<EditorHandle | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findInfo, setFindInfo] = useState({ index: 0, total: 0 });
  /** Tên ảnh → path trong vault, cho embed kiểu Obsidian ![[ảnh.png]]. */
  const [embeds, setEmbeds] = useState<Record<string, string>>({});

  const headings = useMemo(() => (doc ? parseHeadings(doc.body) : []), [doc]);
  const wordCount = useMemo(
    () => (doc ? doc.body.trim().split(/\s+/).filter(Boolean).length : 0),
    [doc],
  );

  /**
   * Bấm mục lục → cuộn tới heading tương ứng.
   *
   * Note có thể đang ở 3 chế độ: Soạn (`.coopnote-editor`), Xem (`.md-preview`),
   * Nguồn (textarea — không có heading để nhảy). Trước đây chỉ tìm trong editor
   * nên note có bảng (mở ở Xem) bấm mục lục không có tác dụng.
   */
  const jumpToHeading = (heading: Heading, occurrence: number) => {
    const scope =
      document.querySelector<HTMLElement>(".coopnote-editor") ??
      document.querySelector<HTMLElement>(".md-preview");
    if (!scope) return;

    const normalize = (text: string | null) =>
      (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();

    const all = Array.from(scope.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
    let nodes = all.filter(
      (el) => el.tagName === `H${heading.level}` && normalize(el.textContent) === normalize(heading.text),
    );
    if (nodes.length === 0) {
      nodes = all.filter((el) => normalize(el.textContent) === normalize(heading.text));
    }

    const target = nodes[occurrence] ?? nodes[0];
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const runFind = (query: string, forward = true) => {
    const result = editorApi.current?.find(query, forward) ?? { index: 0, total: 0 };
    setFindInfo(result);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!doc || mode !== "edit") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        window.setTimeout(() => {
          document.querySelector<HTMLInputElement>(".find-bar input")?.select();
        }, 0);
      } else if (e.key === "Escape" && findOpen) {
        setFindOpen(false);
        editorApi.current?.clearFind();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc, mode, findOpen]);

  useEffect(() => {
    if (!doc) {
      setEmbeds({});
      return;
    }
    const names = Array.from(doc.body.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)).map(
      (m) => (m[1] ?? "").trim(),
    );
    const unique = Array.from(new Set(names)).filter((name) =>
      /\.(png|jpe?g|gif|svg|webp)$/i.test(name),
    );
    if (unique.length === 0) {
      setEmbeds({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const pairs = await Promise.all(
        unique.map(async (name) => [name, await ipc.assetFind(name).catch(() => null)] as const),
      );
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const [name, rel] of pairs) {
        if (rel) map[name] = rel;
      }
      setEmbeds(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [doc?.path, doc?.updatedAt]);

  useEffect(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindInfo({ index: 0, total: 0 });
    editorApi.current?.clearFind();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.path]);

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
    // Không sửa được ở editor → mở chế độ Xem (đọc được ngay), vẫn có Nguồn để sửa.
    setMode(doc.lossless && doc.editorGaps.length === 0 ? "edit" : "preview");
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
    <div className="doc-shell">
    <article className="doc">
      <header className="mb-3">
        <div className="mb-2 flex items-center gap-2 font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
          <span className="truncate">{doc.path}</span>
          <span aria-hidden="true">·</span>
          <span>{wordCount} từ</span>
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
              aria-pressed={mode === "preview"}
              onClick={() => setMode("preview")}
              title="Chỉ đọc — hiển thị đầy đủ markdown (bảng, ảnh, code)"
            >
              <BookOpen size={12} aria-hidden="true" />
              Xem
            </button>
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
            <button
              type="button"
              className="btn"
              style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
              aria-pressed={outlineOpen}
              onClick={() => setOutlineOpen((v) => !v)}
              title="Mục lục (heading của note)"
              disabled={headings.length === 0}
            >
              <List size={12} aria-hidden="true" />
              Mục lục
            </button>
          </div>
        </div>

        {onSetProp || entries.length > 0 ? (
          <div className={entries.length > 0 ? "mt-2" : "mt-1"}>
            <PropsEditor
              props={doc.props}
              bare={entries.length === 0}
              readOnly={!onSetProp || !onRemoveProp}
              onSet={(key, value) => onSetProp?.(key, value)}
              onRemove={(key) => onRemoveProp?.(key)}
              onOpenLink={onOpenWiki}
            />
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
              Note có cấu trúc editor chưa sửa được: <b>{doc.editorGaps.join(", ")}</b>. Đang mở ở chế độ{" "}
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

      {findOpen && mode === "edit" ? (
        <div className="find-bar" role="search">
          <input
            autoFocus
            value={findQuery}
            placeholder="Tìm trong ghi chú… (Enter: tiếp, Shift+Enter: lùi)"
            aria-label="Tìm trong ghi chú"
            onChange={(e) => {
              setFindQuery(e.target.value);
              runFind(e.target.value, true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                runFind(findQuery, !e.shiftKey);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setFindOpen(false);
                editorApi.current?.clearFind();
              }
            }}
          />
          <span className="find-count">
            {findQuery.trim() ? `${findInfo.index}/${findInfo.total}` : ""}
          </span>
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 24, height: 24 }}
            aria-label="Kết quả trước"
            onClick={() => runFind(findQuery, false)}
          >
            <ChevronUp size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 24, height: 24 }}
            aria-label="Kết quả sau"
            onClick={() => runFind(findQuery, true)}
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 24, height: 24 }}
            aria-label="Đóng tìm kiếm"
            onClick={() => {
              setFindOpen(false);
              editorApi.current?.clearFind();
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {mode === "edit" ? (
        <Editor
          ref={editorApi}
          noteId={doc.id}
          reloadKey={doc.updatedAt}
          body={doc.body}
          onChange={(html) => onChange({ kind: "html", value: html })}
          resolveAsset={resolveAsset}
          knownLinks={knownLinks}
          embeds={embeds}
          onOpenWiki={onOpenWiki}
        />
      ) : mode === "preview" ? (
        <div
          className="md-preview"
          onClick={(e) => {
            const chip = (e.target as HTMLElement).closest("[data-wiki]");
            if (!chip) return;
            e.preventDefault();
            onOpenWiki?.(chip.getAttribute("data-wiki") ?? "");
          }}
          dangerouslySetInnerHTML={{
            __html: sanitizeHtml(mdToHtml(doc.body, resolveAsset, knownLinks, embeds)),
          }}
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

    {outlineOpen && headings.length > 0 ? (
      <aside className="doc-outline" aria-label="Mục lục">
        <div className="props-title">Mục lục</div>
        {headings.map((heading, index) => {
          // Đếm lần xuất hiện trước đó để phân biệt heading trùng tên.
          let occurrence = 0;
          for (let i = 0; i < index; i += 1) {
            const prev = headings[i];
            if (prev && prev.text === heading.text && prev.level === heading.level) {
              occurrence += 1;
            }
          }
          return (
            <button
              key={`${heading.level}-${heading.text}-${index}`}
              type="button"
              className="outline-item"
              data-level={heading.level}
              onClick={() => jumpToHeading(heading, occurrence)}
              title={heading.text}
            >
              {heading.text}
            </button>
          );
        })}
      </aside>
    ) : null}
    </div>
  );
}
