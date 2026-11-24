# Override — Auth screens (M5.5)

Áp dụng cho: Đăng nhập · Đăng ký · Verify email · Quên / Đặt lại mật khẩu · Quản lý thiết bị.
Kế thừa token của `../MASTER.md`; phần dưới chỉ bổ sung cái riêng cho màn xác thực.

## Nguyên tắc

1. **Một việc mỗi màn.** Không gộp đăng nhập + đăng ký vào một form "thông minh".
2. **Không chặn nội dung.** Đăng nhập là cửa vào, nhưng không được dùng modal chặn ngang khi
   đang gõ (chỉ chặn ở lần mở app / khi tạo team).
3. **Nói rõ dữ liệu đi đâu.** Dưới nút đăng ký: "Ghi chú lưu trên máy bạn. Chỉ khi tạo team
   mới cần kết nối GitHub."

## Layout

- Cửa sổ auth dùng **cột đơn 380px**, căn giữa dọc, `padding 32px`, nền `--bg`.
- Không sidebar, không top bar, không status bar ở màn auth.
- Logo 32px + tên `coopnote` + dòng mô tả 1 câu (13px, `--muted-fg`).
- Chiều cao mỗi field 40px (dễ bấm hơn 32px của toolbar), nhãn **phía trên** field (không
  dùng placeholder làm nhãn).

## Trạng thái bắt buộc

| Trạng thái | Yêu cầu |
|---|---|
| Đang gửi | Nút disable + spinner, **giữ nguyên nội dung đã nhập** |
| Lỗi field | Viền `--destructive` + thông báo ngay dưới field, `aria-describedby` |
| Lỗi chung | Banner trên form, không dùng alert() |
| Thành công | Chuyển màn + thông báo `role="status"` (verify, reset) |
| Quên mật khẩu | Luôn hiện "Nếu email tồn tại, chúng tôi đã gửi hướng dẫn" — không tiết lộ email có tồn tại |

## Mật khẩu

- Hiện/ẩn bằng icon mắt có `aria-label` rõ ràng.
- Hiển thị yêu cầu tối thiểu **trước** khi user gõ, không phải sau khi sai.
- Không chặn paste. Không giới hạn ký tự đặc biệt.
- `autocomplete="current-password"` / `"new-password"` đúng chuẩn.

## Accessibility

- `autofocus` vào field đầu tiên.
- Enter submit; `Tab` theo thứ tự nhãn → field → nút.
- Không tự đổi focus khi có lỗi (tránh nhảy).
- Toàn bộ màn dùng được chỉ bằng bàn phím.

## Anti-patterns

- Nút "Đăng nhập bằng Google" khi backend chưa hỗ trợ (không hiển thị tính năng chưa có).
- Màn "chọn workspace" giả khi user chưa có team.
- Hiện mã lỗi kỹ thuật (`500`, `ECONNREFUSED`) cho user; chỉ hiện câu người đọc hiểu + nút thử lại.
