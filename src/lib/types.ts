export interface VaultInfo {
  root: string;
  name: string;
  noteCount: number;
  isGitRepo: boolean;
}

export type NodeKind = "folder" | "note";

export interface TreeNode {
  id: string;
  name: string;
  kind: NodeKind;
  path: string;
  children?: TreeNode[];
}

export type PropValue = string | string[];

export interface NoteDoc {
  id: string;
  path: string;
  title: string;
  props: Record<string, PropValue>;
  /** Markdown gốc của body (chưa gồm frontmatter). */
  body: string;
  /** Khối frontmatter thô (kể cả `---`), giữ nguyên để ghi lại không mất định dạng. */
  frontmatter: string | null;
  /** false → file ngoài dialect, phải mở ở chế độ Nguồn (ADR-010). */
  lossless: boolean;
  /** Cấu trúc editor chưa biểu diễn được: 	able · image · html · ootnote · heading>3. */
  editorGaps: string[];
  updatedAt: number;
  /** Hash nội dung lúc đọc — gửi lại khi lưu để phát hiện file bị sửa bên ngoài. */
  hash?: string;
}

/** Editor gửi HTML (rẻ) — chỉ chuyển sang markdown một lần khi thực sự lưu. */
export type EditorChange = { kind: "html"; value: string } | { kind: "md"; value: string };

export interface TableRow {
  id: string;
  path: string;
  title: string;
  status: string | null;
  props: Record<string, string>;
}

export interface TablePage {
  total: number;
  rows: TableRow[];
}

export interface AssetSaved {
  rel: string;
  abs: string;
  deduped: boolean;
  bytes: number;
  kind: string;
}

export interface AuthUser {
  id: string;
  /** ID công khai để người khác mời vào team. */
  publicId?: string | null;
  email: string;
  displayName: string | null;
  verified: boolean;
  createdAt: number;
}

export interface AuthState {
  backendConfigured: boolean;
  baseUrl?: string;
  signedIn: boolean;
  needsVerification: boolean;
  user?: AuthUser;
}

/** Cấu hình toàn app, không thuộc vault. */
export interface AppSettings {
  apiUrl: string | null;
  /** `env` = COOPNOTE_API_URL · `file` = lưu trong app · `none` = chưa kết nối */
  source: "env" | "file" | "none";
  envOverride: boolean;
}

export interface AuthDevice {
  id: string;
  deviceName: string | null;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
  current: boolean;
}

export type TeamRole = "owner" | "editor" | "viewer";

export interface TeamSummary {
  id: string;
  name: string;
  ownerId: string;
  role: TeamRole;
  createdAt: number;
}

export interface TeamMember {
  userId: string;
  publicId?: string | null;
  email: string;
  displayName: string | null;
  role: TeamRole;
}

export interface TeamDetail extends TeamSummary {
  members: TeamMember[];
}

export interface RepoInfo {
  id: string;
  fullName: string;
  defaultBranch: string;
}

export interface PersonalRepoSetup {
  githubConnected: boolean;
  accountLogin: string | null;
  accountType: string | null;
  installUrl: string | null;
  repo: RepoInfo | null;
  suggestedName: string;
  createUrl: string;
}

export interface RepoSetup {
  role: TeamRole;
  githubConnected: boolean;
  accountLogin: string | null;
  accountType: string | null;
  installUrl: string | null;
  repo: RepoInfo | null;
  suggestedName: string;
  createUrl: string;
}

export interface PendingInvite {
  id: string;
  publicId: string | null;
  displayName: string | null;
  role: TeamRole;
  expiresAt: number;
  createdAt: number;
}

export interface InviteUser {
  publicId: string | null;
  displayName: string | null;
}

/** Lời mời đang chờ cho chính mình — hiện trong tài khoản, không qua email. */
export interface MyInvite {
  id: string;
  teamId: string;
  teamName: string;
  role: TeamRole;
  expiresAt: number;
  createdAt: number;
  invitedBy: InviteUser;
}

export interface UserLookup {
  publicId: string | null;
  displayName: string | null;
}

export interface AcceptInviteResult {
  teamId: string;
  role: TeamRole;
}

export interface GitStatus {
  isRepo: boolean;
  changed: number;
  untracked: number;
  branch: string | null;
  head: string | null;
  enclosingRepo: string | null;
}

export interface CommitInfo {
  id: string;
  summary: string;
  time: number;
  author: string;
}

export interface Backlink {
  id: string;
  path: string;
  title: string;
}

/** Một `[[...]]` ghi trong note; `path = null` → link gãy (chưa có note). */
export interface OutLink {
  raw: string;
  path: string | null;
  title: string | null;
}

export interface IndexStatus {
  notes: number;
  dbPath: string;
  ready: boolean;
}

export interface NoteUpdate {
  frontmatter: string | null;
  body: string;
  /**
   * Hash của bản đã đọc. Có → Rust từ chối ghi nếu file đã bị sửa bên ngoài
   * (lỗi `conflict`). Bỏ trống = ghi đè có ý thức.
   */
  baseHash?: string | null;
}

export interface SaveResult {
  mtime: number;
  hash: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface TrashEntry {
  id: string;
  path: string;
  deletedAt: number;
  children: number;
}

export interface DeleteResult {
  path: string;
  removedChildren: number;
}

export type SyncState = "local" | "syncing" | "synced" | "incoming" | "error" | "conflict";

export interface SyncConflict {
  path: string;
  ours: string;
  theirs: string;
  base: string | null;
}

export interface SyncStatus {
  state: SyncState;
  message: string;
  remote?: string;
  incoming?: number;
  ahead: number;
  behind: number;
  configured: boolean;
  mergeInProgress: boolean;
  conflicts: SyncConflict[];
  teamId?: string;
  /** Lần cuối thực sự kiểm tra remote (giây epoch). Không có = chưa kiểm tra. */
  lastCheckedAt?: number;
}

export interface SearchHit {
  id: string;
  path: string;
  title: string;
  snippet: string;
}
