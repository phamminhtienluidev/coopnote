# Đăng nhập bằng Google (báo cáo)

Ngày: 2026-11-26 · Trạng thái: **server xong + 8 test; client/UI chưa làm**

Quyết định: **giữ cả hai đường** — Google và email + mật khẩu. Google *thêm vào*,
không thay thế, nên không có người dùng nào bị khoá ngoài.

## Luồng (khi làm xong client)

```
1. App sinh nonce + PKCE verifier/challenge, mở trình duyệt hệ thống:
   accounts.google.com/o/oauth2/v2/auth?client_id=…&redirect_uri=http://127.0.0.1:<cổng>/cb
     &response_type=code&scope=openid email profile&state=…&nonce=…&code_challenge=…
2. App chạy HTTP listener tạm trên loopback, nhận `code`, đóng listener.
3. App → POST /auth/google { code, codeVerifier, redirectUri, nonce }
4. Server đổi code lấy id_token (client_secret ở ENV server, KHÔNG nhúng vào app).
5. Server verify id_token: chữ ký qua JWKS Google, iss, aud, exp, nonce.
6. Server tạo/liên kết user rồi cấp access + refresh token NHƯ ĐĂNG NHẬP THƯỜNG.
```

Google chỉ chứng minh danh tính. JWT, session, refresh rotate, revoke, team, invite,
GitHub App, sync **không đổi**.

## Đã làm (server)

| File | Nội dung |
|---|---|
| `migrations/0005_google.sql` | `users.google_sub` + unique index. **Chỉ ALTER**, không rebuild bảng |
| `src/lib/google-auth.ts` | `exchangeGoogleCode()`: đổi code, verify id_token (jose + JWKS), kiểm nonce |
| `src/routes/auth.ts` | `POST /auth/google`, rate limit 60/15 phút/IP |
| `src/lib/password.ts` | `NO_PASSWORD_HASH = "!google"`, `hasPassword()` |
| `test/google.test.ts` | 8 test, stub Google bằng khoá RSA local |

### Vì sao không rebuild bảng `users`

`sessions`, `auth_tokens`, `memberships`, `repos`, `installation_links` đều
`REFERENCES users(id) ON DELETE CASCADE`. Thử thật: `DROP TABLE users` trong transaction
làm **sessions 1 → 0**. Nên tài khoản chỉ-Google dùng `password_hash = '!google'`
(không thể là PHC hợp lệ → verify luôn thất bại, và vẫn burn thời gian như một lần
verify thật để không lộ loại tài khoản qua timing).

Đã test đường nâng cấp trên DB có sẵn dữ liệu: chỉ `0005` chạy, **users 2 / sessions 2 /
memberships 2 giữ nguyên**.

## Quy tắc liên kết tài khoản (bảo mật)

| Trường hợp khi Google trả email X | Xử lý |
|---|---|
| Chưa có user nào dùng X | Tạo user mới, `email_verified_at = now` |
| Có user X **đã xác nhận** email | Gắn `google_sub`, **giữ mật khẩu cũ** |
| Có user X **chưa xác nhận** | Gắn `google_sub`, **xoá mật khẩu cũ** (Google đã chứng minh quyền sở hữu email → chặn kẻ đăng ký trước để chiếm) |
| Google trả `email_verified = false` | **403**, không tạo user |
| `nonce` / `aud` / `iss` sai | **401** |

## Biến môi trường

| Biến | Ý nghĩa |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth client (loại **Desktop app**) |
| `GOOGLE_CLIENT_SECRET` | Chỉ nằm ở server. Với desktop client đây không phải bí mật thật, nhưng không nhúng vào app |
| `EMAIL_WEBHOOK_URL` / `_TOKEN` | Vẫn cần nếu muốn gửi mail thật (xác nhận email, lời mời) |

Thiếu `GOOGLE_CLIENT_ID/SECRET` → `/auth/google` trả `400 google_not_configured`,
các đường khác chạy bình thường.

## Email: free tier đủ dùng

| Dịch vụ | Free | Cần gì để gửi cho người khác |
|---|---|---|
| **Resend** | 3.000/tháng, **100/ngày**, free forever | Domain đã verify (chưa có domain thì chỉ gửi được về email chủ tài khoản) |
| **Brevo** | **300/ngày**, free forever | Domain + tài khoản được duyệt; mail free có chữ "Sent with Brevo" |

Hiện `src/lib/email.ts` chỉ có 2 chế độ: dev (ghi `dev_emails`) và webhook JSON.
Muốn dùng trực tiếp Resend/Brevo cần thêm adapter (~50 dòng + test) hoặc dựng webhook relay.

## Còn lại

| # | Việc |
|---|---|
| 1 | Client Rust: PKCE + mở trình duyệt + loopback listener + gọi `/auth/google` |
| 2 | UI: nút **Đăng nhập bằng Google** trong `AuthGate` |
| 3 | ✅ `GET /me/invites` + accept/decline (mời bằng ID tài khoản — xem `docs/M6a.md`) |
| 4 | Adapter email Resend/Brevo (chỉ còn cần cho xác nhận email / đặt lại mật khẩu; lời mời KHÔNG dùng email) |
| 5 | Tạo Google OAuth client + đặt 2 biến môi trường (việc của người triển khai) |
