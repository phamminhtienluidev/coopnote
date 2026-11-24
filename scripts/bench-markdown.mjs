#!/usr/bin/env node
/**
 * Đo chi phí md → html → md (đường đi của MỘT lần gõ phím trong editor hiện tại).
 * Chạy: node scripts/bench-markdown.mjs
 */
import { marked } from "marked";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

marked.setOptions({ gfm: true, breaks: false });

const turndown = new TurndownService({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
  strongDelimiter: "**",
});
turndown.use(gfm);
turndown.escape = (t) => t;

function makeDoc(targetBytes) {
  const para =
    "Đây là một đoạn văn bản mẫu có **đậm**, *nghiêng*, `code` và một [liên kết](https://example.com) để mô phỏng ghi chú thật. ";
  const parts = ["# Ghi chú lớn\n\n"];
  let size = 0;
  let i = 0;
  while (size < targetBytes) {
    const block = i % 4 === 0 ? "## Mục " + i + "\n\n" : "";
    const list = i % 5 === 0 ? "- một\n- hai\n- ba\n\n" : "";
    const s = block + para.repeat(3) + "\n\n" + list;
    parts.push(s);
    size += Buffer.byteLength(s);
    i += 1;
  }
  return parts.join("");
}

const sizes = [5_000, 20_000, 100_000];
console.log("Kích thước | md→html | html→md | tổng (1 keystroke)");
console.log("-----------+---------+---------+-------------------");

for (const target of sizes) {
  const md = makeDoc(target);
  const bytes = Buffer.byteLength(md);

  // warmup
  for (let i = 0; i < 3; i += 1) turndown.turndown(marked.parse(md));

  const N = 20;
  let tHtml = 0;
  let tMd = 0;
  for (let i = 0; i < N; i += 1) {
    const a = performance.now();
    const html = marked.parse(md);
    const b = performance.now();
    turndown.turndown(html);
    const c = performance.now();
    tHtml += b - a;
    tMd += c - b;
  }

  const kb = (bytes / 1024).toFixed(0);
  console.log(
    `${kb.padStart(7)} KB | ${(tHtml / N).toFixed(1).padStart(6)}ms | ${(tMd / N).toFixed(1).padStart(6)}ms | ${(
      (tHtml + tMd) / N
    ).toFixed(1)}ms`,
  );
}
