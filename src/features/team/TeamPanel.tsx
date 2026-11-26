import { useCallback, useEffect, useState } from "react";
import { Crown, Loader2, Trash2, UserMinus, UserPlus, Users, X } from "lucide-react";
import { ipc } from "@/lib/ipc";
import { errInfo } from "@/lib/errors";
import type {
  AuthState,
  RepoSetup,
  SyncStatus,
  MyInvite,
  PendingInvite,
  TeamDetail,
  TeamRole,
  TeamSummary,
  UserLookup,
} from "@/lib/types";

interface Props {
  open: boolean;
  auth: AuthState | null;
  onClose: () => void;
  onSyncChanged?: (status: SyncStatus) => void;
}

export function TeamPanel({ open, auth, onClose, onSyncChanged }: Props) {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [repoSetup, setRepoSetup] = useState<RepoSetup | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [selected, setSelected] = useState<TeamDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [inviteIdInput, setInviteIdInput] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("editor");
  const [lookup, setLookup] = useState<UserLookup | null>(null);
  const [myInvites, setMyInvites] = useState<MyInvite[]>([]);

  const loadTeams = useCallback(async () => {
    setTeams(await ipc.teamList());
  }, []);

  const loadMyInvites = useCallback(async () => {
    try {
      setMyInvites(await ipc.myInvites());
    } catch {
      setMyInvites([]);
    }
  }, []);

  const loadDetail = useCallback(async (teamId: string) => {
    const detail = await ipc.teamGet(teamId);
    setSelected(detail);
    try {
      setPendingInvites(await ipc.teamInvites(teamId));
    } catch {
      // Viewer không có quyền xem lời mời chờ — không phải lỗi.
      setPendingInvites([]);
    }
    try {
      setRepoSetup(await ipc.teamRepoSetup(teamId));
    } catch {
      setRepoSetup(null);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    void (async () => {
      try {
        await loadTeams();
        await loadMyInvites();
      } catch (err) {
        setError(errInfo(err).message);
      }
    })();
  }, [open, loadTeams, loadMyInvites]);

  useEffect(() => {
    if (open) return;
    setSelected(null);
    setLookup(null);
    setInviteIdInput("");
  }, [open]);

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

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Đã sao chép ${label}.`);
    } catch {
      setNotice(`${label}: ${value}`);
    }
  };

  const self = selected?.members.find((m) => m.email === auth?.user?.email);
  const isOwner = self?.role === "owner" || selected?.role === "owner";
  const canManage = isOwner || selected?.role === "editor";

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
        aria-label="Team"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <Users size={14} aria-hidden="true" />
          <span className="text-[13px] font-medium">Team</span>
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

        {error ? (
          <div className="callout m-3" data-tone="danger" role="alert">
            <span>{error}</span>
          </div>
        ) : null}
        {notice ? (
          <div className="callout m-3" data-tone="info" role="status">
            <span>{notice}</span>
          </div>
        ) : null}

        <div className="history-body">
          <div className="history-list">
            <div className="border-b px-2 pb-2">
              <p className="text-[11px]" style={{ color: "var(--muted-fg)" }}>
                ID tài khoản của bạn
              </p>
              <div className="mt-1 flex items-center gap-2">
                <code className="text-[12px]">{auth?.user?.publicId ?? "—"}</code>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 22, fontSize: 11 }}
                  disabled={!auth?.user?.publicId}
                  onClick={() => void copy(auth?.user?.publicId ?? "", "ID tài khoản")}
                >
                  Sao chép
                </button>
              </div>

              {myInvites.length > 0 ? (
                <div className="mt-2">
                  <p className="text-[11px]" style={{ color: "#d97706" }}>
                    Lời mời của bạn ({myInvites.length})
                  </p>
                  <ul className="space-y-1">
                    {myInvites.map((invite) => (
                      <li key={invite.id} className="rounded border p-1.5 text-[11.5px]">
                        <div className="truncate">
                          <b>{invite.teamName}</b> · {invite.role}
                        </div>
                        <div className="truncate" style={{ color: "var(--muted-fg)" }}>
                          {invite.invitedBy.displayName ?? invite.invitedBy.publicId ?? ""}
                        </div>
                        <div className="mt-1 flex gap-1">
                          <button
                            type="button"
                            className="btn"
                            data-variant="primary"
                            style={{ height: 22, fontSize: 11 }}
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                const result = await ipc.inviteAccept(invite.id);
                                await loadMyInvites();
                                await loadTeams();
                                await loadDetail(result.teamId);
                                setNotice(
                                  `Đã vào team "${invite.teamName}" với vai trò ${result.role}.`,
                                );
                              })
                            }
                          >
                            Tham gia
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 22, fontSize: 11 }}
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await ipc.inviteDecline(invite.id);
                                await loadMyInvites();
                                setNotice("Đã từ chối lời mời.");
                              })
                            }
                          >
                            Từ chối
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            {teams.length === 0 ? (
              <p className="p-3 text-[12px]" style={{ color: "var(--muted-fg)" }}>
                Chưa có team nào.
              </p>
            ) : (
              teams.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  className="history-item"
                  aria-current={selected?.id === team.id ? "true" : undefined}
                  onClick={() =>
                    void run(async () => {
                      await loadDetail(team.id);
                      setLookup(null);
                      setInviteIdInput("");
                    })
                  }
                >
                  <span className="truncate">{team.name}</span>
                  <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                    {team.role}
                  </span>
                </button>
              ))
            )}

            <div className="mt-2 space-y-1 border-t px-1 pt-2">
              <input
                className="w-full"
                style={{
                  height: 28,
                  padding: "0 8px",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--r-sm)",
                  background: "var(--bg)",
                  color: "var(--fg)",
                  fontSize: 12,
                }}
                placeholder="Tên team mới"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button
                type="button"
                className="btn w-full"
                style={{ height: 28, fontSize: 12 }}
                disabled={busy || newName.trim().length === 0}
                onClick={() =>
                  void run(async () => {
                    const team = await ipc.teamCreate(newName.trim());
                    setNewName("");
                    await loadTeams();
                    await loadDetail(team.id);
                    setNotice(`Đã tạo team "${team.name}".`);
                  })
                }
              >
                Tạo team
              </button>
            </div>
          </div>

          <div className="history-preview">
            {selected ? (
              <div className="flex min-h-0 flex-col gap-2 p-3">
                <div className="flex items-center gap-2">
                  <h2 style={{ fontSize: 14, fontWeight: 600 }}>{selected.name}</h2>
                  <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                    bạn là {selected.role}
                  </span>
                </div>

                <ul className="space-y-1">
                  {selected.members.map((member) => (
                    <li
                      key={member.userId}
                      className="flex items-center gap-2"
                      style={{ fontSize: 12 }}
                    >
                      <span className="truncate" style={{ flex: 1 }}>
                        {member.displayName ?? member.email}
                        {member.email === auth?.user?.email ? " (bạn)" : ""}
                      </span>
                      {isOwner && member.role !== "owner" ? (
                        <select
                          value={member.role}
                          disabled={busy}
                          aria-label={`Vai trò của ${member.email}`}
                          onChange={(e) =>
                            void run(async () => {
                              await ipc.teamMemberRole(
                                selected.id,
                                member.userId,
                                e.target.value as TeamRole,
                              );
                              await loadDetail(selected.id);
                            })
                          }
                          style={{ height: 24, fontSize: 11 }}
                        >
                          <option value="editor">editor</option>
                          <option value="viewer">viewer</option>
                        </select>
                      ) : (
                        <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                          {member.role}
                        </span>
                      )}

                      {isOwner && member.role !== "owner" ? (
                        <>
                          <button
                            type="button"
                            className="btn"
                            data-size="icon"
                            title="Chuyển quyền owner"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await ipc.teamTransferOwner(selected.id, member.userId);
                                await loadDetail(selected.id);
                                setNotice(`Đã chuyển owner cho ${member.email}.`);
                              })
                            }
                          >
                            <Crown size={12} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="btn"
                            data-size="icon"
                            title="Xoá khỏi team"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await ipc.teamMemberRemove(selected.id, member.userId);
                                await loadDetail(selected.id);
                              })
                            }
                          >
                            <UserMinus size={12} aria-hidden="true" />
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>

                <div className="mt-2 border-t pt-2" style={{ fontSize: 12 }}>
                  <p style={{ color: "var(--muted-fg)", marginBottom: 4 }}>GitHub</p>

                  {repoSetup?.repo ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate" style={{ flex: 1 }} title={repoSetup.repo.fullName}>
                        {repoSetup.repo.fullName}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                        {repoSetup.repo.defaultBranch}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 22, fontSize: 11 }}
                        onClick={() =>
                          void copy(`https://github.com/${repoSetup.repo?.fullName}`, "link repo")
                        }
                      >
                        Sao chép link
                      </button>
                      <button
                        type="button"
                        className="btn"
                        data-variant="primary"
                        style={{ height: 22, fontSize: 11 }}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const next = await ipc.syncBind(selected.id);
                            onSyncChanged?.(next);
                            setNotice("Đã gắn vault này với repo của team. Mở Đồng bộ để kéo/đẩy.");
                          })
                        }
                      >
                        Đồng bộ vault này
                      </button>
                    </div>
                  ) : !repoSetup?.githubConnected ? (
                    <div className="space-y-1">
                      <p style={{ color: "var(--muted-fg)" }}>
                        Chưa kết nối GitHub cho team này.
                        {repoSetup?.role !== "owner"
                          ? " Chủ team cần làm bước này."
                          : " Owner mở link dưới, bấm Install (chọn All repositories)."}
                      </p>
                      {repoSetup?.installUrl ? (
                        <>
                          <code
                            className="block truncate"
                            style={{ color: "var(--muted-fg)", fontSize: 10.5 }}
                          >
                            {repoSetup.installUrl}
                          </code>
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 24, fontSize: 11.5 }}
                            onClick={() => void copy(repoSetup.installUrl ?? "", "link cài App")}
                          >
                            Sao chép link cài App
                          </button>
                        </>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p style={{ color: "var(--muted-fg)" }}>
                        Đã kết nối với <b>{repoSetup.accountLogin}</b>. Chưa có repo.
                        {repoSetup.accountType === "User"
                          ? " GitHub không cho App tạo repo trong account cá nhân — bạn tạo 1 lần rồi bấm kiểm tra."
                          : ""}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 24, fontSize: 11.5 }}
                          onClick={() => void copy(repoSetup.createUrl, "link tạo repo")}
                        >
                          Sao chép link tạo repo
                        </button>
                        {isOwner ? (
                          <button
                            type="button"
                            className="btn"
                            data-variant="primary"
                            style={{ height: 24, fontSize: 11.5 }}
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                const repo = await ipc.teamRepoSet(selected.id);
                                setRepoSetup(await ipc.teamRepoSetup(selected.id));
                                await loadDetail(selected.id);
                                setNotice(`Đã gắn repo ${repo.fullName}.`);
                              })
                            }
                          >
                            Đã tạo xong — kiểm tra
                          </button>
                        ) : null}
                      </div>
                      {isOwner ? (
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
                            placeholder="hoặc dán owner/repo đã có"
                            value={repoInput}
                            onChange={(e) => setRepoInput(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 26, fontSize: 11.5 }}
                            disabled={busy || !repoInput.includes("/")}
                            onClick={() =>
                              void run(async () => {
                                const repo = await ipc.teamRepoSet(selected.id, repoInput.trim());
                                setRepoInput("");
                                await loadDetail(selected.id);
                                setNotice(`Đã gắn repo ${repo.fullName}.`);
                              })
                            }
                          >
                            Gắn repo
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                {canManage && pendingInvites.length > 0 ? (
                  <div className="mt-2 border-t pt-2" style={{ fontSize: 12 }}>
                    <p style={{ color: "var(--muted-fg)", marginBottom: 4 }}>
                      Lời mời đang chờ ({pendingInvites.length})
                    </p>
                    <ul className="space-y-1">
                      {pendingInvites.map((pending) => (
                        <li key={pending.id} className="flex items-center gap-2">
                          <span className="truncate" style={{ flex: 1 }}>
                            {pending.displayName ?? "(chưa đặt tên)"}
                            <span className="font-mono text-[10px]" style={{ color: "var(--muted-fg)" }}>
                              {" "}· {pending.publicId ?? "?"}
                            </span>
                          </span>
                          <span
                            className="font-mono text-[10px]"
                            style={{ color: "var(--muted-fg)" }}
                          >
                            {pending.role}
                          </span>
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 22, fontSize: 11 }}
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await ipc.inviteCancel(selected.id, pending.id);
                                await loadDetail(selected.id);
                              })
                            }
                          >
                            Huỷ
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="mt-2 border-t pt-2">
                  <p style={{ color: "var(--muted-fg)", marginBottom: 4 }}>
                    Mời bằng ID tài khoản — họ thấy thông báo trong app, không cần email.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      style={{
                        flex: 1,
                        height: 28,
                        padding: "0 8px",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--r-sm)",
                        background: "var(--bg)",
                        color: "var(--fg)",
                        fontSize: 12,
                      }}
                      placeholder="ID tài khoản (vd: 7k3m9q2p)"
                      value={inviteIdInput}
                      onChange={(e) => {
                        setInviteIdInput(e.target.value.toLowerCase());
                        setLookup(null);
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 28, fontSize: 12 }}
                      disabled={busy || inviteIdInput.trim().length < 6}
                      onClick={() =>
                        void run(async () => {
                          setLookup(await ipc.userLookup(inviteIdInput.trim()));
                        })
                      }
                    >
                      Tra ID
                    </button>
                  </div>

                  {lookup ? (
                    <div className="callout" style={{ marginTop: 8 }}>
                      <span>
                        {lookup.displayName ?? "(chưa đặt tên)"} · ID{" "}
                        <code>{lookup.publicId}</code>
                      </span>
                    </div>
                  ) : null}

                  <div className="mt-2 flex items-center gap-2">
                    <select
                      value={inviteRole}
                      aria-label="Vai trò khi mời"
                      onChange={(e) => setInviteRole(e.target.value as TeamRole)}
                      style={{ height: 28, fontSize: 12 }}
                    >
                      <option value="editor">editor</option>
                      <option value="viewer">viewer</option>
                    </select>
                    <button
                      type="button"
                      className="btn"
                      data-variant="primary"
                      style={{ height: 28, fontSize: 12 }}
                      disabled={busy || !lookup}
                      onClick={() =>
                        void run(async () => {
                          await ipc.teamInvite(selected.id, inviteIdInput.trim(), inviteRole);
                          setInviteIdInput("");
                          setLookup(null);
                          setPendingInvites(await ipc.teamInvites(selected.id));
                          setNotice("Đã gửi lời mời. Họ sẽ thấy trong tài khoản khi mở app.");
                        })
                      }
                    >
                      <UserPlus size={12} aria-hidden="true" />
                      Mời
                    </button>
                  </div>
                </div>

                {selected.role !== "owner" ? (
                  <button
                    type="button"
                    className="btn self-start"
                    style={{ height: 26, fontSize: 11.5 }}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (!self) return;
                        await ipc.teamMemberRemove(selected.id, self.userId);
                        setSelected(null);
                        await loadTeams();
                      })
                    }
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    Rời team
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="p-3" style={{ fontSize: 12, color: "var(--muted-fg)" }}>
                <p>Chọn một team để xem thành viên, hoặc tạo team mới.</p>
                <p className="mt-3">
                  ID của bạn: <code>{auth?.user?.publicId ?? "—"}</code>
                </p>
                <p className="mt-1">
                  Gửi ID này cho người muốn mời bạn. Lời mời hiện ở cột bên trái.
                </p>
              </div>
            )}
          </div>
        </div>

        {busy ? (
          <div className="px-3 py-2" style={{ fontSize: 11, color: "var(--muted-fg)" }}>
            <Loader2 size={11} className="animate-spin" aria-hidden="true" /> Đang xử lý…
          </div>
        ) : null}
      </div>
    </div>
  );
}
