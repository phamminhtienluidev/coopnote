import { useCallback, useEffect, useState } from "react";
import {
  ChevronRight,
  FileText,
  Link2Off,
  Loader2,
  Network,
  ArrowDownLeft,
  ArrowUpRight,
} from "lucide-react";
import clsx from "clsx";
import { ipc } from "@/lib/ipc";

/** Sâu tối đa của cây để tránh nổ số request khi vault có vòng link. */
const MAX_DEPTH = 6;

interface LinkTreeProps {
  /** Note đang mở — gốc của cây. */
  rootPath: string | null;
  rootTitle: string;
  onOpen: (path: string) => void;
}

type Direction = "out" | "in";

interface ChildLink {
  /** Nhãn hiển thị: `[[raw]]` hoặc tiêu đề note trỏ tới. */
  label: string;
  /** `null` → link gãy (chưa có note nào khớp). */
  path: string | null;
}

interface TreeNodeProps {
  path: string;
  label: string;
  depth: number;
  direction: Direction;
  /** Các path nằm trên đường đi từ gốc → phát hiện vòng lặp. */
  ancestors: string[];
  onOpen: (path: string) => void;
}

function TreeNode({ path, label, depth, direction, ancestors, onOpen }: TreeNodeProps) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [children, setChildren] = useState<ChildLink[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (direction === "out") {
        const links = await ipc.noteLinks(path);
        setChildren(
          links.map((l) => ({
            label: l.title ?? l.raw,
            path: l.path,
          })),
        );
      } else {
        const links = await ipc.backlinks(path);
        setChildren(links.map((l) => ({ label: l.title, path: l.path })));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setChildren([]);
    } finally {
      setLoading(false);
    }
  }, [path, direction]);

  useEffect(() => {
    if (expanded && children === null && !loading) void load();
  }, [expanded, children, loading, load]);

  const nextAncestors = [...ancestors, path];
  const atLimit = depth >= MAX_DEPTH;

  return (
    <div className="link-node">
      <div className="link-node-row">
        {atLimit ? (
          <span style={{ width: 16, flexShrink: 0 }} aria-hidden="true" />
        ) : (
          <button
            type="button"
            className="btn"
            data-size="icon"
            style={{ width: 16, height: 18, padding: 0 }}
            aria-label={expanded ? "Thu gọn nhánh" : "Mở nhánh"}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <ChevronRight
              size={12}
              aria-hidden="true"
              className={clsx("transition-transform", expanded && "rotate-90")}
            />
          </button>
        )}
        <button
          type="button"
          className="link-node-btn"
          onClick={() => onOpen(path)}
          title={path}
        >
          <FileText size={13} aria-hidden="true" className="shrink-0" />
          <span className="link-node-label">{label}</span>
        </button>
        {depth === 0 ? <span className="link-badge">đang mở</span> : null}
      </div>

      {expanded && !atLimit ? (
        <div className="link-children">
          {loading ? (
            <div className="link-node-row" style={{ color: "var(--muted-fg)" }}>
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>Đang tải…</span>
            </div>
          ) : error ? (
            <div className="link-node-row" style={{ color: "var(--destructive)" }}>
              <span>{error}</span>
            </div>
          ) : children && children.length > 0 ? (
            children.map((child, i) => {
              const key = `${child.path ?? "broken"}:${child.label}:${i}`;

              // Link gãy: không có note để mở.
              if (!child.path) {
                return (
                  <div key={key} className="link-node-row" title="Chưa có note nào khớp link này">
                    <span style={{ width: 16, flexShrink: 0 }} aria-hidden="true" />
                    <Link2Off size={13} aria-hidden="true" className="shrink-0" />
                    <span className="link-node-label" data-broken="true">
                      {child.label}
                    </span>
                    <span className="link-badge">chưa có</span>
                  </div>
                );
              }

              // Vòng lặp: đã xuất hiện phía trên → không đệ quy tiếp.
              if (nextAncestors.includes(child.path)) {
                return (
                  <div key={key} className="link-node-row" title={child.path}>
                    <span style={{ width: 16, flexShrink: 0 }} aria-hidden="true" />
                    <button
                      type="button"
                      className="link-node-btn"
                      onClick={() => onOpen(child.path as string)}
                    >
                      <FileText size={13} aria-hidden="true" className="shrink-0" />
                      <span className="link-node-label">{child.label}</span>
                    </button>
                    <span className="link-badge">đã hiện ở trên</span>
                  </div>
                );
              }

              return (
                <TreeNode
                  key={key}
                  path={child.path}
                  label={child.label}
                  depth={depth + 1}
                  direction={direction}
                  ancestors={nextAncestors}
                  onOpen={onOpen}
                />
              );
            })
          ) : (
            <div className="link-node-row" style={{ color: "var(--muted-fg)" }}>
              <span style={{ fontSize: 11.5 }}>
                {direction === "out" ? "Không có link đi ra" : "Không có note nào trỏ tới"}
              </span>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function LinkTree({ rootPath, rootTitle, onOpen }: LinkTreeProps) {
  const [direction, setDirection] = useState<Direction>("out");

  if (!rootPath) {
    return (
      <div className="doc">
        <h1 style={{ fontSize: 20 }}>Liên kết</h1>
        <p style={{ color: "var(--muted-fg)" }}>
          Mở một ghi chú rồi quay lại đây để xem sơ đồ liên kết của nó.
        </p>
      </div>
    );
  }

  return (
    <div className="doc" style={{ maxWidth: 780 }}>
      <div className="flex items-center gap-2" style={{ marginBottom: 4 }}>
        <Network size={15} aria-hidden="true" />
        <h1 style={{ fontSize: 17, fontWeight: 600 }}>Sơ đồ liên kết</h1>
      </div>
      <p style={{ color: "var(--muted-fg)", fontSize: 12, marginBottom: 12 }}>
        Dựng từ cú pháp <code>[[Tên note]]</code>. Bấm vào một nhánh để mở note đó.
      </p>

      <div
        className="flex flex-wrap items-center gap-2"
        style={{ marginBottom: 14 }}
        role="group"
        aria-label="Hướng liên kết"
      >
        <button
          type="button"
          className="btn"
          data-variant={direction === "out" ? "primary" : "outline"}
          aria-pressed={direction === "out"}
          onClick={() => setDirection("out")}
        >
          <ArrowUpRight size={13} aria-hidden="true" style={{ marginRight: 5 }} />
          Note này trỏ tới
        </button>
        <button
          type="button"
          className="btn"
          data-variant={direction === "in" ? "primary" : "outline"}
          aria-pressed={direction === "in"}
          onClick={() => setDirection("in")}
        >
          <ArrowDownLeft size={13} aria-hidden="true" style={{ marginRight: 5 }} />
          Được trỏ tới bởi
        </button>
      </div>

      <div className="link-tree" key={direction}>
        <TreeNode
          path={rootPath}
          label={rootTitle}
          depth={0}
          direction={direction}
          ancestors={[]}
          onOpen={onOpen}
        />
      </div>

      <p style={{ color: "var(--muted-fg)", fontSize: 11, marginTop: 14 }}>
        Cây dừng ở {MAX_DEPTH} tầng; nhánh quay lại note phía trên được đánh dấu thay vì lặp vô hạn.
      </p>
    </div>
  );
}
