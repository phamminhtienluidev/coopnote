import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { sendAuthMail } from "../src/lib/email";
import { createEnv } from "./harness";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gửi email xác nhận / đặt lại", () => {
  it("dùng Resend khi có RESEND_API_KEY", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    });

    const env = {
      ...createEnv(),
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "coopnote <no-reply@example.com>",
    } as Env;

    await sendAuthMail(env, "verify", "sv@example.com", "ABC123");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      to: string[];
      from: string;
      subject: string;
      text: string;
    };
    expect(body.to).toEqual(["sv@example.com"]);
    expect(body.from).toBe("coopnote <no-reply@example.com>");
    expect(body.subject).toContain("Xác nhận");
    expect(body.text).toContain("ABC123");
  });

  it("Resend trả lỗi thì ném lỗi kèm HTTP status", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("domain is not verified", { status: 403 }),
    );
    const env = { ...createEnv(), RESEND_API_KEY: "re_test" } as Env;
    await expect(sendAuthMail(env, "reset", "sv@example.com", "X")).rejects.toThrow(/403/);
  });

  it("production mà không có provider nào → ném lỗi", async () => {
    const env = { ...createEnv(), ENVIRONMENT: "production" } as Env;
    await expect(sendAuthMail(env, "verify", "sv@example.com", "X")).rejects.toThrow(
      /EMAIL_WEBHOOK_URL/,
    );
  });

  it("dev không có key → ghi vào dev_emails", async () => {
    const env = createEnv();
    await sendAuthMail(env, "verify", "dev-mail@example.com", "TOKEN9");
    const row = await env.DB.prepare(
      "SELECT body FROM dev_emails WHERE to_email = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    )
      .bind("dev-mail@example.com")
      .first<{ body: string }>();
    expect(row?.body ?? "").toContain("TOKEN9");
  });
});