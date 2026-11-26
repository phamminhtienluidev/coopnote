-- 0004_personal_repo.sql — repo cá nhân (M6c) + tách installation khỏi team.
--
-- Lý do: một installation thuộc về ACCOUNT, có thể phục vụ nhiều team và repo cá nhân.
-- Trước đây `github_installations.team_id` là 1-1 → team sau ghi đè team trước.

CREATE TABLE github_installations_new (
  installation_id TEXT PRIMARY KEY,
  account_login TEXT NOT NULL,
  account_type TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);

INSERT INTO github_installations_new (installation_id, account_login, account_type, created_at, removed_at)
SELECT installation_id, account_login, account_type, created_at, removed_at FROM github_installations;

CREATE TABLE installation_links (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  CHECK ((team_id IS NULL) <> (user_id IS NULL))
);

INSERT INTO installation_links (id, installation_id, team_id, user_id, created_at)
SELECT lower(hex(randomblob(16))), installation_id, team_id, NULL, created_at
FROM github_installations
WHERE team_id IS NOT NULL;

DROP TABLE github_installations;
ALTER TABLE github_installations_new RENAME TO github_installations;
CREATE UNIQUE INDEX idx_links_team ON installation_links(installation_id, team_id)
  WHERE team_id IS NOT NULL;
CREATE UNIQUE INDEX idx_links_user ON installation_links(installation_id, user_id)
  WHERE user_id IS NOT NULL;

-- repos: cho phép thuộc team HOẶC user (repo cá nhân), không bao giờ cả hai.
CREATE TABLE repos_new (
  id TEXT PRIMARY KEY,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  default_branch TEXT NOT NULL DEFAULT 'main',
  created_at INTEGER NOT NULL,
  disconnected_at INTEGER,
  CHECK ((team_id IS NULL) <> (user_id IS NULL))
);

INSERT INTO repos_new (id, team_id, user_id, installation_id, full_name, default_branch, created_at, disconnected_at)
SELECT id, team_id, NULL, installation_id, full_name, default_branch, created_at, disconnected_at FROM repos;

DROP TABLE repos;
ALTER TABLE repos_new RENAME TO repos;

CREATE UNIQUE INDEX idx_repos_team_active ON repos(team_id)
  WHERE disconnected_at IS NULL AND team_id IS NOT NULL;
CREATE UNIQUE INDEX idx_repos_user_active ON repos(user_id)
  WHERE disconnected_at IS NULL AND user_id IS NOT NULL;
