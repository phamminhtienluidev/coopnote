import { Columns3, FileText, Moon, PanelLeft, Sun, Table2 } from "lucide-react";

interface Props {
  path: string | null;
  theme: "light" | "dark";
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
}

export function TopBar({ path, theme, onToggleSidebar, onToggleTheme }: Props) {
  const parts = path ? path.split("/") : [];

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
      <button
        type="button"
        className="btn"
        data-size="icon"
        onClick={onToggleSidebar}
        aria-label="Ẩn/hiện thanh bên"
        title="Ẩn/hiện thanh bên (Ctrl B)"
      >
        <PanelLeft size={15} aria-hidden="true" />
      </button>

      <nav aria-label="Đường dẫn" className="min-w-0 flex-1">
        <ol className="flex items-center gap-1.5 truncate font-mono text-[11.5px]" style={{ color: "var(--muted-fg)" }}>
          {parts.length === 0 ? (
            <li>chưa mở ghi chú</li>
          ) : (
            parts.map((part, i) => (
              <li key={`${part}-${i}`} className="flex items-center gap-1.5">
                {i > 0 ? (
                  <span aria-hidden="true" style={{ opacity: 0.5 }}>
                    /
                  </span>
                ) : null}
                <span className={i === parts.length - 1 ? "text-foreground" : undefined}>{part}</span>
              </li>
            ))
          )}
        </ol>
      </nav>

      <div
        className="flex items-center gap-0.5 rounded-[6px] border p-0.5"
        style={{ borderColor: "var(--border)", background: "var(--card)" }}
        role="group"
        aria-label="Chế độ xem"
      >
        <button type="button" className="btn" style={{ height: 26, padding: "0 8px" }} aria-pressed="true">
          <FileText size={13} aria-hidden="true" />
          <span className="text-[12px]">Tài liệu</span>
        </button>
        <button
          type="button"
          className="btn"
          style={{ height: 26, padding: "0 8px", opacity: 0.45 }}
          disabled
          title="Table view — mốc M3"
        >
          <Table2 size={13} aria-hidden="true" />
          <span className="text-[12px]">Bảng</span>
        </button>
        <button
          type="button"
          className="btn"
          style={{ height: 26, padding: "0 8px", opacity: 0.45 }}
          disabled
          title="Kanban — mốc M3"
        >
          <Columns3 size={13} aria-hidden="true" />
          <span className="text-[12px]">Kanban</span>
        </button>
      </div>

      <button
        type="button"
        className="btn"
        data-size="icon"
        onClick={onToggleTheme}
        aria-label={theme === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
        title="Đổi giao diện"
      >
        {theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
      </button>
    </header>
  );
}
