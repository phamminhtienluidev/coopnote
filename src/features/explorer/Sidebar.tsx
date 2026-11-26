import { useMemo, useState } from "react";
import { ChevronRight, FileText, Folder, FolderOpen, Plus, Search } from "lucide-react";
import type { TreeNode } from "@/lib/types";
import clsx from "clsx";

interface SidebarProps {
  vaultName: string;
  tree: TreeNode[];
  activePath: string | null;
  onOpenNote: (path: string) => void;
  onOpenPalette: () => void;
  onOpenVault: () => void;
  onCreateNote: () => void;
}

function countNotes(nodes: TreeNode[]): number {
  return nodes.reduce(
    (sum, n) => sum + (n.kind === "note" ? 1 : countNotes(n.children ?? [])),
    0,
  );
}

export function Sidebar({
  vaultName,
  tree,
  activePath,
  onOpenNote,
  onOpenPalette,
  onOpenVault,
  onCreateNote,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const total = useMemo(() => countNotes(tree), [tree]);

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNodes = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === "folder") {
        const isCollapsed = collapsed.has(node.id);
        return (
          <div key={node.id}>
            <button
              type="button"
              className="row"
              style={{ paddingLeft: 8 + depth * 12 }}
              aria-expanded={!isCollapsed}
              onClick={() => toggle(node.id)}
            >
              <ChevronRight
                size={13}
                aria-hidden="true"
                className={clsx("shrink-0 transition-transform", !isCollapsed && "rotate-90")}
                style={{ color: "var(--muted-fg)" }}
              />
              {isCollapsed ? (
                <Folder size={14} aria-hidden="true" className="shrink-0" />
              ) : (
                <FolderOpen size={14} aria-hidden="true" className="shrink-0" />
              )}
              <span className="truncate font-mono text-[12px]">{node.name}</span>
            </button>
            {!isCollapsed ? renderNodes(node.children ?? [], depth + 1) : null}
          </div>
        );
      }

      const active = node.path === activePath;
      return (
        <button
          key={node.id}
          type="button"
          className="row"
          style={{ paddingLeft: 8 + depth * 12 }}
          aria-current={active ? "true" : undefined}
          onClick={() => onOpenNote(node.path)}
        >
          <span className="row-mark" aria-hidden="true" />
          <FileText size={14} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{node.name}</span>
        </button>
      );
    });

  return (
    <aside className="sidebar" aria-label="Danh sách ghi chú">
      <div className="flex items-center gap-2 px-3 h-12 border-b shrink-0">
        <div
          aria-hidden="true"
          className="grid size-6 place-items-center rounded-[5px] font-mono text-[11px] font-medium"
          style={{ background: "var(--accent)", color: "var(--on-accent)" }}
        >
          c
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium leading-tight">{vaultName}</div>
          <div className="truncate font-mono text-[10px] leading-tight" style={{ color: "var(--muted-fg)" }}>
            {total} note · local
          </div>
        </div>
        <button
          type="button"
          className="btn"
          data-size="icon"
          onClick={onCreateNote}
          aria-label="Tạo ghi chú mới"
          title="Tạo ghi chú mới (Ctrl N)"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn"
          data-size="icon"
          onClick={onOpenVault}
          aria-label="Mở thư mục khác"
          title="Mở thư mục khác"
        >
          <FolderOpen size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="p-2 shrink-0">
        <button
          type="button"
          onClick={onOpenPalette}
          className="flex h-8 w-full items-center gap-2 rounded-[6px] border px-2 text-[12.5px] transition-colors"
          style={{
            borderColor: "var(--border)",
            background: "var(--card)",
            color: "var(--muted-fg)",
          }}
        >
          <Search size={13} aria-hidden="true" />
          <span>Tìm ghi chú…</span>
          <kbd
            className="ml-auto rounded-[4px] border px-1.5 py-px font-mono text-[10px]"
            style={{ borderColor: "var(--border)" }}
          >
            Ctrl K
          </kbd>
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" aria-label="Cây ghi chú">
        <div className="section-label pt-2 pb-1">Vault</div>
        {renderNodes(tree, 0)}
      </nav>

      <div
        className="shrink-0 border-t px-3 py-2 font-mono text-[10px] leading-relaxed"
        style={{ color: "var(--muted-fg)" }}
      >
        <div>Markdown là nguồn sự thật</div>
        <div>Index dựng lại được bất cứ lúc nào</div>
      </div>
    </aside>
  );
}
