import { nowSec, type Env } from "../env";
import { newId } from "./ids";

export type AuthMailKind = "verify" | "reset";

/** `Tên <email>` → { name, email }; chỉ có email thì name rỗng. */
function parseFrom(raw: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(raw);
  if (match) {
    const name = (match[1] ?? "").trim();
    return name ? { name, email: (match[2] ?? "").trim() } : { email: (match[2] ?? "").trim() };
  }
  return { email: raw.trim() };
}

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
async function deliver(env: Env, to: string, subject: string, text: string): Promise<void> {
  // 0a) Brevo: free 300 mail/ngày, chỉ cần verify MỘT địa chỉ email làm sender
  //     (không bắt buộc domain) → phù hợp nhóm nhỏ.
  if (env.BREVO_API_KEY) {
    const sender = parseFrom(env.EMAIL_FROM ?? "coopnote <no-reply@example.com>");
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "api-key": env.BREVO_API_KEY,
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Brevo thất bại: HTTP ${res.status} ${detail.slice(0, 300)}`,
      );
    }
    return;
  }

  // 0b) Resend: có key là gửi thật (kể cả dev). Miễn phí 3.000 mail/tháng,
  //    nhưng muốn gửi tới địa chỉ khác chủ tài khoản phải verify domain.
  if (env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM ?? "coopnote <onboarding@resend.dev>",
        to: [to],
        subject,
        text,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Resend thất bại: HTTP ${res.status} ${detail.slice(0, 300)}`,
      );
    }
    return;
  }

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

export async function sendAuthMail(
  env: Env,
  kind: AuthMailKind,
  to: string,
  token: string,
): Promise<void> {
  await deliver(env, to, SUBJECTS[kind], bodyFor(kind, token));
}

export async function sendInviteMail(
  env: Env,
  to: string,
  token: string,
  teamName: string,
  role: string,
): Promise<void> {
  await deliver(
    env,
    to,
    `Lời mời vào team "${teamName}" trên coopnote`,
    `Bạn được mời vào team "${teamName}" với vai trò ${role}.\n\nMã tham gia: ${token}\n\n` +
      `Mã hết hạn sau 7 ngày và chỉ dùng được với email này. Nếu không phải bạn, bỏ qua email.`,
  );
}
