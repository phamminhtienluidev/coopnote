/**
 * Probe đo CPU của Argon2id trên Workers Free plan.
 *
 * Tách hoàn toàn khỏi backend (không D1, không secret, không auth) để phép đo
 * chỉ còn đúng 1 biến: chi phí CPU của hàm hash. Deploy xong dùng 1 lần rồi xoá.
 *
 *   GET /hash?mem=19456&iter=2      → 1 lần hash  (đường đăng ký)
 *   GET /verify?h=<encoded>         → 1 lần verify (đường đăng nhập)
 *   GET /ping                       → request rỗng, đo mức nền
 *
 * Đọc `ms` trả về: đó là wall-clock của đoạn tính toán thuần CPU, nên xấp xỉ
 * CPU time. Nếu request bị Cloudflare kill vì vượt 10 ms CPU, client nhận
 * HTTP 5xx "Worker exceeded resource limits" (Error 1102) thay vì JSON.
 *
 * Tham số `mem`/`iter` cho phép dò ngược ngân sách CPU khi mức đầy đủ bị kill:
 * hạ dần tới khi có JSON trả về, rồi suy ra chi phí thật (Argon2 gần như
 * tuyến tính theo mem × iter).
 */

const MAX_MEM_KIB = 65_536;
const MAX_ITER = 8;

function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-probe": "coopnote-cpu",
    },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = url.pathname.replace(/\/+$/, "") || "/";

    if (route === "/") {
      return json({
        what: "coopnote CPU probe — xoá sau khi đo",
        routes: {
          "/ping": "request rỗng (mức nền)",
          "/hash?mem=19456&iter=2": "1 lần Argon2id = đường /auth/register",
          "/verify?h=<encoded>": "1 lần verify = đường /auth/login",
        },
        budget: "Workers Free: 10 ms CPU/request · Paid: 30 s",
      });
    }

    if (route === "/ping") {
      const started = performance.now();
      const padded = "x".repeat(1024);
      return json({
        ok: true,
        ms: Number((performance.now() - started).toFixed(2)),
        note: "mức nền: vài phần mười ms; phần còn lại là hạ tầng",
        padded: padded.length,
      });
    }

    // Nạp module trong handler (không phải global scope) để phép đo phản ánh
    // đúng chi phí một request thật, không đội chi phí khởi động isolate.
    const { argon2id, argon2Verify } = await import("hash-wasm");

    if (route === "/hash") {
      const memorySize = clampInt(url.searchParams.get("mem"), 19_456, 64, MAX_MEM_KIB);
      const iterations = clampInt(url.searchParams.get("iter"), 2, 1, MAX_ITER);
      const salt = new Uint8Array(16);
      crypto.getRandomValues(salt);

      const started = performance.now();
      const encoded = await argon2id({
        password: "probe-password",
        salt,
        parallelism: 1,
        iterations,
        memorySize,
        hashLength: 32,
        outputType: "encoded",
      });
      const ms = performance.now() - started;

      return json({
        ok: true,
        params: { memorySize, iterations, parallelism: 1 },
        ms: Number(ms.toFixed(1)),
        verdict: ms > 10 ? "VƯỢT 10 ms — Free plan sẽ kill request" : "trong 10 ms",
        encoded,
        next: "gọi /verify?h=<encoded> để đo đường đăng nhập",
      });
    }

    if (route === "/verify") {
      const encoded = url.searchParams.get("h") ?? "";
      if (!encoded.startsWith("$argon2id$") || encoded.length > 512) {
        return json({ error: "invalid_hash", hint: "lấy `encoded` từ /hash trước" }, 400);
      }

      const started = performance.now();
      const ok = await argon2Verify({ password: "probe-password", hash: encoded });
      const ms = performance.now() - started;

      return json({
        ok,
        ms: Number(ms.toFixed(1)),
        verdict: ms > 10 ? "VƯỢT 10 ms — Free plan sẽ kill request" : "trong 10 ms",
      });
    }

    return json({ error: "not_found" }, 404);
  },
};
