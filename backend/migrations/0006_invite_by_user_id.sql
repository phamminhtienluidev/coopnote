-- 0006_invite_by_user_id.sql — mời bằng ID tài khoản, thông báo trong app.
--
-- Bỏ email khỏi luồng mời: mỗi tài khoản có `public_id` ngắn, không đoán được;
-- owner mời bằng ID đó, người được mời thấy thông báo khi đăng nhập.
--
-- Bảng `invites` không bị bảng nào tham chiếu → rebuild an toàn
-- (khác `users`: rebuild sẽ cascade xoá sessions — xem 0005).
-- Lời mời cũ gắn email nên KHÔNG map được sang user id → bỏ, chấp nhận mất.

ALTER TABLE users ADD COLUMN public_id TEXT;
UPDATE users SET public_id = lower(hex(randomblob(5))) WHERE public_id IS NULL;
CREATE UNIQUE INDEX idx_users_public_id ON users(public_id);

CREATE TABLE invites_new (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  invitee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  invited_by TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  declined_at INTEGER,
  created_at INTEGER NOT NULL
);

DROP TABLE invites;
ALTER TABLE invites_new RENAME TO invites;

-- Chỉ một lời mời đang chờ cho mỗi (team, người). Đã từ chối thì mời lại được.
CREATE UNIQUE INDEX idx_invites_pending
  ON invites(team_id, invitee_id)
  WHERE accepted_at IS NULL AND declined_at IS NULL;
CREATE INDEX idx_invites_invitee ON invites(invitee_id);
