#!/usr/bin/env node
/**
 * Sinh icon nguồn 1024×1024 (PNG) theo design system: accent #2563eb, glyph trắng
 * dạng "trang giấy có dòng chữ". Sau đó `npx tauri icon` sẽ sinh đủ bộ icon.
 *
 * Không dùng thư viện ngoài: tự encode PNG bằng zlib của Node.
 */
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const SIZE = 1024;
const OUT = resolve(process.argv[2] ?? "src-tauri/icon-source.png");

const ACCENT = [37, 99, 235]; // #2563eb
const WHITE = [255, 255, 255];

const px = Buffer.alloc(SIZE * SIZE * 4, 0);

const inRoundedRect = (x, y, rx0, ry0, rx1, ry1, r) => {
  if (x < rx0 || x > rx1 || y < ry0 || y > ry1) return false;
  const cx = x < rx0 + r ? rx0 + r : x > rx1 - r ? rx1 - r : x;
  const cy = y < ry0 + r ? ry0 + r : y > ry1 - r ? ry1 - r : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

const put = (x, y, [r, g, b], a = 255) => {
  const i = (y * SIZE + x) * 4;
  px[i] = r;
  px[i + 1] = g;
  px[i + 2] = b;
  px[i + 3] = a;
};

for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    // Nền: squircle accent
    if (inRoundedRect(x, y, 64, 64, 960, 960, 200)) {
      put(x, y, ACCENT);

      // Glyph: 3 dòng chữ của một trang giấy
      const lines = [
        { y0: 300, y1: 352, x0: 280, x1: 744 },
        { y0: 424, y1: 476, x0: 280, x1: 744 },
        { y0: 548, y1: 600, x0: 280, x1: 560 },
      ];
      for (const L of lines) {
        if (x >= L.x0 && x <= L.x1 && y >= L.y0 && y <= L.y1) put(x, y, WHITE);
      }

      // Dấu "|" nhỏ (con trỏ) góc phải dưới
      if (x >= 640 && x <= 676 && y >= 680 && y <= 800) put(x, y, WHITE);
    }
  }
}

// --- PNG encoder ---
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA

// scanline: filter byte 0 + row
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y += 1) {
  raw[y * (SIZE * 4 + 1)] = 0;
  px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, png);
console.log(`✔ ${OUT} (${(png.length / 1024).toFixed(0)} KB, ${SIZE}×${SIZE})`);
