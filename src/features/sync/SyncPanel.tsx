import { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, GitMerge, Loader2, RefreshCw, X } from "lucide-react";
import { ipc } from "@/lib/ipc";
import { errInfo } from "@/lib/errors";
import type { PersonalRepoSetup, SyncConflict, SyncStatus } from "@/lib/types";

interface Props {
  open: boolean;
  status: SyncStatus | null;
  onClose: () => void;
  onChanged: (status: SyncStatus) => void;
}

export function SyncPanel({ open, status, onClose, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [personal, setPersonal] = useState<PersonalRepoSetup | null>(null);
  const [personalInput, setPersonalInput] = useState("");

  const refreshConflicts = useCallback(async () => {
    try {
      setConflicts(await ipc.syncConflicts());
    } catch {
      setConflicts([]);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    if (status?.mergeInProgress) void refreshConflicts();
    if (!status?.configured) {
      void (async () => {
        try {
          setPersonal(await ipc.syncPersonalSetup());
        } catch {
          setPersonal(null);
        }
      })();
    }
  }, [open, status?.mergeInProgress, status?.configured, refreshConflicts]);

  if (!open) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errInfo(err).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = (next: SyncStatus, message?: string) => {
    onChanged(next);
    if (message) setNotice(message);
    if (next.mergeInProgress) void refreshConflicts();
    else setConflicts([]);
  };

  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Đã sao chép ${what}.`);
    } catch {
      setNotice(`${what}: ${value}`);
    }
  };

  const label =
    status?.state === "conflict"
      ? "Có xung đột"
      : status?.state === "incoming"
        ? "Có bản mới từ remote"
        : status?.configured
          ? "Đã gắn repo"
          : "Chưa gắn team";

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Đồng bộ"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <GitMerge size={14} aria-hidden="true" />
          <span className="text-[13px] font-medium">Đồng bộ</span>
          <span className="font-mono text-[10.5px]" style={{ color: "var(--muted-fg)" }}>
            {label}
          </span>
          <button
            type="button"
            className="btn ml-auto"
            data-size="icon"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3" style={{ fontSize: 12 }}>
          {error ? (
            <div className="callout" data-tone="danger" role="alert" style={{ marginBottom: 8 }}>
              <span>{error}</span>
            </div>
          ) : null}
          {notice ? (
            <div className="callout" data-tone="info" role="status" style={{ marginBottom: 8 }}>
              <span>{notice}</span>
            </div>
          ) : null}

          <p style={{ color: "var(--muted-fg)" }}>
            {status?.message ?? "chưa có trạng thái"}
            {status?.configured
              ? ` · ${status.ahead} chưa đẩy · ${status.behind} chưa kéo`
              : ""}
            {status?.configured
              ? status.lastCheckedAt
                ? ` · kiểm tra lúc ${new Date(status.lastCheckedAt * 1000).toLocaleString()}`
                : " · chưa kiểm tra bản mới"
              : ""}
          </p>

          {status?.remote ? (
            <code className="block truncate" style={{ fontSize: 10.5, color: "var(--muted-fg)" }}>
              {status.remote}
            </code>
          ) : (
            <p style={{ color: "var(--muted-fg)" }}>
              Mở <b>Team</b> → chọn team → <b>Đồng bộ vault này với team</b>.
            </p>
          )}

          {!status?.configured ? (
            <section className="mt-3 border-t pt-3">
              <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                Repo cá nhân (mở trên thiết bị khác)
              </h2>

              {!personal ? (
                <p style={{ color: "var(--muted-fg)" }}>Đang tải…</p>
              ) : !personal.githubConnected ? (
                <div className="space-y-1" style={{ fontSize: 12 }}>
                  <p style={{ color: "var(--muted-fg)" }}>
                    Cần cài GitHub App 1 lần (chọn All repositories), sau đó tạo 1 repo private.
                  </p>
                  {personal.installUrl ? (
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => void copy(personal.installUrl ?? "", "link cài App")}
                    >
                      Sao chép link cài App
                    </button>
                  ) : null}
                </div>
              ) : !personal.repo ? (
                <div className="space-y-1" style={{ fontSize: 12 }}>
                  <p style={{ color: "var(--muted-fg)" }}>
                    Đã kết nối <b>{personal.accountLogin}</b>. Tạo repo private tên{" "}
                    <code>{personal.suggestedName}</code> rồi bấm kiểm tra.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => void copy(personal.createUrl, "link tạo repo")}
                    >
                      Sao chép link tạo repo
                    </button>
                    <button
                      type="button"
                      className="btn"
                      data-variant="primary"
                      style={{ height: 24, fontSize: 11.5 }}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const next = await ipc.syncBindPersonal();
                          apply(next, "Đã gắn repo cá nhân.");
                          setPersonal(await ipc.syncPersonalSetup());
                        })
                      }
                    >
                      Đã tạo xong — kiểm tra
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      style={{
                        flex: 1,
                        height: 26,
                        padding: "0 8px",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--r-sm)",
                        background: "var(--bg)",
                        color: "var(--fg)",
                        fontSize: 11.5,
                      }}
                      placeholder="hoặc dán owner/repo"
                      value={personalInput}
                      onChange={(e) => setPersonalInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      disabled={busy || !personalInput.includes("/")}
                      onClick={() =>
                        void run(async () => {
                          const next = await ipc.syncBindPersonal(personalInput.trim());
                          setPersonalInput("");
                          apply(next, "Đã gắn repo cá nhân.");
                          setPersonal(await ipc.syncPersonalSetup());
                        })
                      }
                    >
                      Gắn
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2" style={{ fontSize: 12 }}>
                  <code className="truncate" style={{ flex: 1 }}>
                    {personal.repo.fullName}
                  </code>
                  <button
                    type="button"
                    className="btn"
                    data-variant="primary"
                    style={{ height: 24, fontSize: 11.5 }}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const next = await ipc.syncBindPersonal();
                        apply(next, "Đã gắn repo cá nhân. Bấm Kéo/Đẩy để đồng bộ.");
                      })
                    }
                  >
                    Dùng repo cá nhân này
                  </button>
                </div>
              )}
            </section>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn"
              style={{ height: 28, fontSize: 12 }}
              disabled={busy || !status?.configured || status.mergeInProgress}
              title="Chỉ tải thông tin từ remote, KHÔNG thay đổi file nào"
              onClick={() =>
                void run(async () => {
                  const next = await ipc.syncCheck();
                  apply(next, next.message);
                })
              }
            >
              {busy ? (
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={12} aria-hidden="true" />
              )}
              Kiểm tra bản mới
            </button>
            <button
              type="button"
              className="btn"
              style={{ height: 28, fontSize: 12 }}
              disabled={busy || !status?.configured || status.mergeInProgress}
              onClick={() =>
                void run(async () => {
                  const next = await ipc.syncPull();
                  apply(next, next.message);
                })
              }
            >
              {busy ? (
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              ) : (
                <ArrowDownToLine size={12} aria-hidden="true" />
              )}
              Kéo từ remote
            </button>
            <button
              type="button"
              className="btn"
              data-variant="primary"
              style={{ height: 28, fontSize: 12 }}
              disabled={busy || !status?.configured || status.mergeInProgress}
              onClick={() =>
                void run(async () => {
                  const next = await ipc.syncPush();
                  apply(next, next.message);
                })
              }
            >
              <ArrowUpFromLine size={12} aria-hidden="true" />
              Đẩy lên remote
            </button>
          </div>

          <p className="mt-2" style={{ color: "var(--muted-fg)", fontSize: 11 }}>
            Kiểm tra một lần khi mở app. Muốn nhận ngay khi đồng đội push cần kênh push từ server
            (chưa có). Đẩy lên remote luôn phải bấm.
          </p>

          {status?.mergeInProgress ? (
            <section className="mt-4 border-t pt-3">
              <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                Xung đột ({conflicts.length})
              </h2>
              <p style={{ color: "var(--muted-fg)", marginBottom: 8 }}>
                Chọn bản giữ lại cho từng file. Không tự ghi đè lên lựa chọn của bạn.
              </p>

              <ul className="space-y-3">
                {conflicts.map((conflict) => (
                  <li key={conflict.path} className="border-t pt-2">
                    <div className="flex items-center gap-2">
                      <code className="truncate" style={{ flex: 1, fontSize: 11.5 }}>
                        {conflict.path}
                      </code>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 22, fontSize: 11 }}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const next = await ipc.syncResolve(conflict.path, "ours");
                            apply(next, `Giữ bản của bạn cho ${conflict.path}`);
                          })
                        }
                      >
                        Giữ bản của tôi
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 22, fontSize: 11 }}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const next = await ipc.syncResolve(conflict.path, "theirs");
                            apply(next, `Lấy bản remote cho ${conflict.path}`);
                          })
                        }
                      >
                        Lấy bản remote
                      </button>
                    </div>

                    <details className="mt-1">
                      <summary style={{ cursor: "pointer", color: "var(--muted-fg)" }}>
                        Xem 2 bản / tự sửa
                      </summary>
                      <div className="mt-1 grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
                        <div>
                          <div style={{ color: "var(--muted-fg)", fontSize: 10.5 }}>Của bạn</div>
                          <pre className="history-content" style={{ maxHeight: 140 }}>
                            {conflict.ours || "(file bị xoá)"}
                          </pre>
                        </div>
                        <div>
                          <div style={{ color: "var(--muted-fg)", fontSize: 10.5 }}>Từ remote</div>
                          <pre className="history-content" style={{ maxHeight: 140 }}>
                            {conflict.theirs || "(file bị xoá)"}
                          </pre>
                        </div>
                      </div>
                      <textarea
                        className="source-editor mt-2"
                        style={{ minHeight: 100, fontSize: 11.5 }}
                        aria-label={`Nội dung tự sửa cho ${conflict.path}`}
                        value={custom[conflict.path] ?? conflict.ours}
                        onChange={(e) =>
                          setCustom((prev) => ({ ...prev, [conflict.path]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn mt-1"
                        style={{ height: 24, fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const content = custom[conflict.path] ?? conflict.ours;
                            const next = await ipc.syncResolve(conflict.path, "custom", content);
                            apply(next, `Đã lưu bản tự sửa cho ${conflict.path}`);
                          })
                        }
                      >
                        Lưu bản tự sửa
                      </button>
                    </details>
                  </li>
                ))}
              </ul>

              <div className="mt-3 flex flex-wrap gap-2 border-t pt-2">
                <button
                  type="button"
                  className="btn"
                  data-variant="primary"
                  style={{ height: 28, fontSize: 12 }}
                  disabled={busy || conflicts.length > 0}
                  onClick={() =>
                    void run(async () => {
                      const next = await ipc.syncFinishMerge();
                      apply(next, "Đã tạo merge commit");
                    })
                  }
                >
                  Hoàn tất merge
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 28, fontSize: 12 }}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const next = await ipc.syncAbort();
                      apply(next, "Đã huỷ merge, quay về bản trước");
                    })
                  }
                >
                  Huỷ merge
                </button>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
