# Graph Report - coopnote  (2026-11-29)

## Corpus Check
- 185 files · ~113,847 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 6 file(s) not represented in the graph (top: (none) 3, .log 1, .icns 1)

## Summary
- 1566 nodes · 3388 edges · 75 communities (67 shown, 8 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 41 edges (avg confidence: 0.82)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Vault & Markdown Dialect
- Auth API Client
- Team Panel & Mocks
- Search Index & Backlinks
- Git Remote Transport
- Git Repository Core
- App Shell & Navigation
- Windows Build Workflow
- IPC Commands & DTOs
- Backend Env & JWT
- Auth Store & Keyring
- GitHub App Client
- Markdown Engine (comrak)
- Note & Asset Commands
- Android Build Workflow
- Frontend Dependencies
- Ops Scripts (Backup/Dev)
- Error Types
- SQLite Wrapper
- Lite Markdown & Trash UI
- Auth Email Delivery
- Asset Storage & Hashing
- Tiptap Dependencies
- Tauri Configuration
- File Watcher
- Document View & Outline
- Backend Dependencies
- Settings & Account Routes
- Auth Gate UI
- Frontend TS Config
- App State & Secrets
- Auth Commands
- Server Bootstrap & Pruning
- Password Hashing
- Sync Commands & Status
- Fixtures CI Job
- UI Runtime Dependencies
- Tauri Command Surface
- Local Smoke Tests
- Google Login Tests
- Backend TS Config
- Push Events (SSE)
- GitHub App Setup Script
- Icon Generation Script
- Settings & Sync Panels
- GitHub API Tests
- Settings & Machine ID
- Team API Tests
- Markdown Bench & Converters
- Settings URL Parsing
- GitHub App Config Script
- Google OAuth Backend
- Markdown HTML Bridge
- Backend NPM Scripts
- CI Workflow
- Link Tree View
- Frontend Entry & Fonts
- CI Job Defaults
- Backend Node CI Env
- Frontend NPM Scripts
- Sidebar Tree UI
- DB Migrations
- Auth Route Tests
- Rust CI Matrix
- CI Triggers
- Tauri Capabilities
- Chaos Test Job
- Frontend CI Job
- Workspace Crates
- GFM Plugin
- GFM Strikethrough
- GFM Tables
- GFM Task Items

## God Nodes (most connected - your core abstractions)
1. `AppState` - 98 edges
2. `AuthApi` - 41 edges
3. `Vault` - 39 edges
4. `AppError` - 35 edges
5. `parse()` - 31 edges
6. `App()` - 31 edges
7. `Index` - 26 edges
8. `GitRepo` - 24 edges
9. `api_and_access()` - 24 edges
10. `nowSec()` - 22 edges

## Surprising Connections (you probably didn't know these)
- `vault_tree()` --calls--> `tree_from_paths()`  [INFERRED]
  src-tauri/src/commands/mod.rs → src-tauri/core/src/vault/mod.rs
- `Env` --references--> `Db`  [EXTRACTED]
  backend/src/env.ts → backend/src/db/types.ts
- `deliver()` --calls--> `nowSec()`  [EXTRACTED]
  backend/src/lib/email.ts → backend/src/env.ts
- `appJwt()` --calls--> `nowSec()`  [EXTRACTED]
  backend/src/lib/github.ts → backend/src/env.ts
- `createSession()` --calls--> `nowSec()`  [EXTRACTED]
  backend/src/routes/auth.ts → backend/src/env.ts

## Import Cycles
- None detected.

## Communities (75 total, 8 thin omitted)

### Community 0 - "Vault & Markdown Dialect"
Cohesion: 0.05
Nodes (64): canonical(), canonical_is_idempotent_and_normalizes_newlines(), canonical_strips_bom(), display_title(), handles_missing_frontmatter(), handles_unclosed_frontmatter_as_body(), normalize_value(), parse() (+56 more)

### Community 1 - "Auth API Client"
Cohesion: 0.06
Nodes (33): AcceptInviteResult, AuthApi, AuthUser, connection_refused_is_network_error(), DeviceInfo, DevicesResult, InvitesResult, InviteUser (+25 more)

### Community 2 - "Team Panel & Mocks"
Cohesion: 0.06
Nodes (64): ADR-0010, docs, MOCK_COMMITS, MOCK_TEAMS, mockAcceptInvite, mockAssetSave(), mockAuthDevices(), mockAuthState() (+56 more)

### Community 3 - "Search Index & Backlinks"
Cohesion: 0.10
Nodes (28): Backlink, backlinks_are_resolved_by_title(), build_match_query(), by_status_groups_notes(), extract_prop_links(), extract_wiki_links(), Index, NoteMeta (+20 more)

### Community 4 - "Git Remote Transport"
Cohesion: 0.10
Nodes (20): abort_merge_restores_local_version(), callbacks(), check_remote_only_fetches_refs(), conflict_detected_resolved_ours_then_push(), ConflictInfo, divergent_changes_merge_without_conflict(), fast_forward_when_no_local_changes(), Fixture (+12 more)

### Community 5 - "Git Repository Core"
Cohesion: 0.09
Nodes (25): collect_lock_files(), commit_500_files_is_fast(), commit_returns_none_when_nothing_changed(), CommitInfo, DEFAULT_EMAIL, DEFAULT_NAME, detects_enclosing_repo(), existing_repo_is_not_reinitialized() (+17 more)

### Community 6 - "App Shell & Navigation"
Cohesion: 0.08
Nodes (34): ADR-0016, lucide-react, @tauri-apps/api, @tauri-apps/plugin-dialog, App(), collectNotes(), readTheme(), Theme (+26 more)

### Community 7 - "Windows Build Workflow"
Cohesion: 0.05
Nodes (44): name, runs-on, steps, strategy, concurrency, cancel-in-progress, group, label (+36 more)

### Community 8 - "IPC Commands & DTOs"
Cohesion: 0.07
Nodes (22): Page, SearchHitRow, SyncStats, backlinks(), ChangedEvent, index_rebuild(), index_report(), index_sync() (+14 more)

### Community 9 - "Backend Env & JWT"
Cohesion: 0.10
Nodes (25): AppEnv, nowSec(), signInstallState(), signUserInstallState(), isPublicId(), AccessClaims, key(), signAccessToken() (+17 more)

### Community 10 - "Auth Store & Keyring"
Cohesion: 0.09
Nodes (11): AuthStatus, current_status(), KEYRING_SERVICE, REFRESH_KEY, TOKEN_KEY, FileStore, KeyringStore, MemoryStore (+3 more)

### Community 11 - "GitHub App Client"
Cohesion: 0.12
Nodes (29): appJwt(), CreatedRepo, createRepo(), findInstallationRepo(), getInstallation(), getRepo(), githubFetch(), hmacSha256Hex() (+21 more)

### Community 12 - "Markdown Engine (comrak)"
Cohesion: 0.12
Nodes (23): brackets_are_not_escaped(), canonical_body(), canonical_body_once(), canonical_document(), canonical_is_idempotent_for_fixtures(), canonical_keeps_task_list_markers(), canonical_preserves_text_content(), collect_gaps() (+15 more)

### Community 13 - "Note & Asset Commands"
Cohesion: 0.11
Nodes (23): asset_find(), asset_save(), git_commit(), git_file_at(), git_file_history(), git_init(), git_integrity(), git_log() (+15 more)

### Community 14 - "Android Build Workflow"
Cohesion: 0.07
Nodes (28): name, runs-on, steps, concurrency, cancel-in-progress, group, CI, jobs (+20 more)

### Community 15 - "Frontend Dependencies"
Cohesion: 0.10
Nodes (25): devDependencies, tailwindcss@^4.0.0, @tailwindcss/vite@^4.0.0, @tauri-apps/cli@^2.0.0, @types/node@^26.6.6, @types/react@^19.0.0, @types/react-dom@^19.0.0, @types/turndown@^5.0.6 (+17 more)

### Community 16 - "Ops Scripts (Backup/Dev)"
Cohesion: 0.09
Nodes (19): db, source, stamp, target, targetDir, all, db, dbPath (+11 more)

### Community 17 - "Error Types"
Cohesion: 0.09
Nodes (17): network_error(), AppError, Auth, Conflict, Database, InvalidInput, InvalidPath, Io (+9 more)

### Community 18 - "SQLite Wrapper"
Cohesion: 0.13
Nodes (8): OpenedDatabase, SqliteDb, SqliteStatement, SqlValue, toSqlValue(), Db, DbMeta, DbStatement

### Community 19 - "Lite Markdown & Trash UI"
Cohesion: 0.10
Nodes (18): react, MarkdownLite(), renderInline(), formatTime(), Props, TrashPanel(), Card(), Column() (+10 more)

### Community 20 - "Auth Email Delivery"
Cohesion: 0.13
Nodes (21): intVar(), AuthMailKind, bodyFor(), deliver(), sendAuthMail(), sendInviteMail(), SUBJECTS, base64url() (+13 more)

### Community 21 - "Asset Storage & Hashing"
Cohesion: 0.17
Nodes (19): base64_roundtrip(), detect_image(), detects_webp_and_jpeg_by_magic(), different_content_gets_different_name(), hex(), MAX_INGEST_BYTES, PNG, rejects_over_limit_before_writing() (+11 more)

### Community 22 - "Tiptap Dependencies"
Cohesion: 0.10
Nodes (19): @tiptap/extension-link@^3.35.0, @tiptap/react@^3.35.0, @tiptap/starter-kit@^3.35.0, @tiptap/extension-link, @tiptap/react, @tiptap/starter-kit, Editor, EditorHandle (+11 more)

### Community 23 - "Tauri Configuration"
Cohesion: 0.08
Nodes (23): app, security, windows, enable, scope, build, beforeBuildCommand, beforeDevCommand (+15 more)

### Community 24 - "File Watcher"
Cohesion: 0.15
Nodes (9): DEBOUNCE, detects_new_markdown_file(), ignores_non_markdown_and_hidden(), rel_to_root(), relevant(), resolves_event_path_when_root_is_symlink(), to_rel(), VaultWatcher (+1 more)

### Community 25 - "Document View & Outline"
Cohesion: 0.12
Nodes (17): DocView(), jumpToHeading(), Heading, parseHeadings(), Props, SaveBadge(), SaveState, ADR-0010 (+9 more)

### Community 26 - "Backend Dependencies"
Cohesion: 0.12
Nodes (20): dependencies, hash-wasm@^4.13.0, hono@^4.13.22, @hono/node-server@^2.1.11, jose@^6.2.18, devDependencies, esbuild@^0.28.2, @types/node@^24.0.0 (+12 more)

### Community 27 - "Settings & Account Routes"
Cohesion: 0.16
Nodes (17): api_and_access(), invite_cancel(), invite_decline(), me_invites(), settings_get(), settings_set_api_url(), sync_personal_setup(), team_create() (+9 more)

### Community 28 - "Auth Gate UI"
Cohesion: 0.14
Nodes (18): AuthGate(), run(), submit(), Mode, Props, SUBTITLES, TITLES, LABELS (+10 more)

### Community 29 - "Frontend TS Config"
Cohesion: 0.09
Nodes (21): compilerOptions, allowImportingTsExtensions, baseUrl, isolatedModules, jsx, lib, module, moduleResolution (+13 more)

### Community 31 - "Auth Commands"
Cohesion: 0.24
Nodes (15): auth_check_backend(), auth_devices(), auth_dto(), auth_forgot(), auth_login(), auth_logout(), auth_me(), auth_register() (+7 more)

### Community 32 - "Server Bootstrap & Pruning"
Cohesion: 0.13
Nodes (13): pruneExpired(), scheduled(), dbPath, env, environment, hostname, migration, migrationsDir (+5 more)

### Community 33 - "Password Hashing"
Cohesion: 0.19
Nodes (13): burnPasswordTime(), hashPassword(), hasPassword(), NO_PASSWORD_HASH, PARAMS, verifyPassword(), clientIp(), parseDisplayName() (+5 more)

### Community 34 - "Sync Commands & Status"
Cohesion: 0.25
Nodes (17): build_sync_status(), maybe_repo_token(), read_sync_config(), sync_abort(), sync_bind(), sync_bind_personal(), sync_check(), sync_finish_merge() (+9 more)

### Community 35 - "Fixtures CI Job"
Cohesion: 0.19
Nodes (18): steps, steps, steps, name, runs-on, steps, fixtures, steps (+10 more)

### Community 36 - "UI Runtime Dependencies"
Cohesion: 0.12
Nodes (17): dependencies, @dnd-kit/core@^6.3.1, lucide-react@^0.460.0, react@^19.0.0, @tanstack/react-virtual@^3.14.28, @tauri-apps/api@^2.0.0, @tauri-apps/plugin-dialog@^2.8.4, @tauri-apps/plugin-fs@^2.7.1 (+9 more)

### Community 37 - "Tauri Command Surface"
Cohesion: 0.17
Nodes (13): current_or_refreshed_access(), index_db_path(), index_status(), IndexStatus, refresh_access_token(), sync_events_start(), vault_export_bundle(), vault_export_zip() (+5 more)

### Community 38 - "Local Smoke Tests"
Cohesion: 0.21
Nodes (15): API, DB_PATH, detail, devCode(), die(), expectStatus(), inboxBody, login() (+7 more)

### Community 39 - "Google Login Tests"
Cohesion: 0.18
Nodes (11): app, googleLogin(), idToken(), post(), publicJwk, stubGoogle(), env, opened (+3 more)

### Community 40 - "Backend TS Config"
Cohesion: 0.13
Nodes (14): compilerOptions, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch, noImplicitOverride, noUncheckedIndexedAccess (+6 more)

### Community 41 - "Push Events (SSE)"
Cohesion: 0.23
Nodes (12): parseAccountId(), parseMachineId(), publishPush(), PushEvent, resetSubscribers(), subscribe(), Subscriber, subscriberCount() (+4 more)

### Community 42 - "GitHub App Setup Script"
Cohesion: 0.14
Nodes (8): args, HOME_URL, manifest, NAME, PORT, server, state, WEBHOOK

### Community 43 - "Icon Generation Script"
Cohesion: 0.15
Nodes (10): ACCENT, chunk(), crc32(), crcTable, ihdr, OUT, png, px (+2 more)

### Community 44 - "Settings & Sync Panels"
Cohesion: 0.18
Nodes (10): Props, SettingsPanel(), save(), SOURCE_TEXT, SyncPanel(), run(), TeamPanel(), run() (+2 more)

### Community 45 - "GitHub API Tests"
Cohesion: 0.23
Nodes (7): addMember(), createTeam(), get(), post(), Session, signup(), tokenFromMail()

### Community 46 - "Settings & Machine ID"
Cohesion: 0.24
Nodes (7): broken_file_is_treated_as_empty(), machine_id_is_stable_and_valid(), new_machine_id(), Settings, settings_round_trip(), SettingsStore, SettingsView

### Community 47 - "Team API Tests"
Cohesion: 0.32
Nodes (11): get(), call(), createTeam(), get(), invite(), inviteAndAccept(), post(), remove() (+3 more)

### Community 48 - "Markdown Bench & Converters"
Cohesion: 0.17
Nodes (9): marked@^18.3.0, turndown@^7.2.5, turndown-plugin-gfm@^1.0.2, marked, turndown, turndown-plugin-gfm, sizes, turndown (+1 more)

### Community 49 - "Settings URL Parsing"
Cohesion: 0.27
Nodes (10): accepts_ipv6_with_port(), accepts_plain_and_https(), keeps_path_for_reverse_proxy(), MACHINE_ID_ALPHABET, MAX_URL_LEN, rejects_bad_port_and_spaces(), rejects_other_schemes_and_empty(), rejects_userinfo_and_query() (+2 more)

### Community 50 - "GitHub App Config Script"
Cohesion: 0.20
Nodes (10): api(), appJwt(), args, dryRun, fail(), hookUrl, meta, ADR-0024 (+2 more)

### Community 51 - "Google OAuth Backend"
Cohesion: 0.24
Nodes (8): Env, Vars, exchangeGoogleCode(), GoogleAuthError, GoogleCodeInput, GoogleIdentity, googleJwks(), ISSUERS

### Community 52 - "Markdown HTML Bridge"
Cohesion: 0.31
Nodes (10): CALLOUT_TONES, convertTaskItem(), decorateCallouts(), decorateEmbeds(), decorateWikiLinks(), isKnownTarget(), isVaultRelative(), mdToHtml() (+2 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.20
Nodes (10): scripts, backup, build:node, dev:code, prestart, serve, smoke, start (+2 more)

### Community 54 - "CI Workflow"
Cohesion: 0.22
Nodes (8): concurrency, cancel-in-progress, group, env, CARGO_TERM_COLOR, RUST_BACKTRACE, jobs, name

### Community 55 - "Link Tree View"
Cohesion: 0.25
Nodes (8): clsx@^2.1.1, clsx, ChildLink, Direction, LinkTree(), LinkTreeProps, TreeNode(), TreeNodeProps

### Community 56 - "Frontend Entry & Fonts"
Cohesion: 0.22
Nodes (7): @fontsource/ibm-plex-sans@^5.3.0, @fontsource/jetbrains-mono@^5.3.0, react-dom@^19.0.0, @fontsource/ibm-plex-sans, @fontsource/jetbrains-mono, react-dom, el

### Community 57 - "CI Job Defaults"
Cohesion: 0.25
Nodes (8): defaults, name, defaults, runs-on, run, backend, working-directory, defaults

### Community 58 - "Backend Node CI Env"
Cohesion: 0.25
Nodes (8): env, name, runs-on, AUTH_SECRET, COOPNOTE_DB, ENVIRONMENT, PORT, backend-node

### Community 59 - "Frontend NPM Scripts"
Cohesion: 0.25
Nodes (8): scripts, build, dev, icon, preview, tauri, typecheck, vault:gen10k

### Community 60 - "Sidebar Tree UI"
Cohesion: 0.43
Nodes (7): countNotes(), Sidebar(), renderNodes(), toggle(), SidebarProps, TagCount, TreeNode

### Community 61 - "DB Migrations"
Cohesion: 0.38
Nodes (4): applyMigrations(), openSqlite(), freshDb(), MIGRATIONS

### Community 62 - "Auth Route Tests"
Cohesion: 0.43
Nodes (5): lastMailToken(), login(), post(), registerAndVerify(), Tokens

### Community 63 - "Rust CI Matrix"
Cohesion: 0.29
Nodes (7): rust, os, name, runs-on, strategy, fail-fast, matrix

### Community 64 - "CI Triggers"
Cohesion: 0.29
Nodes (7): on, pull_request, push, workflow_dispatch, paths-ignore, branches, paths-ignore

### Community 65 - "Tauri Capabilities"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 66 - "Chaos Test Job"
Cohesion: 0.40
Nodes (5): defaults, if, name, runs-on, chaos

### Community 67 - "Frontend CI Job"
Cohesion: 0.50
Nodes (4): name, runs-on, steps, frontend

## Knowledge Gaps
- **27 isolated node(s):** `ADR-0022`, `ADR-0024`, `coopnote`, `coopnote-core`, `NoVault` (+22 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 498 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What connects `ADR-0022`, `ADR-0024`, `coopnote` to the rest of the system?**
  _27 weakly-connected nodes found - possible missing edges._
- **Should `Vault & Markdown Dialect` be split into smaller, more focused modules?**
  _Cohesion score 0.051446321102698506 - nodes in this community are weakly interconnected._
- **Should `Auth API Client` be split into smaller, more focused modules?**
  _Cohesion score 0.057813911472448055 - nodes in this community are weakly interconnected._
- **Should `Team Panel & Mocks` be split into smaller, more focused modules?**
  _Cohesion score 0.0636523266022827 - nodes in this community are weakly interconnected._
- **Should `Search Index & Backlinks` be split into smaller, more focused modules?**
  _Cohesion score 0.0957372466806429 - nodes in this community are weakly interconnected._
- **Should `Git Remote Transport` be split into smaller, more focused modules?**
  _Cohesion score 0.09725490196078432 - nodes in this community are weakly interconnected._
- **Should `Git Repository Core` be split into smaller, more focused modules?**
  _Cohesion score 0.08979591836734693 - nodes in this community are weakly interconnected._