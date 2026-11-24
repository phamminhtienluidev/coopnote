import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDownWideNarrow, Loader2 } from "lucide-react";
import { ipc } from "@/lib/ipc";
import type { TableRow } from "@/lib/types";

const STATUSES = ["todo", "doing", "done"] as const;
const GRID = "grid-template-columns: minmax(220px, 2.2fr) 110px 130px 120px minmax(140px, 1fr)";

interface Props {
  onOpenNote: (path: string) => void;
  /** Tăng sau mỗi lần lưu → buộc nạp lại. */
  reloadKey: number;
}

export function TableView({ onOpenNote, reloadKey }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const [sort, setSort] = useState<"title" | "updated">("title");
  const [rows, setRows] = useState<TableRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const page = await ipc.tablePage({ status, limit: 500, sort });
        if (!cancelled) {
          setRows(page.rows);
          setTotal(page.total);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, sort, reloadKey]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 38,
    overscan: 12,
  });

  // Không memo: virtualizer tự trigger re-render khi scroll/layout đổi.
  const items = virtualizer.getVirtualItems();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <div className="flex items-center gap-1" role="group" aria-label="Lọc theo trạng thái">
          <button
            type="button"
            className="btn"
            style={{ height: 26, padding: "0 8px", fontSize: 12 }}
            aria-pressed={status === null}
            onClick={() => setStatus(null)}
          >
            Tất cả
          </button>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              className="btn"
              style={{ height: 26, padding: "0 8px", fontSize: 12 }}
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
            >
              {s}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn ml-auto"
          style={{ height: 26, padding: "0 8px", fontSize: 12 }}
          onClick={() => setSort((v) => (v === "title" ? "updated" : "title"))}
          title="Đổi cách sắp xếp"
        >
          <ArrowDownWideNarrow size={12} aria-hidden="true" />
          {sort === "title" ? "Theo tên" : "Mới sửa"}
        </button>

        <span className="font-mono text-[11px]" style={{ color: "var(--muted-fg)" }}>
          {loading ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : `${total} dòng`}
        </span>
      </div>

      <div
        className="grid items-center gap-3 border-b px-4 py-1.5 font-mono text-[10px] uppercase tracking-wide"
        style={{ gridTemplateColumns: GRID.replace("grid-template-columns: ", ""), color: "var(--muted-fg)" }}
        role="row"
      >
        <span>Tiêu đề</span>
        <span>Trạng thái</span>
        <span>Người</span>
        <span>Hạn</span>
        <span>Tags</span>
      </div>

      <div ref={parentRef} className="min-h-0 flex-1 overflow-auto" role="rowgroup" aria-label="Bảng ghi chú">
        <div style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative" }}>
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            return (
              <button
                key={row.id}
                type="button"
                className="table-row"
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${item.size}px`,
                  transform: `translateY(${item.start}px)`,
                  gridTemplateColumns: GRID.replace("grid-template-columns: ", ""),
                }}
                onClick={() => onOpenNote(row.path)}
              >
                <span className="truncate text-left">{row.title}</span>
                <span className="flex items-center gap-1.5 justify-self-start">
                  <span className="chip-dot" data-status={row.status ?? ""} aria-hidden="true" />
                  <span className="font-mono text-[11px]">{row.status ?? "—"}</span>
                </span>
                <span className="truncate text-left font-mono text-[11px]">{row.props.assignee ?? "—"}</span>
                <span className="font-mono text-[11px]">{row.props.due ?? "—"}</span>
                <span className="truncate text-left font-mono text-[11px]">{row.props.tags ?? "—"}</span>
              </button>
            );
          })}
        </div>

        {rows.length === 0 && !loading ? (
          <div className="px-4 py-10 text-center text-[13px]" style={{ color: "var(--muted-fg)" }}>
            Không có ghi chú nào khớp bộ lọc.
          </div>
        ) : null}
      </div>
    </div>
  );
}
