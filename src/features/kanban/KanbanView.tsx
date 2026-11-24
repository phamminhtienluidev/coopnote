import { useCallback, useEffect, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { ChevronLeft, ChevronRight, GripVertical, Loader2 } from "lucide-react";
import { ipc } from "@/lib/ipc";
import type { TableRow } from "@/lib/types";

const COLUMNS = [
  { id: "todo", label: "Cần làm" },
  { id: "doing", label: "Đang làm" },
  { id: "done", label: "Xong" },
] as const;

const ORDER = COLUMNS.map((c) => c.id);

function Card({
  row,
  onOpen,
  onMove,
}: {
  row: TableRow;
  onOpen: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.path,
    data: { status: row.status },
  });

  const idx = ORDER.indexOf((row.status ?? "todo") as (typeof ORDER)[number]);

  return (
    <div
      ref={setNodeRef}
      className="kanban-card"
      data-dragging={isDragging}
      style={
        transform
          ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 20 }
          : undefined
      }
    >
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          className="kanban-grip"
          aria-label={`Kéo thẻ ${row.title}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical size={13} aria-hidden="true" />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
          <span className="block truncate text-[13px] leading-snug">{row.title}</span>
        </button>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5 pl-5">
        {row.props.assignee ? (
          <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
            {row.props.assignee}
          </span>
        ) : null}
        {row.props.due ? (
          <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
            · {row.props.due}
          </span>
        ) : null}

        <span className="ml-auto flex items-center">
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 24, height: 24 }}
            aria-label={`Chuyển ${row.title} sang cột trước`}
            disabled={idx <= 0}
            onClick={() => onMove(-1)}
          >
            <ChevronLeft size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 24, height: 24 }}
            aria-label={`Chuyển ${row.title} sang cột sau`}
            disabled={idx < 0 || idx >= ORDER.length - 1}
            onClick={() => onMove(1)}
          >
            <ChevronRight size={12} aria-hidden="true" />
          </button>
        </span>
      </div>
    </div>
  );
}

function Column({
  id,
  label,
  rows,
  total,
  onOpen,
  onMove,
}: {
  id: string;
  label: string;
  rows: TableRow[];
  total: number;
  onOpen: (path: string) => void;
  onMove: (row: TableRow, dir: -1 | 1) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${id}` });

  return (
    <section
      ref={setNodeRef}
      className="kanban-column"
      data-over={isOver}
      aria-label={`Cột ${label}`}
    >
      <header className="flex items-center gap-2 px-2 pb-2">
        <span className="chip-dot" data-status={id} aria-hidden="true" />
        <span className="text-[12.5px] font-medium">{label}</span>
        <span className="ml-auto font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
          {rows.length}
          {total > rows.length ? `/${total}` : ""}
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1 pb-2">
        {rows.map((row) => (
          <Card
            key={row.id}
            row={row}
            onOpen={() => onOpen(row.path)}
            onMove={(dir) => onMove(row, dir)}
          />
        ))}
      </div>
    </section>
  );
}

interface Props {
  onOpenNote: (path: string) => void;
  reloadKey: number;
  onChanged: () => void;
}

export function KanbanView({ onOpenNote, reloadKey, onChanged }: Props) {
  const [data, setData] = useState<Record<string, { rows: TableRow[]; total: number }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ path: string; from: string; to: string; title: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const pages = await Promise.all(
        COLUMNS.map(async (col) => {
          const page = await ipc.tablePage({ status: col.id, limit: 200, sort: "title" });
          return [col.id, { rows: page.rows, total: page.total }] as const;
        }),
      );
      setData(Object.fromEntries(pages));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const move = useCallback(
    async (row: TableRow, nextStatus: string, remember = true) => {
      if (!nextStatus || nextStatus === row.status) return;
      const previous = row.status ?? "todo";
      try {
        await ipc.noteSetProp(row.path, "status", nextStatus);
        if (remember) setUndo({ path: row.path, from: previous, to: nextStatus, title: row.title });
        else setUndo(null);
        onChanged();
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [load, onChanged],
  );

  const onDragEnd = (event: DragEndEvent) => {
    const target = event.over?.id;
    if (typeof target !== "string" || !target.startsWith("col:")) return;
    const nextStatus = target.slice(4);
    const row = Object.values(data)
      .flatMap((v) => v.rows)
      .find((r) => r.path === event.active.id);
    if (row) void move(row, nextStatus);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error ? (
        <div className="callout mx-4 mt-3" data-tone="danger" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="flex items-center gap-2 px-4 py-2">
        <span className="font-mono text-[11px]" style={{ color: "var(--muted-fg)" }}>
          {loading ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : "kéo thẻ hoặc dùng mũi tên để đổi trạng thái"}
        </span>

        {undo ? (
          <span className="ml-auto flex items-center gap-2 text-[11.5px]" role="status" aria-live="polite">
            <span style={{ color: "var(--muted-fg)" }}>Đã chuyển “{undo.title}”</span>
            <button
              type="button"
              className="btn"
              style={{ height: 24, padding: "0 8px", fontSize: 11.5 }}
              onClick={() => {
                const target = undo;
                void move({ path: target.path, status: target.to } as TableRow, target.from, false);
              }}
            >
              Hoàn tác
            </button>
          </span>
        ) : null}
      </div>

      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="grid min-h-0 flex-1 gap-3 overflow-x-auto px-4 pb-4" style={{ gridTemplateColumns: "repeat(3, minmax(240px, 1fr))" }}>
          {COLUMNS.map((col) => (
            <Column
              key={col.id}
              id={col.id}
              label={col.label}
              rows={data[col.id]?.rows ?? []}
              total={data[col.id]?.total ?? 0}
              onOpen={onOpenNote}
              onMove={(row, dir) => {
                const idx = ORDER.indexOf(col.id);
                const next = ORDER[idx + dir];
                if (next) void move(row, next);
              }}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
