import { CircleAlert, CloudOff, GitBranch, Loader2, ShieldCheck } from "lucide-react";
import type { SyncStatus } from "@/lib/types";

const LABELS: Record<SyncStatus["state"], string> = {
  local: "Chỉ trên máy này",
  syncing: "Đang đồng bộ",
  synced: "Đã đồng bộ",
  incoming: "Có thay đổi từ xa",
  error: "Lỗi đồng bộ",
  conflict: "Cần xử lý xung đột",
};

function StateIcon({ state }: { state: SyncStatus["state"] }) {
  const size = 11;
  switch (state) {
    case "syncing":
      return <Loader2 size={size} className="animate-spin" aria-hidden="true" />;
    case "synced":
      return <ShieldCheck size={size} aria-hidden="true" />;
    case "incoming":
      return <GitBranch size={size} aria-hidden="true" />;
    case "error":
    case "conflict":
      return <CircleAlert size={size} aria-hidden="true" />;
    default:
      return <CloudOff size={size} aria-hidden="true" />;
  }
}

const TONE: Record<SyncStatus["state"], string> = {
  local: "var(--muted-fg)",
  syncing: "var(--accent)",
  synced: "#16a34a",
  incoming: "#d97706",
  error: "var(--destructive)",
  conflict: "var(--destructive)",
};

export function StatusBar({
  status,
  noteCount,
  indexNotes,
}: {
  status: SyncStatus | null;
  noteCount: number;
  indexNotes: number | null;
}) {
  const state = status?.state ?? "local";
  return (
    <footer className="statusbar" role="contentinfo">
      <span className="flex items-center gap-1.5" style={{ color: TONE[state] }} role="status" aria-live="polite">
        <StateIcon state={state} />
        <span>{LABELS[state]}</span>
      </span>

      {status?.message ? <span className="truncate opacity-80">{status.message}</span> : null}

      <span className="ml-auto flex items-center gap-3">
        <span>{noteCount} note</span>
        <span>index: {indexNotes ?? "…"}</span>
        <span className="hidden sm:inline">Ctrl K</span>
      </span>
    </footer>
  );
}
