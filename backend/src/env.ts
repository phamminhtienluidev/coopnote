export interface Env {
  DB: D1Database;
  /** HS256 secret — `wrangler secret put AUTH_SECRET` */
  AUTH_SECRET: string;
  ENVIRONMENT?: string;
  ACCESS_TTL_SECONDS?: string;
  REFRESH_TTL_SECONDS?: string;
  /** Webhook JSON {to, subject, text} — provider email chốt ở B5. */
  EMAIL_WEBHOOK_URL?: string;
  EMAIL_WEBHOOK_TOKEN?: string;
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
