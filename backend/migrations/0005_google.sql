-- 0005_google.sql — thêm đăng nhập Google (KHÔNG thay email/mật khẩu).
--
-- Vì sao chỉ ALTER, không rebuild bảng `users`:
-- `sessions`, `auth_tokens`, `memberships`, `repos`, `installation_links` đều có
-- `REFERENCES users(id) ON DELETE CASCADE`. DROP TABLE users sẽ **xoá sạch phiên và
-- thành viên team** (đã thử: sessions từ 1 → 0). Nên chỉ thêm cột.
--
-- Tài khoản chỉ đăng nhập Google dùng `password_hash = '!google'` — không thể là
-- PHC string hợp lệ, nên verify mật khẩu luôn thất bại (xem lib/password.ts).

ALTER TABLE users ADD COLUMN google_sub TEXT;

-- Mỗi tài khoản Google chỉ gắn với đúng một user.
CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub)
  WHERE google_sub IS NOT NULL;
