import {
  CircleAlert,
  CloudOff,
  GitBranch,
  History,
  Loader2,
  Save,
  ShieldCheck,
} from "lucide-react";
import type { AuthState, GitStatus, SyncStatus } from "@/lib/types";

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

interface Props {
  status: SyncStatus | null;
  noteCount: number;
  indexNotes: number | null;
  git: GitStatus | null;
  committing: boolean;
  canShowHistory: boolean;
  auth: AuthState | null;
  onOpenTeams: () => void;
  onOpenSync: () => void;
  onLogout: () => void;
  onEnableHistory: () => void;
  onCommit: () => void;
  onOpenHistory: () => void;
}

export function StatusBar({
  status,
  noteCount,
  indexNotes,
  git,
  committing,
  canShowHistory,
  auth,
  onOpenTeams,
  onOpenSync,
  onLogout,
  onEnableHistory,
  onCommit,
  onOpenHistory,
}: Props) {
  const state = status?.state ?? "local";
  const dirty = (git?.changed ?? 0) > 0;

  return (
    <footer className="statusbar" role="contentinfo">
      <span
        className="flex items-center gap-1.5"
        style={{ color: TONE[state] }}
        role="status"
        aria-live="polite"
      >
        <StateIcon state={state} />
        <span>{LABELS[state]}</span>
      </span>

      {status?.message ? <span className="truncate opacity-80">{status.message}</span> : null}

      {git ? (
        <span className="ml-3 flex items-center gap-2">
          {git.isRepo ? (
            <>
              <span className="flex items-center gap-1" style={{ color: dirty ? "#d97706" : "var(--muted-fg)" }}>
                <GitBranch size={11} aria-hidden="true" />
                {dirty ? `${git.changed} thay đổi` : "sạch"}
              </span>
              <button
                type="button"
                className="statusbar-btn"
                onClick={onCommit}
                disabled={!dirty || committing}
                title="Lưu phiên bản (commit)"
              >
                {committing ? (
                  <Loader2 size={10} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={10} aria-hidden="true" />
                )}
                Lưu phiên bản
              </button>
              <button
                type="button"
                className="statusbar-btn"
                onClick={onOpenHistory}
                disabled={!canShowHistory}
                title="Xem lịch sử của ghi chú đang mở"
              >
                <History size={10} aria-hidden="true" />
                Lịch sử
              </button>
            </>
          ) : (
            <button type="button" className="statusbar-btn" onClick={onEnableHistory}>
              <GitBranch size={10} aria-hidden="true" />
              Bật lịch sử phiên bản
            </button>
          )}
        </span>
      ) : null}

      {auth?.signedIn && auth.user ? (
        <span className="ml-3 flex items-center gap-1.5">
          <span className="truncate" style={{ maxWidth: 160 }} title={auth.user.email}>
            {auth.user.email}
          </span>
          {auth.needsVerification ? (
            <span style={{ color: "#d97706" }} title="Chưa xác nhận email">
              chưa xác nhận
            </span>
          ) : null}
          <button
            type="button"
            className="statusbar-btn"
            onClick={onOpenTeams}
            title="Team và lời mời"
          >
            Team
          </button>
          <button type="button" className="statusbar-btn" onClick={onOpenSync} title="Đồng bộ với GitHub">
            Đồng bộ
          </button>
          <button
            type="button"
            className="statusbar-btn"
            onClick={onLogout}
            disabled={status?.mergeInProgress ?? false}
            title={
              status?.mergeInProgress
                ? "Đang giải quyết xung đột — xử lý xong rồi mới đăng xuất"
                : "Đăng xuất"
            }
          >
            Đăng xuất
          </button>
        </span>
      ) : null}

      <span className="ml-auto flex items-center gap-3">
        <span>{noteCount} note</span>
        <span>index: {indexNotes ?? "…"}</span>
        <span className="hidden sm:inline">Ctrl K</span>
      </span>
    </footer>
  );
}
