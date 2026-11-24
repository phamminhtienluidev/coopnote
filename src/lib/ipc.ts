import type {
  Backlink,
  IndexStatus,
  NoteDoc,
  NoteUpdate,
  SaveResult,
  SearchHit,
  SyncStatus,
  TablePage,
  TreeNode,
  VaultInfo,
} from "./types";
import {
  mockBacklinks,
  mockIndexStatus,
  mockNote,
  mockSave,
  mockSearch,
  mockSetProp,
  mockSyncStatus,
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

  vaultInfo(): Promise<VaultInfo> {
    if (!isTauri()) return Promise.reject(new Error("Chưa mở vault."));
    return invoke("vault_info");
  },

  vaultTree(): Promise<TreeNode[]> {
    return isTauri() ? invoke("vault_tree") : Promise.resolve(mockVaultTree());
  },

  noteRead(path: string): Promise<NoteDoc | null> {
    return isTauri() ? invoke("note_read", { path }) : Promise.resolve(mockNote(path));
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
  backlinks(path: string): Promise<Backlink[]> {
    return isTauri() ? invoke("backlinks", { path }) : Promise.resolve(mockBacklinks(path));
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
