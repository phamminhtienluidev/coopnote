import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Download, FileText, Folder, FolderOpen, Plus, Search, Trash2, Upload } from "lucide-react";
import type { TagCount, TreeNode } from "@/lib/types";
import clsx from "clsx";

interface SidebarProps {
  vaultName: string;
  tree: TreeNode[];
  activePath: string | null;
  onOpenNote: (path: string) => void;
  onOpenPalette: () => void;
  onOpenVault: () => void;
  onCreateNote: () => void;
  /** Tạo note con của note này (Notion-style: thư mục cùng tên). */
  onCreateChild: (path: string) => void;
  /** Đổi tên (file + H1 + thư mục con). */
  onRename: (path: string, title: string) => void;
  /** Xoá note; `childCount` để cảnh báo số note con sẽ mất theo. */
  onDelete: (path: string, name: string, childCount: number) => void;
  /** Thẻ trong vault + số note. */
  tags: TagCount[];
  /** Bấm thẻ → xem các note có thẻ đó. */
  onOpenTag: (tag: string) => void;
  /** Nhập file ngoài vào vault. */
  onImportFiles: () => void;
  /** Xuất toàn bộ vault ra một file. */
  onExportVault: () => void;
  /** Nhân bản note. */
  onDuplicate: (path: string) => void;
  /** Mở thùng rác. */
  onOpenTrash: () => void;
  /** Mở hộp chọn để chèn [[liên kết]] vào note này. */
  onInsertLink: (path: string, name: string) => void;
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
  onCreateChild,
  onRename,
  onDelete,
  onInsertLink,
  onOpenTrash,
  onDuplicate,
  onImportFiles,
  onExportVault,
  tags,
  onOpenTag,
}: SidebarProps) {
  /** Id các nhánh đang MỞ. Mặc định rỗng = mọi note/folder đều thu gọn. */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  /** Chỉ tự mở nhánh khi người dùng điều hướng (không mở lúc khởi động). */
  const lastActive = useRef<string | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    path: string;
    name: string;
    childCount: number;
  } | null>(
    null,
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", close);
    };
  }, [menu]);
  const total = useMemo(() => countNotes(tree), [tree]);

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Mở mọi nhánh cha của note đang mở (khi mở từ palette/link, không phải lúc khởi động). */
  useEffect(() => {
    if (!activePath) return;
    const previous = lastActive.current;
    lastActive.current = activePath;
    if (previous === null || previous === activePath) return;

    const trail: string[] = [];
    const walk = (nodes: TreeNode[]): string[] | null => {
      for (const node of nodes) {
        if (node.path === activePath) return [...trail];
        trail.push(node.id);
        const found = walk(node.children ?? []);
        trail.pop();
        if (found) return found;
      }
      return null;
    };
    const ids = walk(tree);
    if (!ids || ids.length === 0) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activePath, tree]);

  const renderNodes = (nodes: TreeNode[], depth: number) => (
    <div className={depth === 0 ? "tree-level" : "tree-children"}>
      {nodes.map((node) => {
      if (node.kind === "folder") {
        const isCollapsed = !expanded.has(node.id);
        return (
          <div key={node.id}>
            <button
              type="button"
              className="row"
              aria-expanded={!isCollapsed}
              onClick={() => toggle(node.id)}
            >
              <span className="tree-chevron" aria-hidden="true">
                <ChevronRight
                  size={13}
                  className={clsx("transition-transform", !isCollapsed && "rotate-90")}
                  style={{ color: "var(--muted-fg)" }}
                />
              </span>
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
      const kids = node.children ?? [];
      const hasKids = kids.length > 0;
      const isOpen = expanded.has(node.id);
      return (
        <div key={node.id}>
          <div
            className={clsx("row", active && "active")}
            aria-current={active ? "true" : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({
                x: e.clientX,
                y: e.clientY,
                path: node.path,
                name: node.name,
                childCount: countNotes(kids),
              });
            }}
          >
            {hasKids ? (
              <button
                type="button"
                className="btn"
                data-size="icon"
                style={{ width: 16, height: 18, padding: 0 }}
                aria-label={isOpen ? "Thu gọn note con" : "Mở note con"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(node.id);
                }}
              >
                <ChevronRight
                  size={12}
                  aria-hidden="true"
                  className={clsx("transition-transform", isOpen && "rotate-90")}
                />
              </button>
            ) : (
              <span style={{ width: 16, flexShrink: 0 }} aria-hidden="true" />
            )}
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              onClick={() => onOpenNote(node.path)}
              onDoubleClick={() => onRename(node.path, node.name)}
            >
              <FileText size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{node.name}</span>
            </button>
          </div>
          {hasKids && isOpen ? renderNodes(kids, depth + 1) : null}
        </div>
      );
      })}
    </div>
  );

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
          className="btn desktop-only"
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

        {tags.length > 0 ? (
          <>
            <div className="section-label pt-3 pb-1">Thẻ</div>
            <div className="tag-list">
              {tags.map((item) => (
                <button
                  key={item.tag}
                  type="button"
                  className="tag-pill"
                  onClick={() => onOpenTag(item.tag)}
                  title={`${item.count} ghi chú có thẻ ${item.tag}`}
                >
                  {item.tag}
                  <span style={{ opacity: 0.6, marginLeft: 4 }}>{item.count}</span>
                </button>
              ))}
            </div>
          </>
        ) : null}
      </nav>

      <div
        className="shrink-0 border-t px-3 py-2 font-mono text-[10px] leading-relaxed"
        style={{ color: "var(--muted-fg)" }}
      >
        <button
          type="button"
          className="prop-add"
          style={{ marginBottom: 4, paddingLeft: 0 }}
          onClick={onOpenTrash}
          title="Các note đã xoá — khôi phục được"
        >
          <Trash2 size={11} aria-hidden="true" />
          <span>Thùng rác</span>
        </button>
        <button
          type="button"
          className="prop-add"
          style={{ marginBottom: 4, paddingLeft: 0 }}
          onClick={onImportFiles}
          title="Chọn file .md/.txt để thêm vào vault"
        >
          <Download size={11} aria-hidden="true" />
          <span>Nhập file…</span>
        </button>
        <button
          type="button"
          className="prop-add"
          style={{ marginBottom: 4, paddingLeft: 0 }}
          onClick={onExportVault}
          title="Xuất toàn bộ vault thành một file Markdown"
        >
          <Upload size={11} aria-hidden="true" />
          <span>Xuất vault…</span>
        </button>
        <div>Markdown là nguồn sự thật</div>
        <div>Index dựng lại được bất cứ lúc nào</div>
      </div>
      {menu ? (
        <div
          className="palette"
          style={{
            position: "fixed",
            left: menu.x,
            top: menu.y,
            zIndex: 60,
            padding: 4,
            minWidth: 190,
            fontSize: 12.5,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="row w-full"
            onClick={() => {
              onRename(menu.path, menu.name);
              setMenu(null);
            }}
          >
            Đổi tên
          </button>
          <button
            type="button"
            className="row w-full"
            onClick={() => {
              onCreateChild(menu.path);
              setMenu(null);
            }}
          >
            Tạo ghi chú con
          </button>
          <button
            type="button"
            className="row w-full"
            onClick={() => {
              onInsertLink(menu.path, menu.name);
              setMenu(null);
            }}
          >
            Chèn liên kết…
          </button>
          <button
            type="button"
            className="row w-full"
            onClick={() => {
              onDuplicate(menu.path);
              setMenu(null);
            }}
          >
            Nhân bản
          </button>
          <div
            style={{ height: 1, margin: "4px 6px", background: "var(--border)" }}
            aria-hidden="true"
          />
          <button
            type="button"
            className="row w-full menu-danger"
            onClick={() => {
              onDelete(menu.path, menu.name, menu.childCount);
              setMenu(null);
            }}
          >
            Xoá ghi chú
          </button>
        </div>
      ) : null}
    </aside>
  );
}
