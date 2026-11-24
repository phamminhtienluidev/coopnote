#!/usr/bin/env node
/**
 * Sinh fixtures/vault-small — bộ dữ liệu test cho Phase 0 và các mốc sau.
 * Idempotent: chạy lại nhiều lần cho cùng kết quả.
 *
 * Mục tiêu: phủ hết các case biên mà test của M1–M4 sẽ dùng.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const vault = resolve(process.argv[2] ?? join(root, "fixtures", "vault-small"));

const files = {
  // --- Case thường ---
  "notes/bat-dau.md": `---
id: 01JC8Q7K3M9X2P
title: Bắt đầu
status: done
tags: [guide]
---

## Ba bước để có một vault

- Tạo thư mục trên máy, hoặc mở thư mục đã có
- Viết ghi chú bằng Markdown thuần
- Bật đồng bộ Git nếu muốn chia sẻ với đồng đội

Vault của bạn là **một thư mục bình thường**.
`,

  "notes/kien-truc.md": `---
id: 01JC8Q7K3M9X2R
title: Kiến trúc
status: doing
assignee: [pham]
due: 2026-11-30
tags: [arch, rust]
---

## Nguyên tắc

Markdown là nguồn sự thật duy nhất.

> Index chỉ là bản dẫn xuất, xoá đi vẫn dựng lại được.

- Rust xử lý I/O, Git, index, tìm kiếm
- UI chỉ hiển thị và thu nhận ý định
`,

  "notes/dong-bo-git.md": `---
status: todo
tags: [git, sync]
---

## Mô hình

Mỗi ghi chú là một file, nên hai người sửa hai ghi chú khác nhau không bao giờ xung đột.
`,

  // --- Case biên ---
  "notes/no-frontmatter.md": `# Ghi chú không có frontmatter

File này phải vẫn mở được và vẫn hiện trong danh sách.
`,

  "notes/broken-yaml.md": `---
status: doing
tags: [api, spec
assignee: "pham
---

Frontmatter hỏng. Không được làm sập index của cả vault.
`,

  "notes/missing-id.md": `---
title: Thiếu id
status: doing
---

M2 sẽ sinh ULID và ghi lại đúng một lần.
`,

  "notes/status-case.md": `---
status: Doing
tags: [normalize]
---

Giá trị "Doing" phải chuẩn hoá về "doing" để không tạo hai cột Kanban.
`,

  "notes/title-vs-heading.md": `---
title: Tiêu đề trong frontmatter
---

# Tiêu đề trong body thắng

Quy ước: heading H1 được ưu tiên hơn \`title\` trong frontmatter.
`,

  "notes/duong-dan-tieng-viet.md": `---
status: doing
tags: [unicode]
---

Tên file có dấu, khoảng trắng và ký tự ngoài ASCII: đường dẫn phải được giữ nguyên.
`,

  "notes/emoji-🚀-va-khoang-trang.md": `---
status: todo
---

Tên file chứa emoji và dấu cách.
`,

  "notes/crlf.md": "---\r\nstatus: doing\r\n---\r\n\r\nDòng 1\r\nDòng 2\r\n",

  "notes/khong-newline-cuoi.md": `# Không có newline ở cuối file
Đây là case canonical() phải xử lý.`,

  "notes/code-fence.md": `# Code fence

\`\`\`rust
fn main() {
    println!("xin chào");
}
\`\`\`

\`\`\`text
plain text block
\`\`\`
`,

  "notes/ngoai-dialect.md": `---
status: todo
---

<div class="legacy-embed">HTML thô từ tool cũ</div>

Footnote lạ[^1] mà editor chưa hỗ trợ.

[^1]: Ghi chú cuối trang.
`,

  "notes/link-source.md": `---
status: doing
---

Trỏ tới [[link-target]] và [[ghi-chu-khong-ton-tai]].
`,

  "notes/link-target.md": `---
status: done
---

Đích của một backlink. Xem lại [[link-source]].
`,

  "notes/danh-sach-long.md": `# Danh sách lồng nhau

- Cấp 1
  - Cấp 2
    - Cấp 3
- Cấp 1b

1. Một
2. Hai
3. Ba
`,

  "notes/bang.md": `# Bảng GFM

| Trạng thái | Ý nghĩa |
|---|---|
| todo | Chưa làm |
| doing | Đang làm |
| done | Xong |
`,

  // --- Cây lồng nhau ---
  "notes/nested/a.md": `---\nstatus: todo\n---\n\n# Nested A\n`,
  "notes/nested/deep/b.md": `---\nstatus: doing\n---\n\n# Nested B\n`,

  // --- Thư mục dự án ---
  "projects/api-thanh-toan.md": `---
id: 01JC8Q7K3M9X2V
title: Thiết kế API thanh toán
status: doing
assignee: [pham]
due: 2026-11-30
tags: [api, spec]
---

## Bối cảnh

Cần endpoint tạo giao dịch **idempotent** để client retry an toàn.

- Mọi request kèm \`Idempotency-Key\` (UUID v4)
- Khoá lưu tối đa 24 giờ
- Trả cùng \`transaction_id\` cho mọi lần retry trùng khoá

## Thiết kế

\`\`\`text
POST /v1/payments
Idempotency-Key: 8f14e45f-ceea-467a-9fda-9b8e2f6c1a3d
\`\`\`

## Câu hỏi mở

> Dùng cùng khoá cho hoàn tiền, hay tách namespace riêng?
`,

  "projects/design-system.md": `---
status: done
tags: [design]
---

## Hướng thẩm mỹ

Minimalism / Swiss: nhiều khoảng trắng, đường kẻ 1px.

- IBM Plex Sans cho UI
- JetBrains Mono cho dữ liệu
- Một màu nhấn duy nhất: xanh link
`,

  // --- Template ---
  "templates/daily.md": `---
status: todo
tags: [template]
---

## Việc hôm nay

- [ ] 
- [ ] 

## Ghi chú

`,

  // --- Asset ---
  ".assets/2026/11/so-do.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120">
  <rect width="320" height="120" fill="#f8fafc"/>
  <rect x="16" y="40" width="80" height="40" rx="6" fill="#e2e8f0" stroke="#475569"/>
  <rect x="120" y="40" width="80" height="40" rx="6" fill="#e2e8f0" stroke="#475569"/>
  <rect x="224" y="40" width="80" height="40" rx="6" fill="#dbeafe" stroke="#2563eb"/>
  <text x="56" y="65" font-family="monospace" font-size="11" text-anchor="middle" fill="#1e293b">.md</text>
  <text x="160" y="65" font-family="monospace" font-size="11" text-anchor="middle" fill="#1e293b">index</text>
  <text x="264" y="65" font-family="monospace" font-size="11" text-anchor="middle" fill="#1e293b">views</text>
</svg>
`,

  // --- Phải bị bỏ qua khi quét ---
  ".git/config": "[core]\n\trepositoryformatversion = 0\n",
  ".git/HEAD": "ref: refs/heads/main\n",
  ".obsidian/app.json": '{ "legacyEditor": false }\n',
  "node_modules/pkg/readme.md": "# Không được index\n",
  "notes/hidden/.hidden.md": "# Dot-file, không index\n",
  ".gitignore": "node_modules/\n.obsidian/\n",
};

let count = 0;
for (const [rel, content] of Object.entries(files)) {
  const abs = join(vault, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
  count += 1;
}

const indexed = Object.keys(files).filter(
  (p) => p.endsWith(".md") && !p.startsWith(".") && !p.includes("node_modules") && !p.includes("/."),
).length;

console.log(`✔ fixtures: ${count} file → ${vault}`);
console.log(`  trong đó ${indexed} file .md phải được index (còn lại là case bị bỏ qua)`);
