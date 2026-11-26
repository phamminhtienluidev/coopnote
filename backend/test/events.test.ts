import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  parseAccountId,
  parseMachineId,
  publishPush,
  resetSubscribers,
  subscribe,
  subscriberCount,
  type PushEvent,
} from "../src/lib/events";
import { call } from "./harness";

const SECRET = "test-webhook-secret";

function sign(raw: string): string {
  return `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`;
}

async function push(payload: unknown): Promise<Response> {
  const raw = JSON.stringify(payload);
  return call("/github/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "push",
      "x-hub-signature-256": sign(raw),
    },
    body: raw,
  });
}

beforeEach(() => {
  resetSubscribers();
});

describe("kênh báo push", () => {
  it("chỉ gửi cho client có quyền với repo đó", () => {
    const got: PushEvent[] = [];
    const unsubscribe = subscribe({
      userId: "u1",
      repos: new Set(["owner/team-notes"]),
      send: (event) => got.push(event),
    });

    expect(publishPush({ repo: "owner/khac", machineId: null, account: null, at: 1 })).toBe(0);
    expect(publishPush({ repo: "OWNER/team-notes", machineId: "abc12345", account: null, at: 2 })).toBe(1);
    expect(got).toHaveLength(1);
    expect(got[0]?.repo).toBe("owner/team-notes");
    expect(got[0]?.machineId).toBe("abc12345");

    unsubscribe();
    expect(subscriberCount()).toBe(0);
  });

  it("client ném lỗi không làm hỏng vòng gửi", () => {
    subscribe({ userId: "u1", repos: new Set(["a/b"]), send: () => { throw new Error("closed"); } });
    subscribe({ userId: "u2", repos: new Set(["a/b"]), send: () => {} });
    expect(publishPush({ repo: "a/b", machineId: null, account: null, at: 1 })).toBe(1);
  });

  it("đọc machine id từ trailer commit", () => {
    expect(parseMachineId("sửa note\n\nCoopnote-Machine: 7k3m9q2p")).toBe("7k3m9q2p");
    expect(parseMachineId("Coopnote-Machine:ABC23456")).toBe("abc23456");
    expect(parseMachineId("không có trailer")).toBeNull();
    expect(parseAccountId("x\n\nCoopnote-Account: 7k3m9q2p")).toBe("7k3m9q2p");
    expect(parseAccountId("không có")).toBeNull();
    expect(parseMachineId(undefined)).toBeNull();
  });
});

describe("webhook push", () => {
  it("chữ ký đúng → 202 và phát sự kiện kèm machineId", async () => {
    const got: PushEvent[] = [];
    subscribe({
      userId: "u1",
      repos: new Set(["owner/team-notes"]),
      send: (event) => got.push(event),
    });

    const res = await push({
      repository: { full_name: "owner/team-notes" },
      head_commit: { message: "note mới\n\nCoopnote-Machine: 7k3m9q2p" },
    });
    expect(res.status).toBe(202);
    expect(got).toHaveLength(1);
    expect(got[0]?.machineId).toBe("7k3m9q2p");
  });

  it("chữ ký sai → 401, không phát sự kiện", async () => {
    const got: PushEvent[] = [];
    subscribe({ userId: "u1", repos: new Set(["owner/team-notes"]), send: (e) => got.push(e) });

    const raw = JSON.stringify({ repository: { full_name: "owner/team-notes" } });
    const res = await call("/github/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "push",
        "x-hub-signature-256": "sha256=deadbeef",
      },
      body: raw,
    });
    expect(res.status).toBe(401);
    expect(got).toHaveLength(0);
  });
});
