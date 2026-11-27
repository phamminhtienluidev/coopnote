import { Cloud, Network, Plus, X } from "lucide-react";
import clsx from "clsx";
import type { ViewKind } from "./TopBar";

export interface Tab {
  id: string;
  /** `null` → tab trống (chưa chọn ghi chú). */
  path: string | null;
}

interface Props {
  tabs: Tab[];
  activeTabId: string | null;
  activePath: string | null;
  view: ViewKind;
  /** Mọi path note hiện có — để biết đoạn breadcrumb nào bấm được. */
  notePaths: Set<string>;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onShowLinks: () => void;
  /** Mobile: mở panel đồng bộ (desktop đã có ở status bar). */
  onOpenSync: () => void;
  onOpenNote: (path: string) => void;
}

function tabTitle(path: string | null): string {
  if (!path) return "Tab mới";
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

/** `A/B/c.md` → các đoạn bấm được (nếu tồn tại note tương ứng). */
function crumbs(path: string | null, notePaths: Set<string>) {
  if (!path) return [];
  const segments = path.split("/");
  return segments.map((segment, i) => {
    const isLast = i === segments.length - 1;
    const prefix = segments.slice(0, i + 1).join("/");
    const target = isLast ? path : `${prefix}.md`;
    const exists = isLast ? true : notePaths.has(target);
    return {
      key: target,
      label: isLast ? segment.replace(/\.md$/i, "") : segment,
      target,
      exists,
      isLast,
    };
  });
}

export function TabBar({
  tabs,
  activeTabId,
  activePath,
  view,
  notePaths,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onShowLinks,
  onOpenSync,
  onOpenNote,
}: Props) {
  const items = crumbs(activePath, notePaths);

  return (
    <div className="tabbar-wrap">
      <div className="tabbar" role="tablist" aria-label="Ghi chú đang mở">
        <div className="tablist">
          {tabs.map((tab) => {
            const selected = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                className="tab"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onMouseDown={(e) => {
                  // Chặn mất focus của editor khi bấm tab.
                  if (e.button === 0) e.preventDefault();
                }}
                onClick={() => onSelectTab(tab.id)}
                onAuxClick={(e) => {
                  if (e.button === 1) onCloseTab(tab.id);
                }}
                title={tab.path ?? "Tab mới"}
              >
                <span className="tab-title">{tabTitle(tab.path)}</span>
                <button
                  type="button"
                  className="tab-close"
                  aria-label={`Đóng ${tabTitle(tab.path)}`}
                  title="Đóng tab"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className="btn"
          data-size="icon"
          style={{ width: 26, height: 26 }}
          onClick={onNewTab}
          aria-label="Mở tab mới"
          title="Tab mới (Ctrl T)"
        >
          <Plus size={14} aria-hidden="true" />
        </button>

        <button
          type="button"
          className="btn tabbar-links mobile-only"
          onClick={onOpenSync}
          title="Đồng bộ (Git)"
        >
          <Cloud size={13} aria-hidden="true" />
          <span>Đồng bộ</span>
        </button>

        <span className="tabbar-sep" aria-hidden="true" />

        <button
          type="button"
          className={clsx("btn", "tabbar-links")}
          data-variant={view === "links" ? "primary" : undefined}
          aria-pressed={view === "links"}
          onClick={onShowLinks}
          title="Sơ đồ liên kết của ghi chú đang mở"
        >
          <Network size={13} aria-hidden="true" />
          <span>Liên kết</span>
        </button>
      </div>

      <nav className="breadcrumb" aria-label="Đường dẫn ghi chú">
        {items.length === 0 ? (
          <span style={{ opacity: 0.7 }}>chưa mở ghi chú</span>
        ) : (
          items.map((item) => (
            <span key={item.key} className="breadcrumb-part">
              {item.exists ? (
                <button
                  type="button"
                  onClick={() => onOpenNote(item.target)}
                  className={item.isLast ? "breadcrumb-last" : undefined}
                >
                  {item.label}
                </button>
              ) : (
                <span className={item.isLast ? "breadcrumb-last" : undefined}>{item.label}</span>
              )}
              {item.isLast ? null : (
                <span className="breadcrumb-sep" aria-hidden="true">
                  /
                </span>
              )}
            </span>
          ))
        )}
      </nav>
    </div>
  );
}
