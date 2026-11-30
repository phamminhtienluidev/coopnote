import type { Db } from "./db/types";

export interface Env {
  DB: Db;
  /** HS256 secret — `wrangler secret put AUTH_SECRET` */
  AUTH_SECRET: string;
  ENVIRONMENT?: string;
  ACCESS_TTL_SECONDS?: string;
  REFRESH_TTL_SECONDS?: string;
  /** Brevo API key — free 300 mail/ngày, chỉ cần verify một email sender (không cần domain). */
  BREVO_API_KEY?: string;
  /** Resend API key (https://resend.com) — có key là gửi thật, kể cả khi dev. */
  RESEND_API_KEY?: string;
  /** Địa chỉ gửi, ví dụ `coopnote <no-reply@tenban.com>`; mặc định onboarding@resend.dev. */
  EMAIL_FROM?: string;
  /** Webhook JSON {to, subject, text} — provider email chốt ở B5. */
  EMAIL_WEBHOOK_URL?: string;
  EMAIL_WEBHOOK_TOKEN?: string;
  /** GitHub App (M6b) — tạo bằng scripts/create-github-app.mjs */
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_SLUG?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  /** Google OAuth (desktop app) — client_secret chỉ nằm ở server. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Deep link quay về app sau khi cài GitHub App. */
  APP_DEEP_LINK?: string;
}

export interface Vars {
  userId: string;
  sessionId: string;
}

export type AppEnv = { Bindings: Env; Variables: Vars };

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function intVar(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
