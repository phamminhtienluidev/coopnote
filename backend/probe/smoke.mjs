/**
 * Chạy probe bằng Node (không cần Cloudflare) để chắc handler trả JSON đúng
 * trước khi deploy. Node 24 chạy trực tiếp file .ts.
 *
 *   node probe/smoke.mjs
 *
 * Lưu ý: số ms ở đây là của máy bạn, KHÔNG phải CPU time trên Workers.
 * Đây chỉ là kiểm tra chức năng; số quyết định phải lấy từ Workers Logs.
 */
const { default: worker } = await import("./index.ts");

async function call(path) {
  const response = await worker.fetch(new Request(`https://probe.local${path}`));
  const text = await response.text();
  return { status: response.status, body: text };
}

const ping = await call("/ping");
console.log("GET /ping  →", ping.status, ping.body.replace(/\s+/g, " ").slice(0, 120));

const hash = await call("/hash?mem=19456&iter=2");
const hashed = JSON.parse(hash.body);
console.log("GET /hash  →", hash.status, `${hashed.ms} ms`, hashed.verdict);
console.log("   params:", JSON.stringify(hashed.params));

const verify = await call(`/verify?h=${encodeURIComponent(hashed.encoded)}`);
const verified = JSON.parse(verify.body);
console.log("GET /verify→", verify.status, `${verified.ms} ms`, "ok =", verified.ok, "|", verified.verdict);

const bad = await call("/verify?h=abc");
console.log("GET /verify (h sai) →", bad.status, JSON.parse(bad.body).error);
