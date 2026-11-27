import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { ipc } from "@/lib/ipc";
import type { TrashEntry } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Sau khi khôi phục: mở note vừa khôi phục. */
  onRestored: (path: string) => void;
}

function formatTime(ms: number): string {
  if (!ms) return "";
  const date = new Date(ms);
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TrashPanel({ open, onClose, onRestored }: Props) {
  const [items, setItems] = useState<TrashEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems(await ipc.trashList());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setItems([]);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  if (!open) return null;

  const restore = async (entry: TrashEntry) => {
    setBusy(entry.id);
    try {
      const path = await ipc.trashRestore(entry.id);
      await load();
      onRestored(path);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const purge = async (entry: TrashEntry) => {
    const ok = window.confirm(
      `Xoá vĩnh viễn "${entry.path}"? Không thể hoàn tác.`,
    );
    if (!ok) return;
    setBusy(entry.id);
    try {
      await ipc.trashPurge(entry.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const empty = async () => {
    if (!items || items.length === 0) return;
    const ok = window.confirm(`Dọn sạch ${items.length} mục trong thùng rác? Không thể hoàn tác.`);
    if (!ok) return;
    try {
      await ipc.trashEmpty();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Thùng rác"
        style={{ width: 560, padding: 12 }}
      >
        <div className="flex items-center justify-between" style={{ marginBottom: 8 }}>
          <h2 style={{ fontSize: 13, fontWeight: 600 }}>Thùng rác</h2>
          <button
            type="button"
            className="btn"
            style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
            onClick={() => void empty()}
            disabled={!items || items.length === 0}
          >
            <Trash2 size={12} aria-hidden="true" />
            <span style={{ marginLeft: 5 }}>Dọn sạch</span>
          </button>
        </div>

        {error ? (
          <div className="callout" data-tone="danger" role="alert" style={{ marginBottom: 8 }}>
            <span>{error}</span>
          </div>
        ) : null}

        <div
          style={{
            maxHeight: 360,
            overflowY: "auto",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-sm)",
            padding: 4,
          }}
        >
          {items === null ? (
            <div className="row" style={{ cursor: "default" }}>
              <span style={{ fontSize: 12, color: "var(--muted-fg)" }}>Đang tải…</span>
            </div>
          ) : items.length === 0 ? (
            <div className="row" style={{ cursor: "default" }}>
              <span style={{ fontSize: 12, color: "var(--muted-fg)" }}>Thùng rác trống.</span>
            </div>
          ) : (
            items.map((entry) => (
              <div
                key={entry.id}
                className="row"
                style={{ cursor: "default", height: "auto", padding: "6px 8px", gap: 8 }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate" style={{ fontSize: 12.5 }}>
                    {entry.path}
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--muted-fg)" }}>
                    {formatTime(entry.deletedAt)}
                    {entry.children > 0 ? ` · ${entry.children} note con` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
                  onClick={() => void restore(entry)}
                  disabled={busy === entry.id}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span style={{ marginLeft: 5 }}>Khôi phục</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  data-variant="danger"
                  style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
                  onClick={() => void purge(entry)}
                  disabled={busy === entry.id}
                  title="Xoá vĩnh viễn"
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            ))
          )}
        </div>

        <p style={{ marginTop: 8, fontSize: 11, color: "var(--muted-fg)" }}>
          Note bị xoá nằm trong thư mục <code>.trash/</code> của vault, không hiện trong cây và
          không được index.
        </p>

        <div className="mt-2 flex justify-end">
          <button type="button" className="btn" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
