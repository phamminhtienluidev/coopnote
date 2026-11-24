import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft } from "lucide-react";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon?: ReactNode;
  run: () => void;
}

interface Props {
  open: boolean;
  commands: Command[];
  /** Kết quả tìm kiếm toàn văn từ index (Rust). */
  remoteResults?: Command[];
  onQueryChange?: (query: string) => void;
  onClose: () => void;
}

export function CommandPalette({
  open,
  commands,
  remoteResults = [],
  onQueryChange,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q),
    );
  }, [commands, query]);

  // Khi đang gõ: kết quả toàn văn lên trước, lệnh cục bộ sau (bỏ trùng id).
  const list = useMemo(() => {
    if (!query.trim()) return commands;
    const seen = new Set<string>();
    const merged: Command[] = [];
    for (const cmd of [...remoteResults, ...filtered]) {
      if (seen.has(cmd.id)) continue;
      seen.add(cmd.id);
      merged.push(cmd);
    }
    return merged;
  }, [commands, filtered, query, remoteResults]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (active > list.length - 1) setActive(Math.max(0, list.length - 1));
  }, [list, active]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!open) return null;

  const run = (cmd: Command | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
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
        aria-label="Mở nhanh"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => (list.length ? (a + 1) % list.length : 0));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => (list.length ? (a - 1 + list.length) % list.length : 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(list[active]);
          }
        }}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onQueryChange?.(e.target.value);
          }}
          placeholder="Tìm trong nội dung hoặc lệnh…"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={list[active] ? `cmd-${list[active].id}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />

        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {list.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12.5px]" style={{ color: "var(--muted-fg)" }}>
              Không có kết quả cho “{query}”
            </div>
          ) : (
            list.map((cmd, i) => (
              <div key={cmd.id}>
                {i === 0 || list[i - 1]?.group !== cmd.group ? (
                  <div className="section-label px-2 pb-1 pt-3">{cmd.group}</div>
                ) : null}
                <div
                  id={`cmd-${cmd.id}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  className="palette-item"
                  onMouseMove={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    run(cmd);
                  }}
                >
                  <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
                    {cmd.icon}
                  </span>
                  <span className="truncate">{cmd.label}</span>
                  {cmd.hint ? <kbd>{cmd.hint}</kbd> : null}
                </div>
              </div>
            ))
          )}
        </div>

        <div
          className="flex items-center gap-3 border-t px-3 py-2 font-mono text-[10px]"
          style={{ borderColor: "var(--border)", color: "var(--muted-fg)" }}
        >
          <span className="flex items-center gap-1">
            <CornerDownLeft size={10} aria-hidden="true" /> chọn
          </span>
          <span>↑ ↓ di chuyển</span>
          <span>esc đóng</span>
        </div>
      </div>
    </div>
  );
}
