import { nowSec, type Env } from "../env";
import { newId } from "./ids";

export type AuthMailKind = "verify" | "reset";

const SUBJECTS: Record<AuthMailKind, string> = {
  verify: "Xác nhận email coopnote",
  reset: "Đặt lại mật khẩu coopnote",
};

function bodyFor(kind: AuthMailKind, token: string): string {
  return kind === "verify"
    ? `Mã xác nhận của bạn: ${token}\n\nMã hết hạn sau 24 giờ.`
    : `Mã đặt lại mật khẩu: ${token}\n\nMã hết hạn sau 60 phút. Nếu không phải bạn yêu cầu, bỏ qua email này.`;
}

/**
 * Gửi email qua webhook JSON trung lập `{to, subject, text}`.
 * Provider cụ thể (Resend/Postmark/MailChannels) chốt ở B5 → chỉ cần adapter
 * phía webhook, không phải sửa server.
 *
 * Ở môi trường không phải production, email được ghi vào bảng `dev_emails`
 * để test và dev đọc token.
 */
export async function sendAuthMail(
  env: Env,
  kind: AuthMailKind,
  to: string,
  token: string,
): Promise<void> {
  const subject = SUBJECTS[kind];
  const text = bodyFor(kind, token);

  if (env.ENVIRONMENT === "production") {
    if (!env.EMAIL_WEBHOOK_URL) {
      // Không nuốt lỗi: production mà không gửi được email thì verify/reset vô dụng.
      throw new Error("EMAIL_WEBHOOK_URL chưa cấu hình");
    }
    const res = await fetch(env.EMAIL_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(env.EMAIL_WEBHOOK_TOKEN
          ? { authorization: `Bearer ${env.EMAIL_WEBHOOK_TOKEN}` }
          : {}),
      },
      body: JSON.stringify({ to, subject, text }),
    });
    if (!res.ok) {
      throw new Error(`gửi email thất bại: HTTP ${res.status}`);
    }
    return;
  }

  await env.DB.prepare(
    "INSERT INTO dev_emails (id, to_email, subject, body, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(newId(), to, subject, text, nowSec())
    .run();
}
