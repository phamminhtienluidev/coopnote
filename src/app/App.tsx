import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, LayoutGrid, Menu as MenuIcon, Moon, Network, PanelLeft, Search, Sun } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { TopBar, type ViewKind } from "./TopBar";
import { TabBar, type Tab } from "./TabBar";
import { Sidebar } from "@/features/explorer/Sidebar";
import { DocView, type SaveState } from "@/features/editor/DocView";
import { CommandPalette, type Command } from "@/features/palette/CommandPalette";
import { StatusBar } from "@/features/sync/StatusBar";
import { TableView } from "@/features/table/TableView";
import { KanbanView } from "@/features/kanban/KanbanView";
import { LinkTree } from "@/features/links/LinkTree";
import { TrashPanel } from "@/features/explorer/TrashPanel";
import { HistoryPanel } from "@/features/git/HistoryPanel";
import { AuthGate } from "@/features/auth/AuthGate";
import { TeamPanel } from "@/features/team/TeamPanel";
import { SyncPanel } from "@/features/sync/SyncPanel";
import { SettingsPanel } from "@/features/settings/SettingsPanel";
import { ipc, isTauri, onVaultChanged } from "@/lib/ipc";
import { pickMarkdownFiles, pickVaultDirectory, saveBundleFile } from "@/lib/dialog";
import type {
  AppSettings,
  AuthState,
  EditorChange,
  GitStatus,
  NoteDoc,
  Backlink,
  SyncStatus,
  TagCount,
  TreeNode,
  VaultInfo,
} from "@/lib/types";
import { htmlToMd } from "@/features/editor/markdown-io";
import { errInfo } from "@/lib/errors";
import { isMobilePlatform } from "@/lib/platform";

type Theme = "light" | "dark";

const AUTOSAVE_MS = 800;
/** Bỏ qua event watcher do chính app vừa ghi (tránh reset con trỏ). */
const SELF_WRITE_GRACE_MS = 1200;
/** Kiểm tra remote một lần sau khi mở vault (không timer). */
const AUTO_SYNC_FIRST_MS = 4_000;
/** Đã bấm "Để sau" cho gợi ý gắn repo cá nhân. */
const DEVICE_HINT_KEY = "coopnote:hide-device-hint";
/** Cache trạng thái đăng nhập + note cuối, để F5 (reload webview) không mất ngữ cảnh. */
const AUTH_CACHE_KEY = "coopnote:auth-cache";
const LAST_NOTE_KEY = "coopnote:last-note";
/** Tab đang mở + tab được chọn, để mở lại app đúng trạng thái. */
const TABS_KEY = "coopnote:tabs";

function collectNotes(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => (n.kind === "note" ? [n] : collectNotes(n.children ?? [])));
}

function readTheme(): Theme {
  const saved = localStorage.getItem("coopnote:theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [doc, setDoc] = useState<NoteDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => !isMobilePlatform());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [indexNotes, setIndexNotes] = useState<number | null>(null);
  const [view, setView] = useState<ViewKind>("doc");

  /** Tab đang mở (Obsidian-style) + tab đang chọn. */
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabsRef = useRef<Tab[]>([]);
  const activeTabRef = useRef<string | null>(null);
  const writeTabs = (next: Tab[]) => {
    tabsRef.current = next;
    setTabs(next);
  };
  const writeActiveTab = (id: string | null) => {
    activeTabRef.current = id;
    setActiveTabId(id);
  };
  const newTabId = () => `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  /** Tăng sau mỗi lần ghi thành công → Table/Kanban nạp lại. */
  const [dataVersion, setDataVersion] = useState(0);
  const [remoteHits, setRemoteHits] = useState<Command[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [committing, setCommitting] = useState(false);
  const autoCommit = useRef<number | undefined>(undefined);
  const searchTimer = useRef<number | undefined>(undefined);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [auth, setAuth] = useState<AuthState | null>(() => {
    try {
      const raw = localStorage.getItem(AUTH_CACHE_KEY);
      return raw ? (JSON.parse(raw) as AuthState) : null;
    } catch {
      return null;
    }
  });
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Đang đổi tên note nào (modal nhỏ). */
  const [renameTarget, setRenameTarget] = useState<{ path: string; title: string } | null>(null);
  /** Đang xác nhận xoá note nào (xoá thẳng khỏi đĩa, kèm note con). */
  const [deleteTarget, setDeleteTarget] = useState<{
    path: string;
    name: string;
    childCount: number;
  } | null>(null);

  /** Đang chọn note để chèn [[liên kết]] vào note nào. */
  const [linkTarget, setLinkTarget] = useState<{ path: string; name: string } | null>(null);
  const [linkQuery, setLinkQuery] = useState("");

  /** Menu dưới (mobile). */
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  /** Hộp thùng rác. */
  const [trashOpen, setTrashOpen] = useState(false);

  /** Thẻ trong vault (để lọc ở sidebar). */
  const [tagList, setTagList] = useState<TagCount[]>([]);
  const [tagOpen, setTagOpen] = useState<{ tag: string; notes: Backlink[] } | null>(null);

  /** Thông báo ngắn "bản mới từ <ai>" khi server báo có push. */
  const [pushNotice, setPushNotice] = useState<string | null>(null);
  const pushNoticeTimer = useRef<number | undefined>(undefined);

  /** Gợi ý "mở trên máy khác" chỉ hiện 1 lần, người dùng bấm Để sau là thôi. */
  const [deviceHintHidden, setDeviceHintHidden] = useState(
    () => localStorage.getItem(DEVICE_HINT_KEY) === "1",
  );

  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<{ path: string; frontmatter: string | null; change: EditorChange } | null>(null);
  const dirty = useRef(false);
  const lastSaveAt = useRef(0);
  /** Bản mới nhất của sync/saveState cho vòng tự động (tránh closure cũ). */
  const syncRef = useRef<SyncStatus | null>(null);
  syncRef.current = sync;
  const saveStateRef = useRef<SaveState>("idle");
  saveStateRef.current = saveState;
  /** Hash của bản đang mở trên đĩa — gửi kèm khi lưu để chặn ghi đè mù. */
  const baseHash = useRef<string | null>(null);
  /** Đang xung đột: khoá autosave cho tới khi người dùng chọn. */
  const conflictRef = useRef(false);
  const docRef = useRef<NoteDoc | null>(null);
  docRef.current = doc;

  useEffect(() => {
    try {
      localStorage.setItem(
        TABS_KEY,
        JSON.stringify({ tabs, activeTabId, activePath }),
      );
    } catch {
      /* bỏ qua */
    }
  }, [tabs, activeTabId, activePath]);

  useEffect(() => {
    if (!auth) return;
    try {
      localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(auth));
    } catch {
      /* localStorage đầy/khoá: bỏ qua */
    }
  }, [auth]);

  useEffect(() => {
    if (isMobilePlatform()) document.documentElement.dataset.mobile = "1";
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("coopnote:theme", theme);

    // Thanh tiêu đề Windows tô theo dark mode của hệ điều hành; đồng bộ với theme app
    // để không còn dải đen trên đầu khi app đang ở giao diện sáng.
    if (!isTauri()) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme))
      .catch(() => {
        /* thiếu quyền hoặc webview cũ: bỏ qua */
      });
  }, [theme]);

  const refreshGit = useCallback(async () => {
    try {
      setGit(await ipc.gitStatus());
    } catch {
      setGit(null);
    }
  }, []);

  const commitNow = useCallback(async () => {
    setCommitting(true);
    try {
      await ipc.gitCommit();
      await refreshGit();
    } catch {
      // Chưa bật Git hoặc repo đang lỗi: không được làm hỏng việc lưu note.
    } finally {
      setCommitting(false);
    }
  }, [refreshGit]);

  const enableHistory = useCallback(async () => {
    try {
      await ipc.gitInit();
      await refreshGit();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    }
  }, [refreshGit]);

  /** Mở một vault: nạp info, cây file, chọn note đầu tiên. */
  const loadVault = useCallback(async (path?: string) => {
    const info = path ? await ipc.vaultOpen(path) : await ipc.vaultOpenDefault();
    setVault(info);
    localStorage.setItem("coopnote:vault", info.root);

    const t = await ipc.vaultTree();
    setTree(t);
    const notesAll = collectNotes(t);
    const existing = new Set(notesAll.map((note) => note.path));

    // 1) Khôi phục đúng tab đang mở từ lần trước (bỏ tab trỏ tới file đã xoá).
    let restored: { tabs: Tab[]; activeTabId: string; activePath: string | null } | null = null;
    try {
      const raw = localStorage.getItem(TABS_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as {
          tabs?: Array<{ id?: string; path?: string | null }>;
          activeTabId?: string | null;
        };
        const valid = (saved.tabs ?? [])
          .filter((tab) => tab && typeof tab.id === "string")
          .map((tab) => ({
            id: tab.id as string,
            path: typeof tab.path === "string" ? tab.path : null,
          }))
          .filter((tab) => tab.path === null || existing.has(tab.path));
        const firstTab = valid[0];
        if (firstTab) {
          const activeId = valid.some((tab) => tab.id === saved.activeTabId)
            ? (saved.activeTabId as string)
            : firstTab.id;
          const activeTab = valid.find((tab) => tab.id === activeId) ?? firstTab;
          restored = { tabs: valid, activeTabId: activeId, activePath: activeTab.path ?? null };
        }
      }
    } catch {
      /* dữ liệu cũ hỏng: bỏ qua */
    }

    if (restored) {
      writeTabs(restored.tabs);
      writeActiveTab(restored.activeTabId);
      setActivePath(restored.activePath);
    } else {
      // 2) Chưa có tab nào: mở note cuối, không có thì note đầu.
      const last = localStorage.getItem(LAST_NOTE_KEY);
      const remembered = last && existing.has(last) ? last : null;
      const first = remembered ?? notesAll[0]?.path ?? null;
      const firstTab: Tab = { id: `tab-${Date.now().toString(36)}-init`, path: first };
      writeTabs([firstTab]);
      writeActiveTab(firstTab.id);
      setActivePath(first);
    }
    setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
    await refreshGit();
  }, [refreshGit]);

  /** Cây file lấy từ index (rẻ) — gọi sau mỗi lần watcher báo đổi. */
  const refreshTree = useCallback(async () => {
    try {
      const t = await ipc.vaultTree();
      setTree(t);
      setTagList(await ipc.tags().catch(() => []));
    } catch {
      /* vault đang đóng hoặc index chưa sẵn sàng */
    }
  }, []);

  const openVault = useCallback(async () => {
    try {
      if (isMobilePlatform()) {
        await loadVault();
        setSaveError(null);
        return;
      }
      const path = await pickVaultDirectory();
      if (!path) return;
      await loadVault(path);
      setSaveError(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    }
  }, [loadVault]);

  // Trạng thái đăng nhập: có backend cấu hình thì bắt buộc login (ADR-016),
  // chưa cấu hình thì chạy local.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await ipc.authState();
        if (!cancelled) setAuth(state);
      } catch {
        if (!cancelled) {
          setAuth({ backendConfigured: false, signedIn: false, needsVerification: false });
        }
      }
      // Cấu hình server nằm ở app data dir, độc lập với đăng nhập.
      try {
        const next = await ipc.settingsGet();
        if (!cancelled) setSettings(next);
      } catch {
        if (!cancelled) setSettings(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = await ipc.syncStatus().catch(() => null);
      if (cancelled) return;
      setSync(s);

      if (isTauri() && isMobilePlatform()) {
        try {
          await loadVault();
        } catch (err) {
          setSaveError(errInfo(err).message);
        }
        return;
      }

      const saved = localStorage.getItem("coopnote:vault");
      if (isTauri() && saved) {
        try {
          await loadVault(saved);
        } catch (err) {
          setSaveError(err instanceof Error ? err.message : String(err));
        }
        return;
      }

      if (!isTauri()) {
        const t = await ipc.vaultTree();
        if (cancelled) return;
        setTree(t);
        const first = collectNotes(t)[0];
        if (first) setActivePath(first.path);
        setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadVault]);

  /**
   * Kiểm tra remote **một lần** khi mở vault (không timer, không chạy nền).
   *
   * Vì sao không polling: người dùng không muốn có tác vụ nền lặp lại. Muốn biết
   * "vừa có người push" ngay lập tức thì phải có kênh push từ server (webhook
   * GitHub → server → client) — chưa làm, xem ADR-024.
   *
   * Chỉ kéo khi thật sự an toàn: không đang gõ/chưa lưu, không đang xung đột.
   * Kéo về mà xung đột thì mở panel cho người dùng chọn, không tự giải quyết.
   */
  const syncConfigured = Boolean(sync?.configured);

  useEffect(() => {
    if (!auth?.signedIn || !syncConfigured) return;
    let cancelled = false;

    const checkOnce = async () => {
      if (cancelled) return;
      if (syncRef.current?.mergeInProgress || conflictRef.current) return;
      if (dirty.current || saveStateRef.current === "saving") return;

      try {
        const checked = await ipc.syncCheck();
        if (cancelled) return;
        setSync(checked);
        if (checked.behind === 0 || checked.mergeInProgress) return;

        const pulled = await ipc.syncPull();
        if (cancelled) return;
        setSync(pulled);
        if (pulled.state === "conflict") {
          setSyncOpen(true);
          return;
        }
        setDataVersion((v) => v + 1);
        void refreshGit();
      } catch {
        // Mất mạng: im lặng, người dùng có thể bấm "Kiểm tra bản mới".
      }
    };

    // Một lần duy nhất khi mở vault. KHÔNG setInterval.
    const timer = window.setTimeout(() => void checkOnce(), AUTO_SYNC_FIRST_MS);

    // Mobile: OS treo app khi xuống nền → không có push. Quay lại thì kiểm tra một lần.
    let lastResume = 0;
    const onResume = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastResume < 5_000) return;
      lastResume = now;
      void checkOnce();
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, [auth?.signedIn, syncConfigured, refreshGit]);

  // Kênh nhận push: mở một lần khi đã đăng nhập. Không polling.
  useEffect(() => {
    if (!auth?.signedIn) return;
    void ipc.syncEventsStart().catch(() => {});
  }, [auth?.signedIn]);

  /** Thông báo ngắn, tự tắt sau 8 giây. */
  const notify = useCallback((text: string) => {
    setPushNotice(text);
    window.clearTimeout(pushNoticeTimer.current);
    pushNoticeTimer.current = window.setTimeout(() => setPushNotice(null), 8000);
  }, []);

  /** Có bản mới nhưng đang gõ dở → ghi nhớ, lưu xong kéo bù. */
  const pendingPull = useRef(false);
  const drainPendingPull = useCallback(async () => {
    if (!pendingPull.current) return;
    if (conflictRef.current || dirty.current || saveStateRef.current === "saving") return;

    pendingPull.current = false;
    try {
      const pulled = await ipc.syncPull();
      setSync(pulled);
      if (pulled.state === "conflict") {
        setSyncOpen(true);
        notify("Bản mới về nhưng có xung đột — cần bạn chọn cách xử lý.");
        return;
      }
      setDataVersion((v) => v + 1);
      void refreshGit();
      notify("Đã kéo bản mới từ đồng đội (sau khi lưu xong).");
    } catch {
      // Mất mạng: để lần lưu sau thử lại.
      pendingPull.current = true;
    }
  }, [notify, refreshGit]);

  /** Server báo có người push → kéo đúng một lần, cùng điều kiện an toàn. */
  const handleRemotePush = useCallback(
    async (raw: string) => {
      let who = "đồng đội";
      let machine = "";
      try {
        const payload = JSON.parse(raw) as {
          account?: { id?: string; name?: string | null } | null;
          machineId?: string | null;
        };
        who = payload.account?.name ?? payload.account?.id ?? who;
        if (payload.machineId) machine = ` (máy ${payload.machineId})`;
      } catch {
        // Payload lạ: vẫn kéo, chỉ không hiện tên.
      }

      if (conflictRef.current || dirty.current || saveStateRef.current === "saving") {
        // Đang bận: nhớ lại và tự kéo sau khi lưu xong (không mất chữ).
        pendingPull.current = true;
        notify(`Có bản mới từ ${who}${machine} — sẽ tự kéo sau khi lưu xong.`);
        return;
      }
      try {
        const pulled = await ipc.syncPull();
        setSync(pulled);
        if (pulled.state === "conflict") {
          setSyncOpen(true);
          notify(`Bản mới từ ${who}${machine} nhưng có xung đột — cần bạn chọn cách xử lý.`);
          return;
        }
        setDataVersion((v) => v + 1);
        void refreshGit();
        notify(`Đã nhận bản mới từ ${who}${machine}.`);
      } catch {
        // Mất mạng: bỏ qua; lần push sau server sẽ báo lại.
      }
    },
    [refreshGit, notify],
  );

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const off = await listen<string>("coopnote://remote-push", (event) => {
          void handleRemotePush(event.payload);
        });
        if (disposed) off();
        else unlisten = off;
      } catch {
        // Chạy trong browser: không có Tauri event.
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleRemotePush]);
  /** Ghi ngay nội dung đang chờ (dùng khi đổi note, blur, đóng app). */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const snapshot = pending.current;
    if (!snapshot || !dirty.current) return;
    pending.current = null;

    setSaveState("saving");
    try {
      // Chuyển HTML → Markdown đúng một lần, ở đây (không phải mỗi keystroke).
      const body =
        snapshot.change.kind === "md" ? snapshot.change.value : htmlToMd(snapshot.change.value);

      const saved = await ipc.noteSave(snapshot.path, {
        frontmatter: snapshot.frontmatter,
        body,
        baseHash: baseHash.current,
      });
      baseHash.current = saved.hash;
      conflictRef.current = false;
      dirty.current = false;
      lastSaveAt.current = Date.now();
      setDataVersion((v) => v + 1);
      setSaveError(null);
      setSaveState("saved");
      void refreshGit();
      // Chờ 1,2 giây để không chen vào lúc người dùng vừa gõ tiếp.
      window.setTimeout(() => void drainPendingPull(), 1200);

      // Tự tạo mốc lịch sử sau 20s không sửa gì (M5). Chỉ khi đã bật git.
      window.clearTimeout(autoCommit.current);
      autoCommit.current = window.setTimeout(() => void commitNow(), 20_000);
      setDoc((current) =>
        current && current.path === snapshot.path ? { ...current, body } : current,
      );
    } catch (err) {
      const info = errInfo(err);
      // File bị sửa/xoá bên ngoài: KHÔNG ghi đè, để người dùng chọn.
      if (info.code === "conflict") {
        conflictRef.current = true;
        pending.current = snapshot;
        setSaveError(info.message);
        setSaveState("conflict");
        return;
      }
      setSaveError(info.message);
      setSaveState("error");
      // Giữ lại để lần sau thử tiếp, không mất nội dung đang gõ.
      pending.current = snapshot;
    }
  }, []);

  /** Chọn "Tải bản trên đĩa": bỏ nội dung đang gõ, nạp lại file. */
  const reloadFromDisk = useCallback(async () => {
    const path = docRef.current?.path ?? null;
    if (!path) return;
    pending.current = null;
    dirty.current = false;
    conflictRef.current = false;
    window.clearTimeout(timer.current);
    setSaveError(null);
    setSaveState("idle");
    try {
      const fresh = await ipc.noteRead(path);
      setDoc(fresh);
      baseHash.current = fresh?.hash ?? null;
      setLoadError(null);
      setDataVersion((v) => v + 1);
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, []);

  /** Chọn "Ghi đè bằng bản của tôi": lấy hash hiện tại trên đĩa rồi lưu lại. */
  const forceSave = useCallback(async () => {
    const path = docRef.current?.path ?? null;
    if (!path) return;
    try {
      const fresh = await ipc.noteRead(path);
      baseHash.current = fresh?.hash ?? null;
    } catch {
      // File đã bị xoá: baseHash = null → cho phép tạo lại (người dùng đã xác nhận).
      baseHash.current = null;
    }
    conflictRef.current = false;
    setSaveError(null);
    setSaveState("dirty");
    dirty.current = true;
    await flush();
  }, [flush]);

  const handleChange = useCallback(
    (change: EditorChange) => {
      const current = docRef.current;
      if (!current) return;

      pending.current = { path: current.path, frontmatter: current.frontmatter, change };
      dirty.current = true;

      // Đang xung đột thì không tự lưu tiếp (sẽ ghi đè bản của người dùng).
      if (conflictRef.current) return;

      setSaveState("dirty");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    },
    [flush],
  );

  // Đổi note: ghi nốt thay đổi của note cũ trước khi nạp note mới.
  /** Tạo ghi chú mới rồi mở luôn (nút + trên sidebar, Ctrl N). */
  /** Đảm bảo note có tab (sau khi tạo / đổi tên note). */
  const ensureTab = useCallback((path: string) => {
    const tabsNow = tabsRef.current;
    const existing = tabsNow.find((tab) => tab.path === path);
    if (existing) {
      writeActiveTab(existing.id);
      return;
    }
    const current = tabsNow.find((tab) => tab.id === activeTabRef.current);
    if (current && current.path === null) {
      writeTabs(tabsNow.map((tab) => (tab.id === current.id ? { ...tab, path } : tab)));
      return;
    }
    const created: Tab = { id: newTabId(), path };
    writeTabs([...tabsNow, created]);
    writeActiveTab(created.id);
  }, []);

  const createNote = useCallback(async (parent?: string) => {
    try {
      await flush();
      const created = await ipc.noteCreate("Ghi chú mới", parent);
      setDoc(created);
      setActivePath(created.path);
      ensureTab(created.path);
      baseHash.current = created.hash ?? null;
      conflictRef.current = false;
      dirty.current = false;
      pending.current = null;
      setSaveState("idle");
      setSaveError(null);
      setLoadError(null);
      await refreshTree();
      setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, [flush, refreshTree, ensureTab]);

  /** Lưu tên mới: đổi file + H1 + thư mục con, rồi mở note mới. */
  const submitRename = useCallback(async () => {
    const target = renameTarget;
    if (!target) return;
    const title = target.title.trim();
    if (!title) return;
    try {
      const renamed = await ipc.noteRename(target.path, title);
      setRenameTarget(null);
      setDoc(renamed);
      setActivePath(renamed.path);
      // Tab đang mở trỏ tới path cũ (kể cả note con trong thư mục bị đổi tên).
      const oldFolder = target.path.replace(/\.md$/i, "");
      const newFolder = renamed.path.replace(/\.md$/i, "");
      writeTabs(
        tabsRef.current.map((tab) => {
          if (!tab.path) return tab;
          if (tab.path === target.path) return { ...tab, path: renamed.path };
          if (tab.path.startsWith(oldFolder + "/")) {
            return { ...tab, path: newFolder + tab.path.slice(oldFolder.length) };
          }
          return tab;
        }),
      );
      ensureTab(renamed.path);
      baseHash.current = renamed.hash ?? null;
      dirty.current = false;
      pending.current = null;
      conflictRef.current = false;
      setSaveState("idle");
      setSaveError(null);
      await refreshTree();
      setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, [renameTarget, refreshTree, ensureTab]);

  /** Nhập file .md/.txt bên ngoài vào vault (mobile: content URI). */
  const importFiles = useCallback(async () => {
    try {
      const paths = await pickMarkdownFiles();
      if (paths.length === 0) return;
      const created = await ipc.vaultImportFiles(paths);
      await refreshTree();
      setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);

      const fileMarker = created.find((item) => item.startsWith("__files__:"));
      const notes = created.filter((item) => !item.startsWith("__files__:"));
      if (notes[0]) {
        ensureTab(notes[0]);
        setActivePath(notes[0]);
        setView("doc");
      }
      notify(
        fileMarker
          ? `Đã giải nén ${fileMarker.split(":")[1] ?? "?"} file vào vault.`
          : `Đã nhập ${notes.length} ghi chú.`,
      );
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, [refreshTree, ensureTab, notify]);

  /** Xuất toàn bộ vault thành một file Markdown. */
  const exportVault = useCallback(async () => {
    try {
      await flush();
      const stamp = new Date().toISOString().slice(0, 10);
      const dest = await saveBundleFile(`coopnote-${stamp}.zip`);
      if (!dest) return;
      const count = await ipc.vaultExportZip(dest);
      notify(`Đã xuất ${count} file (kèm ảnh) vào vault.zip.`);
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, [flush, notify]);

  /** Nhân bản note rồi mở bản sao. */
  const duplicateNote = useCallback(
    async (path: string) => {
      try {
        await flush();
        const copy = await ipc.noteDuplicate(path);
        ensureTab(copy.path);
        setActivePath(copy.path);
        setView("doc");
        await refreshTree();
        setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
      } catch (err) {
        setSaveError(errInfo(err).message);
      }
    },
    [flush, ensureTab, refreshTree],
  );

  /** Xoá note khỏi đĩa (kèm note con). Nếu đang mở chính nó thì đóng editor. */
  const submitDelete = useCallback(async () => {
    const target = deleteTarget;
    if (!target) return;
    try {
      await ipc.noteDelete(target.path);
      setDeleteTarget(null);

      const folder = target.path.replace(/\.md$/i, "");
      const gone = (path: string | null) =>
        path !== null && (path === target.path || path.startsWith(folder + "/"));

      // Đóng mọi tab của note bị xoá (và note con của nó).
      const remaining = tabsRef.current.filter((tab) => !gone(tab.path));
      const activeGone = gone(activePath);
      writeTabs(remaining);
      if (activeGone) {
        const neighbor = remaining[remaining.length - 1] ?? null;
        if (neighbor) {
          writeActiveTab(neighbor.id);
          setActivePath(neighbor.path);
        } else {
          writeActiveTab(null);
          setActivePath(null);
          setDoc(null);
          baseHash.current = null;
          dirty.current = false;
          pending.current = null;
          conflictRef.current = false;
          setSaveState("idle");
          setSaveError(null);
          setLoadError(null);
        }
      }

      await refreshTree();
      setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
    } catch (err) {
      setSaveError(errInfo(err).message);
      setDeleteTarget(null);
    }
  }, [deleteTarget, activePath, refreshTree]);

  /** Sửa / xoá prop frontmatter: flush body trước rồi đọc lại file. */
  const applyProp = useCallback(
    async (key: string, value: string | null) => {
      const path = docRef.current?.path;
      if (!path) return;
      try {
        await flush();
        if (value === null) await ipc.noteRemoveProp(path, key);
        else await ipc.noteSetProp(path, key, value);
        const fresh = await ipc.noteRead(path);
        setDoc(fresh);
        baseHash.current = fresh?.hash ?? null;
        dirty.current = false;
        pending.current = null;
        setSaveState("idle");
        setDataVersion((v) => v + 1);
        await refreshTree();
      } catch (err) {
        setSaveError(errInfo(err).message);
      }
    },
    [flush, refreshTree],
  );

  /** Danh sách phẳng mọi note trong vault — dùng cho hộp chọn liên kết. */
  const noteOptions = useMemo(() => {
    const out: Array<{ path: string; title: string }> = [];
    const walk = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (node.kind === "note") out.push({ path: node.path, title: node.name });
        if (node.children) walk(node.children);
      }
    };
    walk(tree);
    return out;
  }, [tree]);

  /** Set path note — TabBar dùng để biết đoạn breadcrumb nào bấm được. */
  const notePathSet = useMemo(
    () => new Set(noteOptions.map((note) => note.path)),
    [noteOptions],
  );

  const linkCandidates = useMemo(() => {
    if (!linkTarget) return [];
    const q = linkQuery.trim().toLowerCase();
    return noteOptions
      .filter((n) => n.path !== linkTarget.path)
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.path.toLowerCase().includes(q),
      )
      .slice(0, 60);
  }, [noteOptions, linkTarget, linkQuery]);

  /**
   * Nối hai note bằng prop `links` (liên kết quan hệ, KHÔNG chèn chữ vào bài).
   * Index đọc prop này để vẽ cạnh trong sơ đồ Liên kết.
   */
  const insertLink = useCallback(
    async (target: { path: string; name: string }, to: { path: string; title: string }) => {
      try {
        await flush();
        const fresh = await ipc.noteRead(target.path);
        if (!fresh) throw new Error("không đọc được ghi chú đích");

        const raw = fresh.props?.links;
        const current = Array.isArray(raw)
          ? raw
          : typeof raw === "string" && raw.trim()
            ? raw.split(",").map((part) => part.trim()).filter(Boolean)
            : [];
        const existed = current.some((item) => item.toLowerCase() === to.title.toLowerCase());
        if (!existed) {
          await ipc.noteSetProp(target.path, "links", [...current, to.title].join(", "));
        }

        setLinkTarget(null);
        setLinkQuery("");
        await ipc.indexSync();

        if (target.path === activePath) {
          const re = await ipc.noteRead(target.path);
          setDoc(re);
          baseHash.current = re?.hash ?? null;
          dirty.current = false;
          pending.current = null;
          setSaveState("idle");
          setDataVersion((v) => v + 1);
        } else {
          setActivePath(target.path);
        }
        await refreshTree();
        setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
      } catch (err) {
        setSaveError(errInfo(err).message);
        setLinkTarget(null);
      }
    },
    [flush, activePath, refreshTree],
  );

  /** Mở note trong tab: dùng tab đang trống, tab có sẵn, hoặc tạo tab mới. */
  useEffect(() => {
    if (activePath) {
      try {
        localStorage.setItem(LAST_NOTE_KEY, activePath);
      } catch {
        /* bỏ qua */
      }
    }
  }, [activePath]);

  const openNote = useCallback(
    (path: string) => {
      const tabsNow = tabsRef.current;
      const existing = tabsNow.find((tab) => tab.path === path);
      if (existing) {
        if (existing.id === activeTabRef.current && view === "doc") return;
        void flush();
        writeActiveTab(existing.id);
        setActivePath(path);
        setView("doc");
        return;
      }
      if (path === activePath && view === "doc") return;
      void flush();

      const current = tabsNow.find((tab) => tab.id === activeTabRef.current);
      if (current && current.path === null) {
        writeTabs(tabsNow.map((tab) => (tab.id === current.id ? { ...tab, path } : tab)));
      } else {
        const created: Tab = { id: newTabId(), path };
        writeTabs([...tabsNow, created]);
        writeActiveTab(created.id);
      }
      setActivePath(path);
      setView("doc");
      if (isMobilePlatform()) setSidebarOpen(false);
    },
    [activePath, view, flush],
  );

  /** Mở danh sách note của một thẻ. */
  const openTag = useCallback(async (tag: string) => {
    try {
      setTagOpen({ tag, notes: await ipc.notesByTag(tag) });
    } catch (err) {
      setSaveError(errInfo(err).message);
    }
  }, []);

  /** Tập tên note đang có — chip [[...]] không khớp sẽ hiện nét đứt. */
  const knownLinks = useMemo(() => {
    const set = new Set<string>();
    for (const note of noteOptions) {
      set.add(note.title.toLowerCase());
      set.add(note.path.toLowerCase().replace(/\.md$/, ""));
      set.add(note.path.toLowerCase());
    }
    return set;
  }, [noteOptions]);

  /** Bấm chip [[Tên note]] → mở note khớp tiêu đề hoặc đường dẫn. */
  const openWikiTarget = useCallback(
    (target: string) => {
      const key = target.trim().toLowerCase();
      const bare = key.replace(/\.md$/, "");
      const hit = noteOptions.find(
        (note) =>
          note.title.toLowerCase() === key ||
          note.path.toLowerCase() === key ||
          note.path.toLowerCase().replace(/\.md$/, "") === bare,
      );
      if (hit) {
        openNote(hit.path);
        return;
      }
      setSaveError(`Chưa có ghi chú "${target}" để mở.`);
    },
    [noteOptions, openNote],
  );

  /** Chọn tab; tab trống hiện màn "chưa chọn ghi chú". */
  const selectTab = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return;
      if (tab.id === activeTabRef.current && view === "doc") return;
      void flush();
      writeActiveTab(id);
      setActivePath(tab.path);
      setView("doc");
    },
    [view, flush],
  );

  /** Đóng tab; đóng tab đang chọn thì nhảy sang tab bên cạnh. */
  const closeTab = useCallback(
    (id: string) => {
      const tabsNow = tabsRef.current;
      const index = tabsNow.findIndex((tab) => tab.id === id);
      if (index < 0) return;

      const wasActive = activeTabRef.current === id;
      const next = tabsNow.filter((tab) => tab.id !== id);
      writeTabs(next);
      if (!wasActive) return;

      void flush();
      const neighbor = next[index] ?? next[index - 1] ?? null;
      if (neighbor) {
        writeActiveTab(neighbor.id);
        setActivePath(neighbor.path);
      } else {
        writeActiveTab(null);
        setActivePath(null);
        setDoc(null);
      }
    },
    [flush],
  );

  /** Mở tab trống (nút +). */
  const newTab = useCallback(() => {
    void flush();
    const created: Tab = { id: newTabId(), path: null };
    writeTabs([...tabsRef.current, created]);
    writeActiveTab(created.id);
    setActivePath(null);
    setDoc(null);
    setLoadError(null);
    setSaveError(null);
    setView("doc");
  }, [flush]);


  useEffect(() => {
    if (!activePath) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const d = await ipc.noteRead(activePath);
        if (cancelled) return;
        setDoc(d);
        baseHash.current = d?.hash ?? null;
        conflictRef.current = false;
        setLoadError(null);
        setSaveState("idle");
        setSaveError(null);
      } catch {
        if (cancelled) return;
        // File có thể vừa bị xoá hoặc đổi tên bên ngoài.
        setDoc(null);
        setLoadError(`Không đọc được "${activePath}". File có thể đã bị xoá hoặc đổi tên.`);
        void refreshTree();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activePath, refreshTree]);

  // Thay đổi từ bên ngoài (Notepad, Obsidian, git pull…).
  useEffect(() => {
    return onVaultChanged((paths) => {
      // File mới/xoá/đổi tên từ ngoài → cây + số note + thẻ phải cập nhật.
      void refreshTree();
      void (async () => {
        try {
          setIndexNotes((await ipc.indexStatus()).notes);
        } catch {
          /* vault đang đóng */
        }
      })();

      const current = docRef.current;
      if (!current) return;
      if (!paths.includes(current.path)) return;
      if (Date.now() - lastSaveAt.current < SELF_WRITE_GRACE_MS) return;

      if (dirty.current) {
        setSaveError(
          "File vừa bị sửa bên ngoài. Bản bạn đang gõ sẽ KHÔNG tự ghi đè — khi lưu, chọn Tải bản trên đĩa hoặc Ghi đè.",
        );
        return;
      }

      void (async () => {
        try {
          const fresh = await ipc.noteRead(current.path);
          if (fresh) {
            setDoc(fresh);
            setLoadError(null);
          }
        } catch {
          setDoc(null);
          setLoadError(`File "${current.path}" vừa bị xoá hoặc đổi tên.`);
        }
        await refreshTree();
        setIndexNotes((await ipc.indexStatus().catch(() => null))?.notes ?? null);
      })();
    });
  }, [refreshTree]);

  // Đóng app / mất focus: không để mất chữ đang chờ ghi.
  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener("beforeunload", onHide);
    window.addEventListener("blur", onHide);
    return () => {
      window.removeEventListener("beforeunload", onHide);
      window.removeEventListener("blur", onHide);
    };
  }, [flush, createNote, activePath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void flush();
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void createNote();
      } else if (mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        newTab();
      } else if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        const openTabId = activeTabRef.current;
        if (openTabId) closeTab(openTabId);
      } else if (e.key === "F2" && activePath) {
        e.preventDefault();
        const title =
          docRef.current?.title ??
          activePath.split("/").pop()?.replace(/\.md$/i, "") ??
          "";
        setRenameTarget({ path: activePath, title });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flush, createNote, newTab, closeTab, activePath]);

  const notes = useMemo(() => collectNotes(tree), [tree]);

  /**
   * Chỉ gợi ý khi đã đăng nhập (có backend), đã có ít nhất 1 note, và vault chưa
   * gắn repo nào. Không bao giờ chặn viết — chỉ là một dải thông tin bỏ qua được.
   */
  const showDeviceHint =
    Boolean(auth?.signedIn) &&
    Boolean(vault) &&
    sync !== null &&
    !sync.configured &&
    notes.length > 0 &&
    !deviceHintHidden;

  const dismissDeviceHint = useCallback(() => {
    localStorage.setItem(DEVICE_HINT_KEY, "1");
    setDeviceHintHidden(true);
  }, []);

  /** Tìm toàn văn qua FTS5 (Rust) — debounce 150ms khi gõ trong palette. */
  const handleQuery = useCallback(
    (q: string) => {
      window.clearTimeout(searchTimer.current);
      if (q.trim().length < 2) {
        setRemoteHits([]);
        return;
      }
      searchTimer.current = window.setTimeout(() => {
        void (async () => {
          try {
            const hits = await ipc.search(q);
            setRemoteHits(
              hits.slice(0, 8).map((hit) => ({
                id: `note:${hit.path}`,
                label: hit.title,
                hint: hit.snippet ? hit.snippet.slice(0, 48) : hit.path,
                group: "Kết quả trong nội dung",
                icon: <FileText size={13} aria-hidden="true" />,
                run: () => {
                  openNote(hit.path);
                  setView("doc");
                },
              })),
            );
          } catch {
            setRemoteHits([]);
          }
        })();
      }, 150);
    },
    [openNote],
  );

  const commands = useMemo<Command[]>(() => {
    const noteCmds: Command[] = notes.map((n) => ({
      id: `note:${n.path}`,
      label: n.name,
      hint: n.path.split("/").slice(-2).join("/"),
      group: "Ghi chú",
      icon: <FileText size={13} aria-hidden="true" />,
      run: () => openNote(n.path),
    }));
    const actionCmds: Command[] = [
      {
        id: "action:theme",
        label: "Đổi giao diện sáng / tối",
        hint: theme === "dark" ? "sáng" : "tối",
        group: "Lệnh",
        icon: theme === "dark" ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />,
        run: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
      },
      {
        id: "action:sidebar",
        label: "Ẩn / hiện thanh bên",
        hint: "Ctrl B",
        group: "Lệnh",
        icon: <PanelLeft size={13} aria-hidden="true" />,
        run: () => setSidebarOpen((v) => !v),
      },
      {
        id: "action:save",
        label: "Lưu ngay",
        hint: "Ctrl S",
        group: "Lệnh",
        icon: <FileText size={13} aria-hidden="true" />,
        run: () => void flush(),
      },
      {
        id: "action:views",
        label: "Table & Kanban (chưa có ở M1)",
        hint: "M3",
        group: "Lệnh",
        icon: <LayoutGrid size={13} aria-hidden="true" />,
        run: () => undefined,
      },
    ];
    return [...actionCmds, ...noteCmds];
  }, [notes, theme, openNote, flush]);

  // Ảnh trong vault: `.assets/…` → asset URL (chỉ đọc trong thư mục vault đang mở).
  const resolveAsset = useCallback(
    (rel: string) => {
      if (!vault?.root) return rel;
      const abs = `${vault.root.replace(/\\/g, "/")}/${rel}`;
      return isTauri() ? convertFileSrc(abs) : rel;
    },
    [vault?.root],
  );

  const mode = isTauri() ? "tauri" : "browser";

  /** Đổi server: nạp lại trạng thái đăng nhập theo backend mới (Rust đã xoá token cũ). */
  const handleSettingsSaved = useCallback((next: AppSettings) => {
    setSettings(next);
    void (async () => {
      try {
        setAuth(await ipc.authState());
      } catch {
        // Server mới chưa trả lời — giữ trạng thái hiện tại, không chặn UI.
      }
    })();
  }, []);

  if (auth === null) {
    return (
      <div className="auth-screen" role="status" aria-live="polite">
        <div className="auth-card">
          <span className="auth-sub">Đang kiểm tra đăng nhập…</span>
        </div>
      </div>
    );
  }

  if (auth.backendConfigured && !auth.signedIn) {
    return (
      <>
        <AuthGate
          state={auth}
          onChanged={setAuth}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      <SettingsPanel
          open={settingsOpen}
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={handleSettingsSaved}
        />
      </>
    );
  }

  return (
    <>
      <a className="skip-link" href="#main-doc">
        Bỏ qua điều hướng
      </a>
      <div className="shell" data-sidebar={sidebarOpen ? "expanded" : "collapsed"}>
        <Sidebar
          vaultName={vault?.name ?? (mode === "tauri" ? "chưa mở vault" : "coopnote-demo")}
          tree={tree}
          activePath={activePath}
          onOpenNote={openNote}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenVault={() => void openVault()}
          onCreateNote={() => void createNote()}
          onCreateChild={(path) => void createNote(path)}
          onRename={(path, title) => setRenameTarget({ path, title })}
          onDelete={(path, name, childCount) => setDeleteTarget({ path, name, childCount })}
          onInsertLink={(path, name) => setLinkTarget({ path, name })}
          onOpenTrash={() => setTrashOpen(true)}
          onDuplicate={(path) => void duplicateNote(path)}
          onImportFiles={() => void importFiles()}
          onExportVault={() => void exportVault()}
          tags={tagList}
          onOpenTag={(tag) => void openTag(tag)}
        />

        <main className="workspace" id="main-doc" aria-label="Nội dung ghi chú">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            activePath={activePath}
            view={view}
            notePaths={notePathSet}
            onSelectTab={selectTab}
            onCloseTab={closeTab}
            onNewTab={newTab}
            onShowLinks={() => setView("links")}
            onOpenSync={() => setSyncOpen(true)}
            onOpenNote={openNote}
          />
          <TopBar
            theme={theme}
            view={view}
            onChangeView={setView}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            onOpenSettings={() => setSettingsOpen(true)}
          />
          {pushNotice ? (
            <div className="callout" role="status" style={{ margin: "12px 16px 0" }}>
              <span style={{ flex: 1 }}>{pushNotice}</span>
              <button
                type="button"
                className="btn"
                style={{ height: 24, fontSize: 11.5 }}
                onClick={() => setPushNotice(null)}
              >
                Đóng
              </button>
            </div>
          ) : null}          {showDeviceHint ? (
            <div className="callout" role="status" style={{ margin: "12px 16px 0" }}>
              <span style={{ flex: 1 }}>
                Muốn mở ghi chú này trên máy khác? Gắn một repo riêng tư — ghi chú vẫn nằm trên
                máy bạn, GitHub chỉ giữ bản sao để đồng bộ.
              </span>
              <button
                type="button"
                className="btn"
                style={{ height: 26, fontSize: 12 }}
                onClick={() => setSyncOpen(true)}
              >
                Gắn repo
              </button>
              <button
                type="button"
                className="btn"
                style={{ height: 26, fontSize: 12 }}
                onClick={dismissDeviceHint}
                title="Không hiện lại gợi ý này"
              >
                Để sau
              </button>
            </div>
          ) : null}
          {mode === "tauri" && !vault ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="doc">
                <h1 style={{ fontSize: 22 }}>Chưa mở thư mục</h1>
                <p>
                  Chọn một thư mục trên máy để bắt đầu. Ghi chú nằm trong thư mục đó —
                  không tải lên server nào.
                </p>
                <button
                  type="button"
                  className="btn"
                  data-variant="primary"
                  style={{ height: 38, padding: "0 16px" }}
                  onClick={() => void openVault()}
                >
                  Mở thư mục…
                </button>
                {saveError ? (
                  <div className="callout" data-tone="danger" role="alert" style={{ marginTop: 16 }}>
                    <span>{saveError}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <DocView
                doc={doc}
                loading={loading}
                saveState={saveState}
                saveError={saveError}
                conflict={saveState === "conflict"}
                onReloadDisk={() => void reloadFromDisk()}
                onForceSave={() => void forceSave()}
                loadError={loadError}
                onChange={handleChange}
                resolveAsset={resolveAsset}
                onOpenNote={(path) => {
                  openNote(path);
                  setView("doc");
                }}
                knownLinks={knownLinks}
                onOpenWiki={openWikiTarget}
                onSetProp={(key, value) => void applyProp(key, value)}
                onRemoveProp={(key) => void applyProp(key, null)}
                onCreateNote={() => void createNote()}
              />
            </div>
          ) : view === "table" ? (
            <TableView
              reloadKey={dataVersion}
              onOpenNote={(path) => {
                openNote(path);
                setView("doc");
              }}
            />
          ) : view === "kanban" ? (
            <KanbanView
              reloadKey={dataVersion}
              onChanged={() => setDataVersion((v) => v + 1)}
              onOpenNote={(path) => {
                openNote(path);
                setView("doc");
              }}
            />
          ) : view === "links" ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <LinkTree
                rootPath={activePath}
                rootTitle={doc?.title ?? activePath?.split("/").pop()?.replace(/\.md$/i, "") ?? ""}
                onOpen={(path) => {
                  openNote(path);
                  setView("doc");
                }}
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <DocView
                doc={doc}
                loading={loading}
                saveState={saveState}
                saveError={saveError}
                conflict={saveState === "conflict"}
                onReloadDisk={() => void reloadFromDisk()}
                onForceSave={() => void forceSave()}
                loadError={loadError}
                onChange={handleChange}
                resolveAsset={resolveAsset}
                onOpenNote={(path) => {
                  openNote(path);
                  setView("doc");
                }}
                knownLinks={knownLinks}
                onOpenWiki={openWikiTarget}
                onSetProp={(key, value) => void applyProp(key, value)}
                onRemoveProp={(key) => void applyProp(key, null)}
                onCreateNote={() => void createNote()}
              />
            </div>
          )}
        </main>

        <nav className="mobile-nav" aria-label="Điều hướng nhanh">
          <button type="button" onClick={() => setSidebarOpen((v) => !v)}>
            <FileText size={18} aria-hidden="true" />
            <span>Ghi chú</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setView("links");
            }}
          >
            <Network size={18} aria-hidden="true" />
            <span>Liên kết</span>
          </button>
          <button type="button" onClick={() => setPaletteOpen(true)}>
            <Search size={18} aria-hidden="true" />
            <span>Tìm</span>
          </button>
          <button type="button" onClick={() => setMobileMenuOpen(true)}>
            <MenuIcon size={18} aria-hidden="true" />
            <span>Menu</span>
          </button>
        </nav>

        <StatusBar
          status={sync}
          noteCount={notes.length}
          indexNotes={indexNotes}
          git={git}
          committing={committing}
          canShowHistory={Boolean(activePath)}
          onEnableHistory={() => void enableHistory()}
          onCommit={() => void commitNow()}
          onOpenHistory={() => setHistoryOpen(true)}
          onOpenTeams={() => setTeamsOpen(true)}
          onOpenSync={() => setSyncOpen(true)}
          auth={auth}
          onLogout={() => {
            void (async () => {
              try {
                setAuth(await ipc.authLogout());
              } catch (err) {
                setSaveError(errInfo(err).message);
              }
            })();
          }}
        />
      </div>

      <TeamPanel
        open={teamsOpen}
        auth={auth}
        onClose={() => setTeamsOpen(false)}
        onSyncChanged={(next) => {
          setSync(next);
          setDataVersion((v) => v + 1);
        }}
      />

      {renameTarget ? (
        <div
          className="palette-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
          <div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label="Đổi tên ghi chú"
            style={{ width: 420, padding: 12 }}
          >
            <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Đổi tên ghi chú</h2>
            <input
              autoFocus
              value={renameTarget.title}
              onChange={(e) => setRenameTarget({ ...renameTarget, title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitRename();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setRenameTarget(null);
                }
              }}
              style={{
                width: "100%",
                height: 32,
                padding: "0 10px",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-sm)",
                background: "var(--bg)",
                color: "var(--fg)",
                fontSize: 12.5,
              }}
            />
            <p className="mt-2" style={{ fontSize: 11, color: "var(--muted-fg)" }}>
              Đổi tên file, thư mục con cùng tên (nếu có) và dòng tiêu đề H1.
            </p>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setRenameTarget(null)}>
                Huỷ
              </button>
              <button
                type="button"
                className="btn"
                data-variant="primary"
                onClick={() => void submitRename()}
              >
                Đổi tên
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {tagOpen ? (
        <div
          className="palette-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTagOpen(null);
          }}
        >
          <div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label={`Ghi chú có thẻ ${tagOpen.tag}`}
            style={{ width: 520, padding: 12 }}
          >
            <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
              Thẻ: {tagOpen.tag} ({tagOpen.notes.length})
            </h2>
            <div
              style={{
                maxHeight: 320,
                overflowY: "auto",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-sm)",
                padding: 4,
              }}
            >
              {tagOpen.notes.length === 0 ? (
                <div className="row" style={{ cursor: "default" }}>
                  <span style={{ fontSize: 12, color: "var(--muted-fg)" }}>Không có ghi chú.</span>
                </div>
              ) : (
                tagOpen.notes.map((note) => (
                  <button
                    key={note.path}
                    type="button"
                    className="row w-full"
                    style={{ height: 30 }}
                    onClick={() => {
                      setTagOpen(null);
                      openNote(note.path);
                    }}
                  >
                    <FileText size={13} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{note.title}</span>
                    <span
                      className="truncate"
                      style={{ marginLeft: "auto", fontSize: 10, color: "var(--muted-fg)" }}
                    >
                      {note.path}
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="mt-2 flex justify-end">
              <button type="button" className="btn" onClick={() => setTagOpen(null)}>
                Đóng
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {mobileMenuOpen ? (
        <div
          className="mobile-sheet-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          role="presentation"
        >
          <div
            className="mobile-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mobile-sheet-handle" aria-hidden="true" />
            {[
              { label: "Team & lời mời", run: () => setTeamsOpen(true) },
              { label: "Đồng bộ (Git)", run: () => setSyncOpen(true) },
              { label: "Nhập file / .zip", run: () => void importFiles() },
              { label: "Xuất vault (.zip)", run: () => void exportVault() },
              { label: "Thùng rác", run: () => setTrashOpen(true) },
              { label: "Cài đặt server", run: () => setSettingsOpen(true) },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                className="mobile-sheet-item"
                onClick={() => {
                  setMobileMenuOpen(false);
                  item.run();
                }}
              >
                {item.label}
              </button>
            ))}
            {auth?.signedIn ? (
              <button
                type="button"
                className="mobile-sheet-item"
                data-tone="danger"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void (async () => {
                    try {
                      setAuth(await ipc.authLogout());
                    } catch (err) {
                      setSaveError(errInfo(err).message);
                    }
                  })();
                }}
              >
                Đăng xuất
              </button>
            ) : null}
            <button
              type="button"
              className="mobile-sheet-item"
              data-tone="muted"
              onClick={() => setMobileMenuOpen(false)}
            >
              Đóng
            </button>
          </div>
        </div>
      ) : null}

      <TrashPanel
        open={trashOpen}
        onClose={() => setTrashOpen(false)}
        onRestored={(path) => {
          void refreshTree();
          void openNote(path);
        }}
      />

      {linkTarget ? (
        <div
          className="palette-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLinkTarget(null);
          }}
        >
          <div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label="Chèn liên kết"
            style={{ width: 520, padding: 12 }}
          >
            <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              Chèn liên kết vào "{linkTarget.name}"
            </h2>
            <p style={{ fontSize: 11, color: "var(--muted-fg)", marginBottom: 8 }}>
              Chỉ nối hai ghi chú với nhau (thuộc tính <code>links</code>), không thêm chữ vào bài.
            </p>
            <input
              autoFocus
              value={linkQuery}
              placeholder="Tìm ghi chú để liên kết…"
              onChange={(e) => setLinkQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setLinkTarget(null);
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const first = linkCandidates[0];
                  if (first) void insertLink(linkTarget, first);
                }
              }}
              style={{
                width: "100%",
                height: 32,
                padding: "0 10px",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-sm)",
                background: "var(--bg)",
                color: "var(--fg)",
                fontSize: 12.5,
              }}
            />
            <div
              style={{
                marginTop: 8,
                maxHeight: 280,
                overflowY: "auto",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-sm)",
                padding: 4,
              }}
            >
              {linkCandidates.length === 0 ? (
                <div className="row" style={{ cursor: "default", height: "auto", padding: "8px" }}>
                  <span style={{ fontSize: 12, color: "var(--muted-fg)" }}>
                    Không có ghi chú nào khớp.
                  </span>
                </div>
              ) : (
                linkCandidates.map((note) => (
                  <button
                    key={note.path}
                    type="button"
                    className="row w-full"
                    style={{ height: 30 }}
                    onClick={() => void insertLink(linkTarget, note)}
                  >
                    <FileText size={13} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{note.title}</span>
                    <span
                      className="truncate"
                      style={{ marginLeft: "auto", fontSize: 10, color: "var(--muted-fg)" }}
                    >
                      {note.path}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div
          className="palette-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label="Xoá ghi chú"
            style={{ width: 440, padding: 14 }}
          >
            <h2 style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
              Xoá "{deleteTarget.name}"?
            </h2>
            <p style={{ fontSize: 12, color: "var(--muted-fg)", lineHeight: 1.6 }}>
              File sẽ được chuyển vào thùng rác (.trash/), khôi phục được
              {deleteTarget.childCount > 0
                ? ", và " + deleteTarget.childCount + " ghi chú con bên trong cũng bị xoá theo."
                : "."}
            </p>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
                Huỷ
              </button>
              <button
                type="button"
                className="btn"
                data-variant="danger"
                onClick={() => void submitDelete()}
              >
                Xoá
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
      />

      <SyncPanel
        open={syncOpen}
        status={sync}
        onClose={() => setSyncOpen(false)}
        onChanged={(next) => {
          setSync(next);
          setDataVersion((v) => v + 1);
        }}
      />

      <HistoryPanel
        open={historyOpen}
        path={activePath}
        onClose={() => setHistoryOpen(false)}
        onRestored={() => {
          setDataVersion((v) => v + 1);
          void refreshGit();
          if (activePath) {
            void (async () => {
              try {
                const fresh = await ipc.noteRead(activePath);
                if (fresh) setDoc(fresh);
              } catch {
                /* file có thể đã bị xoá */
              }
            })();
          }
        }}
      />

      <CommandPalette
        open={paletteOpen}
        commands={commands}
        remoteResults={remoteHits}
        onQueryChange={handleQuery}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}
