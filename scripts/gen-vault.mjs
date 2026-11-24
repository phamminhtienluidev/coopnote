#!/usr/bin/env node
/**
 * Sinh vault lớn để đo hiệu năng (ngân sách ở ARCHITECTURE.md §11).
 *
 *   node scripts/gen-vault.mjs 10000 fixtures/vault-10k
 *
 * Ghi theo lô để không mở quá nhiều file descriptor.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const total = Number.parseInt(process.argv[2] ?? "10000", 10);
const outDir = resolve(process.argv[3] ?? "fixtures/vault-10k");
const statuses = ["todo", "doing", "done"];
const people = ["pham", "lan", "minh", "trang"];

const BATCH = 200;
const t0 = Date.now();

for (let start = 0; start < total; start += BATCH) {
  const jobs = [];
  for (let i = start; i < Math.min(start + BATCH, total); i += 1) {
    const bucket = `b${String(Math.floor(i / 500)).padStart(3, "0")}`;
    const rel = join(bucket, `note-${String(i).padStart(6, "0")}.md`);
    const body = `---
id: 01J${String(i).padStart(10, "0")}
title: Ghi chú số ${i}
status: ${statuses[i % statuses.length]}
assignee: [${people[i % people.length]}]
due: 2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}
tags: [bulk, ${bucket}]
---

## Nội dung

Ghi chú sinh tự động số **${i}**. Dùng để đo cold index, warm start, search và commit.

- Liên kết: [[note-${String((i + 1) % total).padStart(6, "0")}]]
- Bucket: ${bucket}
`;
    jobs.push(
      (async () => {
        const abs = join(outDir, rel);
        await mkdir(join(outDir, bucket), { recursive: true });
        await writeFile(abs, body, "utf8");
      })(),
    );
  }
  await Promise.all(jobs);
  if (start % 2000 === 0) process.stdout.write(`. ${start}/${total}\r`);
}

const ms = Date.now() - t0;
console.log(`\n✔ ${total} note → ${outDir} (${ms}ms, ~${Math.round(total / (ms / 1000))} file/s)`);
