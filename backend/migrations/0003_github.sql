-- 0003_github.sql — GitHub App installation + repo của team (M6b).
-- Backend KHÔNG lưu nội dung note; chỉ lưu con trỏ tới repo.

CREATE TABLE github_installations (
  installation_id TEXT PRIMARY KEY,
  account_login TEXT NOT NULL,
  account_type TEXT NOT NULL,
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);
CREATE INDEX idx_installations_team ON github_installations(team_id);

CREATE TABLE repos (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  default_branch TEXT NOT NULL DEFAULT 'main',
  created_at INTEGER NOT NULL,
  disconnected_at INTEGER
);
-- Mỗi team chỉ có 1 repo đang hoạt động.
CREATE UNIQUE INDEX idx_repos_team_active ON repos(team_id) WHERE disconnected_at IS NULL;
