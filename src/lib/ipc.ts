import type {
  AcceptInviteResult,
  AssetSaved,
  AppSettings,
  AuthDevice,
  AuthState,
  MyInvite,
  PendingInvite,
  UserLookup,
  PersonalRepoSetup,
  RepoInfo,
  RepoSetup,
  TeamDetail,
  TeamRole,
  TeamSummary,
  Backlink,
  OutLink,
  DeleteResult,
  TagCount,
  TrashEntry,
  CommitInfo,
  GitStatus,
  IndexStatus,
  NoteDoc,
  NoteUpdate,
  SaveResult,
  SearchHit,
  SyncConflict,
  SyncStatus,
  TablePage,
  TreeNode,
  VaultInfo,
} from "./types";
import {
  mockAcceptInvite,
  mockAssetSave,
  mockAuthState,
  mockMyInvites,
  mockPersonalRepoSetup,
  mockCreateNote,
  mockRepoInfo,
  mockSettings,
  mockRepoSetup,
  mockTeamCreate,
  mockTeamDetail,
  mockTeams,
  mockAuthDevices,
  mockBacklinks,
  mockNoteLinks,
  mockCommit,
  mockGitStatus,
  mockFileHistory,
  mockFileAt,
  mockIndexStatus,
  mockNote,
  mockSave,
  mockSearch,
  mockSetProp,
  mockRemoveProp,
  mockSyncStatus,
  mockSyncConflicts,
  mockTablePage,
  mockVaultTree,
} from "./mock";

/**
 * Cầu nối duy nhất giữa UI và Rust.
 *
 * Quy tắc: UI không bao giờ tự đọc/ghi file. Mọi thao tác đi qua đây.
 * Khi chạy trong browser (không có Tauri) thì rơi về mock để dev UI độc lập.
 */

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke<T>(cmd, args);
}


export const ipc = {
  /** Mở (hoặc chuyển sang) một thư mục vault. Chỉ có ở app thật. */
  vaultOpen(path: string): Promise<VaultInfo> {
    if (!isTauri()) return Promise.reject(new Error("Chọn thư mục chỉ có trong app desktop."));
    return invoke("vault_open", { path });
  },

  /** Mobile: vault cố định trong app data dir. */
  vaultOpenDefault(): Promise<VaultInfo> {
    if (!isTauri()) return Promise.reject(new Error("Chỉ có trong app."));
    return invoke("vault_open_default");
  },

  vaultInfo(): Promise<VaultInfo> {
    if (!isTauri()) return Promise.reject(new Error("Chưa mở vault."));
    return invoke("vault_info");
  },

  vaultTree(): Promise<TreeNode[]> {
    return isTauri() ? invoke("vault_tree") : Promise.resolve(mockVaultTree());
  },

  /** Nhập file ngoài vào vault; trả về path các note đã tạo. */
  vaultImportFiles(paths: string[]): Promise<string[]> {
    return isTauri() ? invoke("vault_import_files", { paths }) : Promise.resolve([]);
  },

  /** Xuất vault thành .zip (giữ thư mục + ảnh). */
  vaultExportZip(dest: string): Promise<number> {
    return isTauri() ? invoke("vault_export_zip", { dest }) : Promise.resolve(0);
  },

  /** Xuất toàn bộ vault thành một file Markdown tại `dest`. */
  vaultExportBundle(dest: string): Promise<number> {
    return isTauri() ? invoke("vault_export_bundle", { dest }) : Promise.resolve(0);
  },

  noteRead(path: string): Promise<NoteDoc | null> {
    return isTauri() ? invoke("note_read", { path }) : Promise.resolve(mockNote(path));
  },

  noteCreate(title?: string, parent?: string): Promise<NoteDoc> {
    return isTauri()
      ? invoke("note_create", { title: title ?? null, parent: parent ?? null })
      : Promise.resolve(mockCreateNote(title));
  },

  /** Đổi tên: file, thư mục con cùng tên (nếu có), và dòng H1. */
  noteRename(path: string, title: string): Promise<NoteDoc> {
    return isTauri()
      ? invoke("note_rename", { path, title })
      : Promise.resolve({ ...mockCreateNote(title), path });
  },

  /** Nhân bản note (nội dung y nguyên). */
  noteDuplicate(path: string): Promise<NoteDoc> {
    return isTauri()
      ? invoke("note_duplicate", { path })
      : Promise.resolve(mockCreateNote("Bản sao"));
  },

  /** Xoá note khỏi đĩa (kèm note con trong thư mục cùng tên). */
  noteDelete(path: string): Promise<DeleteResult> {
    return isTauri()
      ? invoke("note_delete", { path })
      : Promise.resolve({ path, removedChildren: 0 });
  },

  /** Danh sách thẻ + số note dùng thẻ. */
  /** Tìm file trong vault theo tên (embed ![[ảnh.png]]). */
  assetFind(name: string): Promise<string | null> {
    return isTauri() ? invoke("asset_find", { name }) : Promise.resolve(null);
  },

  tags(): Promise<TagCount[]> {
    return isTauri() ? invoke("tag_index") : Promise.resolve([]);
  },

  notesByTag(tag: string): Promise<Backlink[]> {
    return isTauri() ? invoke("notes_by_tag", { tag }) : Promise.resolve([]);
  },

  trashList(): Promise<TrashEntry[]> {
    return isTauri() ? invoke("trash_list") : Promise.resolve([]);
  },

  /** Khôi phục; trả về đường dẫn mới (có thể thêm -2 nếu trùng tên). */
  trashRestore(id: string): Promise<string> {
    return isTauri() ? invoke("trash_restore", { id }) : Promise.resolve("");
  },

  trashPurge(id: string): Promise<void> {
    return isTauri() ? invoke("trash_purge", { id }) : Promise.resolve();
  },

  trashEmpty(): Promise<void> {
    return isTauri() ? invoke("trash_empty") : Promise.resolve();
  },

  noteSave(path: string, note: NoteUpdate): Promise<SaveResult> {
    return isTauri() ? invoke("note_save", { path, note }) : mockSave(path, note);
  },

  /** Sửa một prop frontmatter — chỉ đổi đúng dòng đó (Kanban kéo thẻ, Table sửa cell). */
  noteSetProp(path: string, key: string, value: string): Promise<SaveResult> {
    return isTauri()
      ? invoke("note_set_prop", { path, key, value })
      : mockSetProp(path, key, value);
  },

  /** Xoá một prop frontmatter (nút × trong khối Properties). */
  noteRemoveProp(path: string, key: string): Promise<SaveResult> {
    return isTauri()
      ? invoke("note_remove_prop", { path, key })
      : mockRemoveProp(path, key);
  },

  tablePage(opts: {
    status?: string | null;
    offset?: number;
    limit?: number;
    sort?: "title" | "updated";
  }): Promise<TablePage> {
    return isTauri()
      ? invoke("table_page", {
          status: opts.status ?? null,
          offset: opts.offset ?? 0,
          limit: opts.limit ?? 100,
          sort: opts.sort ?? "title",
        })
      : Promise.resolve(mockTablePage(opts));
  },

  /** Note đang trỏ tới note này qua [[...]]. */
  noteLinks(path: string): Promise<OutLink[]> {
    return isTauri() ? invoke("note_links", { path }) : Promise.resolve(mockNoteLinks(path));
  },

  backlinks(path: string): Promise<Backlink[]> {
    return isTauri() ? invoke("backlinks", { path }) : Promise.resolve(mockBacklinks(path));
  },

  // --- Sync (M7) ---
  syncBind(teamId: string): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_bind", { teamId }) : Promise.resolve(mockSyncStatus);
  },

  syncPersonalSetup(): Promise<PersonalRepoSetup> {
    return isTauri() ? invoke("sync_personal_setup") : Promise.resolve(mockPersonalRepoSetup());
  },

  syncBindPersonal(fullName?: string): Promise<SyncStatus> {
    return isTauri()
      ? invoke("sync_bind_personal", { fullName: fullName ?? null })
      : Promise.resolve(mockSyncStatus);
  },

  syncCheck(): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_check") : Promise.resolve(mockSyncStatus);
  },

  /** Mở kênh SSE nhận thông báo push (một kết nối, không polling). */
  syncEventsStart(): Promise<void> {
    return isTauri() ? invoke("sync_events_start") : Promise.resolve();
  },

  syncPull(): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_pull") : Promise.resolve(mockSyncStatus);
  },

  syncPush(): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_push") : Promise.resolve(mockSyncStatus);
  },

  syncConflicts(): Promise<SyncConflict[]> {
    return isTauri() ? invoke("sync_conflicts") : Promise.resolve(mockSyncConflicts());
  },

  syncResolve(path: string, resolution: "ours" | "theirs" | "custom", custom?: string): Promise<SyncStatus> {
    return isTauri()
      ? invoke("sync_resolve", { path, resolution, custom: custom ?? null })
      : Promise.resolve(mockSyncStatus);
  },

  syncFinishMerge(message?: string): Promise<SyncStatus> {
    return isTauri()
      ? invoke("sync_finish_merge", { message: message ?? null })
      : Promise.resolve(mockSyncStatus);
  },

  syncAbort(): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_abort") : Promise.resolve(mockSyncStatus);
  },

  // --- Git local (M5) ---
  gitStatus(): Promise<GitStatus> {
    return isTauri() ? invoke("git_status") : Promise.resolve(mockGitStatus());
  },

  gitInit(): Promise<void> {
    return isTauri() ? invoke("git_init") : Promise.resolve();
  },

  gitCommit(message?: string): Promise<string | null> {
    return isTauri() ? invoke("git_commit", { message: message ?? null }) : mockCommit();
  },

  gitFileHistory(path: string, limit = 30): Promise<CommitInfo[]> {
    return isTauri()
      ? invoke("git_file_history", { path, limit })
      : Promise.resolve(mockFileHistory(path));
  },

  gitFileAt(path: string, commit: string): Promise<string> {
    return isTauri() ? invoke("git_file_at", { path, commit }) : Promise.resolve(mockFileAt(path, commit));
  },

  gitRestore(path: string, commit: string): Promise<void> {
    return isTauri() ? invoke("git_restore", { path, commit }) : Promise.resolve();
  },

  /** Lưu ảnh vào `.assets/` trong vault (M8). */
  assetSave(dataBase64: string): Promise<AssetSaved> {
    return isTauri() ? invoke("asset_save", { dataBase64 }) : Promise.resolve(mockAssetSave());
  },

  // --- Cài đặt (địa chỉ server) ---
  settingsGet(): Promise<AppSettings> {
    return isTauri() ? invoke("settings_get") : Promise.resolve(mockSettings());
  },

  settingsSetApiUrl(url: string | null): Promise<AppSettings> {
    return isTauri()
      ? invoke("settings_set_api_url", { url })
      : Promise.resolve(mockSettings(url));
  },

  // --- Đăng nhập (M5.5) ---
  authState(): Promise<AuthState> {
    return isTauri() ? invoke("auth_state") : Promise.resolve(mockAuthState());
  },

  authCheckBackend(): Promise<boolean> {
    return isTauri() ? invoke("auth_check_backend") : Promise.resolve(false);
  },

  authRegister(email: string, password: string, displayName?: string): Promise<AuthState> {
    return isTauri()
      ? invoke("auth_register", { email, password, displayName: displayName ?? null })
      : Promise.resolve(mockAuthState());
  },

  authLogin(email: string, password: string, deviceName?: string): Promise<AuthState> {
    return isTauri()
      ? invoke("auth_login", { email, password, deviceName: deviceName ?? null })
      : Promise.resolve(mockAuthState());
  },

  authVerify(token: string): Promise<AuthState> {
    return isTauri() ? invoke("auth_verify", { token }) : Promise.resolve(mockAuthState());
  },

  authLogout(): Promise<AuthState> {
    return isTauri() ? invoke("auth_logout") : Promise.resolve(mockAuthState());
  },

  authForgot(email: string): Promise<void> {
    return isTauri() ? invoke("auth_forgot", { email }) : Promise.resolve();
  },

  authReset(token: string, password: string): Promise<AuthState> {
    return isTauri() ? invoke("auth_reset", { token, password }) : Promise.resolve(mockAuthState());
  },

  authDevices(): Promise<AuthDevice[]> {
    return isTauri() ? invoke("auth_devices") : Promise.resolve(mockAuthDevices());
  },

  // --- Team (M6a) ---
  teamList(): Promise<TeamSummary[]> {
    return isTauri() ? invoke("team_list") : Promise.resolve(mockTeams());
  },

  teamCreate(name: string): Promise<TeamSummary> {
    return isTauri() ? invoke("team_create", { name }) : Promise.resolve(mockTeamCreate(name));
  },

  teamGet(teamId: string): Promise<TeamDetail> {
    return isTauri() ? invoke("team_get", { teamId }) : Promise.resolve(mockTeamDetail(teamId));
  },

  teamInvite(teamId: string, publicId: string, role: TeamRole): Promise<void> {
    return isTauri() ? invoke("team_invite", { teamId, publicId, role }) : Promise.resolve();
  },

  teamMemberRemove(teamId: string, userId: string): Promise<void> {
    return isTauri() ? invoke("team_member_remove", { teamId, userId }) : Promise.resolve();
  },

  teamMemberRole(teamId: string, userId: string, role: TeamRole): Promise<void> {
    return isTauri() ? invoke("team_member_role", { teamId, userId, role }) : Promise.resolve();
  },

  teamTransferOwner(teamId: string, userId: string): Promise<void> {
    return isTauri() ? invoke("team_transfer_owner", { teamId, userId }) : Promise.resolve();
  },

  teamRepoSetup(teamId: string): Promise<RepoSetup> {
    return isTauri() ? invoke("team_repo_setup", { teamId }) : Promise.resolve(mockRepoSetup());
  },

  teamRepoSet(teamId: string, fullName?: string): Promise<RepoInfo> {
    return isTauri()
      ? invoke("team_repo_set", { teamId, fullName: fullName ?? null })
      : Promise.resolve(mockRepoInfo());
  },

  teamInvites(teamId: string): Promise<PendingInvite[]> {
    return isTauri() ? invoke("team_invites", { teamId }) : Promise.resolve([]);
  },

  inviteCancel(teamId: string, inviteId: string): Promise<void> {
    return isTauri() ? invoke("invite_cancel", { teamId, inviteId }) : Promise.resolve();
  },

  /** Lời mời đang chờ của chính mình. */
  myInvites(): Promise<MyInvite[]> {
    return isTauri() ? invoke("me_invites") : Promise.resolve(mockMyInvites());
  },

  inviteAccept(inviteId: string): Promise<AcceptInviteResult> {
    return isTauri()
      ? invoke("invite_accept", { inviteId })
      : Promise.resolve(mockAcceptInvite);
  },

  inviteDecline(inviteId: string): Promise<void> {
    return isTauri() ? invoke("invite_decline", { inviteId }) : Promise.resolve();
  },

  /** Tra ID công khai trước khi mời. */
  userLookup(publicId: string): Promise<UserLookup> {
    return isTauri()
      ? invoke("user_lookup", { publicId })
      : Promise.resolve({ publicId, displayName: "Người dùng demo" });
  },

  /** Đồng bộ index (thêm/sửa/xoá) — cần sau khi ghi file bằng tay để links cập nhật. */
  async indexSync(): Promise<void> {
    if (isTauri()) await invoke("index_sync");
  },

  indexStatus(): Promise<IndexStatus> {
    return isTauri() ? invoke("index_status") : Promise.resolve(mockIndexStatus);
  },

  /** Guard ADR-010: kiểm tra file có round-trip sạch qua dialect không. */
  markdownLossless(md: string): Promise<boolean> {
    // Ở browser không có comrak → trả true để dev UI, app thật luôn kiểm tra.
    return isTauri() ? invoke("markdown_lossless", { md }) : Promise.resolve(true);
  },

  search(q: string): Promise<SearchHit[]> {
    return isTauri() ? invoke("search", { q }) : Promise.resolve(mockSearch(q));
  },

  syncStatus(): Promise<SyncStatus> {
    return isTauri() ? invoke("sync_status") : Promise.resolve(mockSyncStatus);
  },
};

/** Lắng nghe thay đổi file từ Rust (watcher). Trả hàm huỷ đăng ký. */
export function onVaultChanged(handler: (paths: string[]) => void): () => void {
  if (!isTauri()) return () => undefined;

  let unlisten: (() => void) | undefined;
  let cancelled = false;

  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const stop = await listen<{ paths: string[] }>("vault:changed", (event) => {
      handler(event.payload.paths);
    });
    if (cancelled) stop();
    else unlisten = stop;
  })();

  return () => {
    cancelled = true;
    unlisten?.();
  };
}
