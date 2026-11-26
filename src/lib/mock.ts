import type {
  AcceptInviteResult,
  AssetSaved,
  AppSettings,
  AuthDevice,
  MyInvite,
  PersonalRepoSetup,
  RepoInfo,
  RepoSetup,
  TeamDetail,
  TeamSummary,
  AuthState,
  Backlink,
  OutLink,
  CommitInfo,
  GitStatus,
  IndexStatus, NoteDoc, NoteUpdate, SaveResult, SearchHit, SyncConflict, SyncStatus, TablePage, TreeNode } from "./types";

/**
 * Dữ liệu giả cho Phase 0 — chỉ dùng khi chạy `npm run dev` trong browser
 * (không có Tauri). Khi có IPC thật, file này không tham gia render nữa.
 */

const now = Date.UTC(2026, 10, 24, 9, 30);

const tree: TreeNode[] = [
  {
    id: "f-notes",
    name: "notes",
    kind: "folder",
    path: "notes",
    children: [
      { id: "n-readme", name: "Bắt đầu", kind: "note", path: "notes/bat-dau.md" },
      { id: "n-arch", name: "Kiến trúc", kind: "note", path: "notes/kien-truc.md" },
      { id: "n-sync", name: "Đồng bộ Git", kind: "note", path: "notes/dong-bo-git.md" },
    ],
  },
  {
    id: "f-proj",
    name: "projects",
    kind: "folder",
    path: "projects",
    children: [
      { id: "n-api", name: "Thiết kế API thanh toán", kind: "note", path: "projects/api-thanh-toan.md" },
      { id: "n-ui", name: "Design system", kind: "note", path: "projects/design-system.md" },
      { id: "n-bang", name: "Bảng dữ liệu", kind: "note", path: "projects/bang.md" },
    ],
  },
  {
    id: "f-tpl",
    name: "templates",
    kind: "folder",
    path: "templates",
    children: [{ id: "n-tpl", name: "Daily note", kind: "note", path: "templates/daily.md" }],
  },
];

type MockDoc = Omit<NoteDoc, "frontmatter" | "lossless" | "editorGaps"> & { editorGaps?: string[] };
const rawDocs: Record<string, MockDoc> = {
  "n-api": {
    id: "01JC8Q7K3M9X2P",
    path: "projects/api-thanh-toan.md",
    title: "Thiết kế API thanh toán",
    props: {
      status: "doing",
      assignee: ["pham"],
      due: "2026-11-30",
      tags: ["api", "spec"],
    },
    updatedAt: now,
    body: `## Bối cảnh

Cần một endpoint tạo giao dịch **idempotent** để client có thể retry an toàn khi mạng chập chờn.

- Mọi request phải kèm \`Idempotency-Key\` (UUID v4)
- Khoá được lưu tối đa 24 giờ
- Trả về cùng một \`transaction_id\` cho mọi lần retry trùng khoá

## Thiết kế

\`\`\`text
POST /v1/payments
Idempotency-Key: 8f14e45f-ceea-467a-9fda-9b8e2f6c1a3d

{ "amount": 250000, "currency": "VND" }
\`\`\`

## Câu hỏi mở

> Có nên dùng cùng khoá cho hoàn tiền, hay tách namespace riêng?
`,
  },
  "n-readme": {
    id: "01JC8Q7K3M9X2Q",
    path: "notes/bat-dau.md",
    title: "Bắt đầu",
    props: { status: "done", tags: ["guide"] },
    updatedAt: now - 86_400_000,
    body: `## Ba bước để có một vault

- Tạo thư mục trên máy, hoặc mở thư mục đã có
- Viết ghi chú bằng Markdown thuần
- Bật đồng bộ Git nếu muốn chia sẻ với đồng đội

Vault của bạn là **một thư mục bình thường**. Không có database độc quyền, không có lock-in.
`,
  },
  "n-arch": {
    id: "01JC8Q7K3M9X2R",
    path: "notes/kien-truc.md",
    title: "Kiến trúc",
    props: { status: "doing", tags: ["arch"] },
    updatedAt: now - 3_600_000,
    body: `## Nguyên tắc

Markdown là nguồn sự thật duy nhất. Index chỉ là bản dẫn xuất, xoá đi vẫn dựng lại được.

- Rust xử lý I/O, Git, index, tìm kiếm
- UI chỉ hiển thị và thu nhận ý định

Xem thêm [[Thiết kế API thanh toán]] để hiểu luồng dữ liệu.
- Không có thao tác nào tự động ghi đè dữ liệu
`,
  },
  "n-sync": {
    id: "01JC8Q7K3M9X2S",
    path: "notes/dong-bo-git.md",
    title: "Đồng bộ Git",
    props: { status: "todo", tags: ["git", "sync"] },
    updatedAt: now - 7_200_000,
    body: `## Mô hình

Mỗi ghi chú là một file, nên hai người sửa hai ghi chú khác nhau không bao giờ xung đột.

\`\`\`text
gõ phím → autosave 800ms → commit 20s → push
mỗi 10s: fetch → fast-forward nếu có thể
\`\`\`
`,
  },
  "n-ui": {
    id: "01JC8Q7K3M9X2T",
    path: "projects/design-system.md",
    title: "Design system",
    props: { status: "done", tags: ["design"] },
    updatedAt: now - 120_000,
    body: `## Hướng thẩm mỹ

Minimalism / Swiss: nhiều khoảng trắng, đường kẻ 1px, không đổ bóng trừ popover.

- Chữ UI: IBM Plex Sans
- Số liệu và mã: JetBrains Mono
- Màu nhấn duy nhất: xanh link
`,
  },
  "n-bang": {
    id: "01JC8Q7K3M9X2W",
    path: "projects/bang.md",
    title: "Bảng dữ liệu",
    props: { status: "doing" },
    updatedAt: now - 60_000,
    editorGaps: ["table"],
    body: `| Trạng thái | Ý nghĩa |
|---|---|
| todo | Chưa làm |
| doing | Đang làm |
| done | Xong |
`,
  },
  "n-tpl": {
    id: "01JC8Q7K3M9X2U",
    path: "templates/daily.md",
    title: "Daily note",
    props: { status: "todo", tags: ["template"] },
    updatedAt: now - 172_800_000,
    body: `## Việc hôm nay

- [ ] 
- [ ] 

## Ghi chú

`,
  },
};

/** Mock không có frontmatter thô cũng không kiểm tra dialect → mặc định hợp lệ. */
const docs: Record<string, NoteDoc> = Object.fromEntries(
  Object.entries(rawDocs).map(([key, value]) => [key, { frontmatter: null, lossless: true, editorGaps: [], ...value }]),
);

export function mockSave(path: string, note: NoteUpdate): Promise<SaveResult> {
  const doc = Object.values(rawDocs).find((d) => d.path === path);
  if (doc) doc.body = note.body;
  return Promise.resolve({ mtime: Date.now(), hash: "mock" });
}

export function mockVaultTree(): TreeNode[] {
  return tree;
}

export function mockNote(path: string): NoteDoc | null {
  const found = Object.values(docs).find((d) => d.path === path);
  return found ?? null;
}

export function mockSearch(q: string): SearchHit[] {
  const query = q.trim().toLowerCase();
  if (!query) return [];
  return Object.values(docs)
    .filter((d) => d.title.toLowerCase().includes(query) || d.body.toLowerCase().includes(query))
    .map((d) => ({
      id: d.id,
      path: d.path,
      title: d.title,
      snippet: d.body.split("\n").find((l) => l.toLowerCase().includes(query)) ?? "",
    }));
}

// --- Git giả lập cho browser dev ---
let mockGitChanged = 2;

export function mockGitStatus(): GitStatus {
  return {
    isRepo: true,
    changed: mockGitChanged,
    untracked: 0,
    branch: "main",
    head: "c1b451b",
    enclosingRepo: null,
  };
}

export function mockCommit(): Promise<string | null> {
  const had = mockGitChanged > 0;
  mockGitChanged = 0;
  return Promise.resolve(had ? "mock-commit-id" : null);
}

const MOCK_COMMITS: CommitInfo[] = [
  { id: "aaa111", summary: "cập nhật 2 file", time: Math.floor(Date.now() / 1000) - 3600, author: "coopnote" },
  { id: "bbb222", summary: "thêm phần bối cảnh", time: Math.floor(Date.now() / 1000) - 86400, author: "coopnote" },
];

export function mockFileHistory(_path: string): CommitInfo[] {
  return MOCK_COMMITS;
}

export function mockFileAt(path: string, commit: string): string {
  const doc = Object.values(rawDocs).find((d) => d.path === path);
  const base = doc?.body ?? "";
  return `<!-- bản ${commit} -->\n\n${base}`;
}

export function mockNoteLinks(path: string): OutLink[] {
  const doc = Object.values(rawDocs).find((d) => d.path === path);
  if (!doc) return [];
  const out: OutLink[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  for (const m of doc.body.matchAll(re)) {
    const raw = m[1]?.trim() ?? "";
    if (!raw || out.some((o) => o.raw === raw)) continue;
    const target = Object.values(rawDocs).find(
      (d) => d.title.toLowerCase() === raw.toLowerCase() || d.path.toLowerCase() === raw.toLowerCase(),
    );
    out.push(target ? { raw, path: target.path, title: target.title } : { raw, path: null, title: null });
  }
  return out;
}

export function mockBacklinks(path: string): Backlink[] {
  const target = Object.values(rawDocs).find((d) => d.path === path);
  if (!target) return [];
  return Object.values(rawDocs)
    .filter((d) => d.path !== path)
    .filter((d) => {
      const lower = d.body.toLowerCase();
      return (
        lower.includes(`[[${target.title.toLowerCase()}]]`) ||
        d.body.includes(`[[${target.title}]]`)
      );
    })
    .map((d) => ({ id: d.id, path: d.path, title: d.title }));
}

export function mockTablePage(opts: {
  status?: string | null;
  offset?: number;
  limit?: number;
  sort?: "title" | "updated";
}): TablePage {
  const all = Object.values(rawDocs)
    .map((d) => ({
      id: d.id,
      path: d.path,
      title: d.title,
      status: (d.props.status as string | undefined) ?? null,
      props: Object.fromEntries(
        Object.entries(d.props).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v]),
      ),
    }))
    .filter((r) => !opts.status || r.status === opts.status)
    .sort((a, b) => (opts.sort === "updated" ? 0 : a.title.localeCompare(b.title, "vi")));

  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? 100;
  return { total: all.length, rows: all.slice(offset, offset + limit) };
}

export function mockSetProp(path: string, key: string, value: string): Promise<SaveResult> {
  const doc = Object.values(rawDocs).find((d) => d.path === path);
  if (doc) doc.props = { ...doc.props, [key]: value };
  return Promise.resolve({ mtime: Date.now(), hash: "mock" });
}

export function mockRemoveProp(path: string, key: string): Promise<SaveResult> {
  const doc = Object.values(rawDocs).find((d) => d.path === path);
  if (doc) {
    const next = { ...doc.props };
    delete next[key];
    doc.props = next;
  }
  return Promise.resolve({ mtime: Date.now(), hash: "mock" });
}

export const mockIndexStatus: IndexStatus = {
  notes: 7,
  dbPath: "%APPDATA%/coopnote/vaults/mock/index.sqlite",
  ready: true,
};

export const mockSyncStatus: SyncStatus = {
  state: "local",
  message: "chưa cấu hình remote",
  ahead: 0,
  behind: 0,
  configured: false,
  mergeInProgress: false,
  conflicts: [],
};

export function mockSyncConflicts(): SyncConflict[] {
  return [];
}
// --- Auth giả lập cho browser dev: backend chưa cấu hình → app chạy local ---
export function mockAuthState(): AuthState {
  return {
    backendConfigured: false,
    signedIn: false,
    needsVerification: false,
  };
}

export function mockAuthDevices(): AuthDevice[] {
  return [];
}
// --- Team giả lập cho browser dev ---
const MOCK_TEAMS: TeamSummary[] = [
  {
    id: "team-demo",
    name: "Nhóm demo",
    ownerId: "u-demo",
    role: "owner",
    createdAt: Math.floor(Date.now() / 1000),
  },
];

export function mockTeams(): TeamSummary[] {
  return MOCK_TEAMS;
}

export function mockTeamCreate(name: string): TeamSummary {
  const team: TeamSummary = {
    id: `team-${Date.now()}`,
    name,
    ownerId: "u-demo",
    role: "owner",
    createdAt: Math.floor(Date.now() / 1000),
  };
  MOCK_TEAMS.push(team);
  return team;
}

export function mockTeamDetail(teamId: string): TeamDetail {
  const team = MOCK_TEAMS.find((t) => t.id === teamId) ?? MOCK_TEAMS[0]!;
  return {
    ...team,
    members: [
      { userId: "u-demo", email: "demo@coopnote.app", displayName: "Bạn", role: "owner" },
      { userId: "u-2", email: "an@example.com", displayName: "An", role: "editor" },
    ],
  };
}

export function mockMyInvites(): MyInvite[] {
  return [
    {
      id: "invite-demo",
      teamId: "team-demo",
      teamName: "Nhóm demo",
      role: "editor",
      expiresAt: Date.now() / 1000 + 7 * 24 * 3600,
      createdAt: Date.now() / 1000,
      invitedBy: { publicId: "demo0001", displayName: "Chủ nhóm" },
    },
  ];
}

export const mockAcceptInvite: AcceptInviteResult = { teamId: "team-demo", role: "editor" };
// --- Ảnh (M8) ---
export function mockAssetSave(): AssetSaved {
  return {
    rel: ".assets/2026/11/mock.png",
    abs: "/mock/vault/.assets/2026/11/mock.png",
    deduped: true,
    bytes: 1024,
    kind: "png",
  };
}
// --- Repo GitHub (M6b) ---
export function mockRepoInfo(): RepoInfo {
  return { id: "repo-demo", fullName: "demo/coopnote-nhom-demo", defaultBranch: "main" };
}

export function mockRepoSetup(): RepoSetup {
  return {
    role: "owner",
    githubConnected: true,
    accountLogin: "demo",
    accountType: "User",
    installUrl: null,
    repo: mockRepoInfo(),
    suggestedName: "coopnote-nhom-demo-demo01",
    createUrl: "https://github.com/new?name=coopnote-nhom-demo-demo01&visibility=private",
  };
}
export function mockPersonalRepoSetup(): PersonalRepoSetup {
  return {
    githubConnected: false,
    accountLogin: null,
    accountType: null,
    installUrl: "https://github.com/apps/coopnote-app/installations/new?state=demo",
    repo: null,
    suggestedName: "coopnote-notes-demo0001",
    createUrl: "https://github.com/new?name=coopnote-notes-demo0001&visibility=private",
  };
}
export function mockSettings(url: string | null = null): AppSettings {
  return {
    apiUrl: url,
    source: url ? "file" : "none",
    envOverride: false,
  };
}
export function mockCreateNote(title = "Ghi chú mới"): NoteDoc {
  return {
    id: `mock-${Date.now()}`,
    path: "ghi-chu-moi.md",
    title,
    props: {},
    body: `# ${title}\n\n`,
    frontmatter: null,
    lossless: true,
    editorGaps: [],
    updatedAt: Date.now(),
    hash: "mock-hash",
  };
}