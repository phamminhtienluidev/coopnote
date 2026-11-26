import { beforeEach, describe, expect, it } from "vitest";
import { pruneExpired } from "../src/jobs/prune";
import { env, resetDb } from "./harness";

const DAY = 24 * 3600;
const NOW = 1_800_000_000;

async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return row?.n ?? 0;
}

beforeEach(async () => {
  await resetDb();
});

describe("cron dọn dữ liệu hết hạn", () => {
  it("xoá rate limit cũ, token/invite hết hạn; giữ dữ liệu còn sống", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(
        "old",
        NOW - 2 * DAY,
        5,
      ),
      env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(
        "fresh",
        NOW - 60,
        1,
      ),
      env.DB.prepare(
        "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
      ).bind("u1", "a@b.c", "x", NOW),
      env.DB.prepare(
        "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
      ).bind("u2", "c@d.e", "x", NOW),
      env.DB.prepare(
        "INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind("t-old", "u1", "verify", "h1", NOW - 100 * DAY, NOW),
      env.DB.prepare(
        "INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).bind("t-fresh", "u1", "verify", "h2", NOW + DAY, NOW),
      env.DB.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(
        "team1",
        "T",
        "u1",
        NOW,
      ),
      env.DB.prepare(
        "INSERT INTO invites (id, team_id, invitee_id, role, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind("i-old", "team1", "u1", "editor", "u1", NOW - 100 * DAY, NOW),
      env.DB.prepare(
        "INSERT INTO invites (id, team_id, invitee_id, role, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind("i-fresh", "team1", "u2", "editor", "u1", NOW + DAY, NOW),
    ] as never);

    await pruneExpired(env.DB, NOW);

    expect(await count("rate_limits")).toBe(1);
    const rate = await env.DB.prepare("SELECT key FROM rate_limits").first<{ key: string }>();
    expect(rate?.key).toBe("fresh");

    expect(await count("auth_tokens")).toBe(1);
    expect(await count("invites")).toBe(1);
    expect(await count("users")).toBe(2);
  });

  it("xoá lời mời/token đã dùng từ lâu nhưng còn hạn", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
      ).bind("u1", "a@b.c", "x", NOW),
      env.DB.prepare(
        "INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind("t-used", "u1", "reset", "h1", NOW + 365 * DAY, NOW - 60 * DAY, NOW),
      env.DB.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(
        "team1",
        "T",
        "u1",
        NOW,
      ),
      env.DB.prepare(
        "INSERT INTO invites (id, team_id, invitee_id, role, invited_by, expires_at, accepted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind("i-used", "team1", "u1", "editor", "u1", NOW + 365 * DAY, NOW - 60 * DAY, NOW),
    ] as never);

    await pruneExpired(env.DB, NOW);
    expect(await count("auth_tokens")).toBe(0);
    expect(await count("invites")).toBe(0);
  });
});
