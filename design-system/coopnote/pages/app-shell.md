# Override — App shell (desktop)

File này **override** `../MASTER.md` cho màn hình chính của ứng dụng (sidebar + editor + status bar).
Lý do tồn tại: MASTER được sinh từ query hướng "knowledge base / documentation" nên trả về pattern
*FAQ/Documentation Landing* và font *Atkinson Hyperlegible* — không khớp với một công cụ soạn thảo
dành cho developer.

## Giữ nguyên từ MASTER

- Style: **Minimalism / Swiss** — đường kẻ 1px, không đổ bóng (trừ popover/palette), grid rõ ràng.
- Palette: Slate `#475569` / `#64748B`, accent link blue `#2563EB`, background `#F8FAFC`, border `#E2E8F0`.
- Density: 6/10 → thang khoảng cách 4/8/12/16/24/32/48.
- Motion: subtle, 150–250ms, easing `cubic-bezier(0.2, 0, 0, 1)`, tôn trọng `prefers-reduced-motion`.

## Override

| Mục | MASTER | Dùng cho app shell | Nguồn |
|---|---|---|---|
| Typography | Atkinson Hyperlegible | **IBM Plex Sans** (UI) + **JetBrains Mono** (dữ liệu, path, số liệu, code) | `--domain typography` → pairing "Developer Mono" |
| Pattern | FAQ/Documentation landing | **App shell**: sidebar 272px · workspace · status bar 30px | Không áp dụng landing pattern cho app |
| Font size gốc | 16px | 14px UI, 12–13px metadata, 11px status bar (mono) | Mật độ công cụ chuyên nghiệp |

## Layout

```
┌──────────────┬─────────────────────────────┐
│ sidebar 272  │ top bar 48                  │
│              ├─────────────────────────────┤
│ workspace    │ editor (max-width 720)      │
│ switcher     │                             │
│ search       ├─────────────────────────────┤
│ tree         │                             │
└──────────────┴─────────────────────────────┘
│ status bar 30px — full width                │
└─────────────────────────────────────────────┘
```

- Sidebar thu gọn được (`Ctrl B`), transition 200ms.
- Editor max-width 720px, padding 40/32/120 để dòng không quá dài (65–75 ký tự).
- Status bar dùng mono 11px: nơi duy nhất chứa số liệu trạng thái.

## Interaction

- `Ctrl K` mở command palette (role=dialog, listbox, arrow keys, Enter, Esc).
- Focus ring 2px accent, offset 2px — không bao giờ `outline: none`.
- Hover chỉ đổi background 9–10% muted; không đổi layout.
- Icon: Lucide, size 13–15, luôn `aria-hidden` khi đi kèm nhãn text.

## Anti-patterns (không dùng)

- Emoji làm icon.
- Đổ bóng lớn cho card/sidebar (chỉ palette được dùng shadow).
- Gradient, glow, glassmorphism.
- Icon-only button không có `aria-label`.
- Màu nhấn thứ hai ngoài link blue (trạng thái dùng amber/green/red theo ngữ nghĩa, không trang trí).
- Animation lặp vô hạn ngoài spinner trạng thái đồng bộ.

## Ghi chú Phase 0

**Font self-hosted, không dùng CDN.** Import qua package `@fontsource/ibm-plex-sans` và
`@fontsource/jetbrains-mono` (đã gồm subset `vietnamese` + `latin-ext`). Lý do: app desktop phải
chạy offline; khi thử Google Fonts CDN, dấu tiếng Việt rơi về Times New Roman vì subset
`vietnamese` không tải được. CSP cũng đã siết lại chỉ còn `'self'`.

Chưa có editor thật (TipTap vào M1). Chế độ "Nguồn" hiển thị markdown gốc để đối chiếu — đây là
tiền đề cho tính năng **source mode** ở ADR-010 (file ngoài dialect không bị editor ghi đè).
