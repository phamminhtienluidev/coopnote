---
id: 01JC8Q7K3M9X2V
title: Thiết kế API thanh toán
status: doing
assignee: [pham]
due: 2026-11-30
tags: [api, spec]
---

## Bối cảnh

Cần endpoint tạo giao dịch **idempotent** để client retry an toàn.

- Mọi request kèm `Idempotency-Key` (UUID v4)
- Khoá lưu tối đa 24 giờ
- Trả cùng `transaction_id` cho mọi lần retry trùng khoá

## Thiết kế

```text
POST /v1/payments
Idempotency-Key: 8f14e45f-ceea-467a-9fda-9b8e2f6c1a3d
```

## Câu hỏi mở

> Dùng cùng khoá cho hoàn tiền, hay tách namespace riêng?
