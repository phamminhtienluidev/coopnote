import { useEffect, useState } from "react";
import { History, RotateCcw, X } from "lucide-react";
import { ipc } from "@/lib/ipc";
import type { CommitInfo } from "@/lib/types";

interface Props {
  open: boolean;
  path: string | null;
  onClose: () => void;
  onRestored: () => void;
}

function formatTime(seconds: number): string {
  const d = new Date(seconds * 1000);
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HistoryPanel({ open, path, onClose, onRestored }: Props) {
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [selected, setSelected] = useState<CommitInfo | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !path) return;
    let cancelled = false;
    setLoading(true);
    setSelected(null);
    setPreview(null);
    setConfirming(false);
    setError(null);
    void (async () => {
      try {
        const list = await ipc.gitFileHistory(path, 30);
        if (!cancelled) setCommits(list);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, path]);

  if (!open) return null;

  const select = async (commit: CommitInfo) => {
    if (!path) return;
    setSelected(commit);
    setConfirming(false);
    setPreview(null);
    try {
      const content = await ipc.gitFileAt(path, commit.id);
      setPreview(content);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const restore = async () => {
    if (!path || !selected) return;
    try {
      await ipc.gitRestore(path, selected.id);
      onRestored();
      onClose();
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
        className="palette history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Lịch sử phiên bản"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <History size={14} aria-hidden="true" />
          <span className="text-[13px] font-medium">Lịch sử phiên bản</span>
          <span className="truncate font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
            {path}
          </span>
          <button
            type="button"
            className="btn ml-auto"
            data-size="icon"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="history-body">
          <div className="history-list" role="list">
            {loading ? (
              <div className="p-3 text-[12px]" style={{ color: "var(--muted-fg)" }}>
                Đang tải…
              </div>
            ) : commits.length === 0 ? (
              <div className="p-3 text-[12px]" style={{ color: "var(--muted-fg)" }}>
                Chưa có bản lưu nào cho file này.
              </div>
            ) : (
              commits.map((commit) => (
                <button
                  key={commit.id}
                  type="button"
                  className="history-item"
                  aria-current={selected?.id === commit.id ? "true" : undefined}
                  onClick={() => void select(commit)}
                >
                  <span className="truncate">{commit.summary}</span>
                  <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                    {formatTime(commit.time)} · {commit.id.slice(0, 7)}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="history-preview">
            {error ? (
              <div className="callout m-3" data-tone="danger" role="alert">
                <span>{error}</span>
              </div>
            ) : selected ? (
              <>
                <div className="flex items-center gap-2 border-b px-3 py-2">
                  <span className="truncate font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
                    {selected.id.slice(0, 7)} · {formatTime(selected.time)}
                  </span>
                  <button
                    type="button"
                    className="btn ml-auto"
                    data-variant={confirming ? "primary" : "outline"}
                    style={{ height: 26, padding: "0 8px", fontSize: 11.5 }}
                    onClick={() => {
                      if (!confirming) {
                        setConfirming(true);
                        return;
                      }
                      void restore();
                    }}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    {confirming ? "Xác nhận khôi phục?" : "Khôi phục bản này"}
                  </button>
                </div>
                <pre className="history-content">{preview ?? "Đang tải…"}</pre>
              </>
            ) : (
              <div className="p-3 text-[12px]" style={{ color: "var(--muted-fg)" }}>
                Chọn một bản ở bên trái để xem nội dung trước khi khôi phục.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
