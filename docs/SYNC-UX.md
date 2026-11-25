# Đồng bộ cho member không có GitHub — đánh giá ảnh hưởng người dùng

Ngày: 2026-11-25 · Trạng thái: **thiết kế đã chốt, M7 chưa implement**

Tài liệu này ghi lại **cái gì ảnh hưởng tới người dùng** khi member push qua token của GitHub App
thay vì tài khoản GitHub của chính họ — để sau này không tự lừa mình rằng "không cần GitHub" là
miễn phí.

## Luồng

```
Member sửa note → commit local (M5)
  → POST /repos/:id/token (kèm session coopnote)
  → backend kiểm membership, mint installation token: 1 repo, contents:write, ≤ 1h
  → Rust core (libgit2) push bằng https://x-access-token:<token>@github.com/owner/repo.git
  → GitHub ghi nhận actor = coopnote-app[bot], author commit = member
```

## Ảnh hưởng theo vai

### Member (không có GitHub)

| Điểm | Mức | Trạng thái |
|---|---|---|
| Không cần tài khoản GitHub / SSH / PAT | ✅ lợi chính | đã có |
| Không thấy repo/branch/token | ✅ | M7 phải giữ |
| Phải có tài khoản coopnote | Trung bình | đã có |
| **Conflict khi sửa cùng note** | **Cao** — không có UI thì phải mở terminal | **chưa (M7)** |
| Token hết hạn giữa phiên | Thấp nếu tự mint lại, cao nếu hiện lỗi kỹ thuật | chưa (M7) |
| Mất mạng | note vẫn lưu local; push chờ | một phần (M5) |
| Bị xoá khỏi team | token cũ sống ≤ 1h | cần thông báo rõ (M7) |

### Owner

| Điểm | Mức | Trạng thái |
|---|---|---|
| Tạo App + cài App | Thấp, 1 lần | xong |
| **Tạo repo mỗi team** | Trung bình: 1 click web (GitHub chặn App tạo repo user) | UI đang làm |
| GitHub hiện actor là bot | Trung bình: audit GitHub không nói ai push | không sửa được |
| Gỡ App → team dừng sync | Trung bình: note local an toàn | webhook đã xử lý |
| Owner bị khoá account GitHub | **Cao**: cả team mất sync | không tránh được |
| Không dùng phân quyền từng người của GitHub | Trung bình | quyền nằm ở coopnote |

### Team / bảo mật

| Điểm | Mức | Ghi chú |
|---|---|---|
| Branch protection / required signed commits | **Cao nếu cần** | App token có thể bị chặn → **không tương thích** |
| Audit trail | Trung bình | commit author không được GitHub verify; log mint token chưa có |
| Member bị compromise | Trung bình | chỉ 1 repo, ≤ 1h |
| Backend down | **Cao** | không mint token mới → không push; note local an toàn |
| GitHub down | Cao | mọi phương án dùng GitHub đều vậy |

## So với lựa chọn khác

| Cách | Member cần GitHub | Ma sát | Rủi ro |
|---|---|---|---|
| **Token App (chọn)** | Không | owner 1 click/team | bot actor; kỵ branch protection |
| Mỗi member có GitHub + SSH | Có | cao | loại người không có GitHub |
| PAT mỗi member | Có | cao | token rộng, sống lâu |
| Backend proxy git | Không | thấp | backend phải giữ/luân chuyển nội dung note → trái nguyên tắc |

## 3 rủi ro phải xử lý trước khi gọi là "dùng được"

1. **Conflict UI (M7)** — nếu không có, member buộc phải dùng terminal; lợi ích lớn nhất biến mất.
2. **Thông báo lỗi bằng tiếng người** — không hiện `401`/`token_reuse`/`not_found` trần. Cần:
   *"Phiên đồng bộ hết hạn, đang làm mới…"*, *"Bạn không còn trong team này"*, *"Chủ team đã gỡ GitHub"*.
3. **Owner là single point** — tài liệu vận hành phải ghi: chuyển owner GitHub trước khi owner rời.

## Không thể xoá bỏ (ghi để không hứa sai)

- GitHub audit log luôn ghi **bot**, không ghi member.
- Không tương thích **branch protection** và **required signed commits**.
- Owner phải **tạo repo 1 lần** trên user account (giới hạn GitHub, xem `docs/M6b.md`).

## Gate đề xuất

M7 (clone/pull/push + 3-pane conflict + trạng thái lỗi) là **gate bắt buộc** của tính năng team.
Thứ tự: **UI M6b → M7 → M6c**.
