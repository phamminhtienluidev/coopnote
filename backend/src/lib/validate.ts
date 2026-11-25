const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,200}$/;

export function parseEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/** Tối thiểu 10 ký tự: dài hơn NIST minimum (8) nhưng không khó dùng. */
export function parsePassword(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (input.length < 10 || input.length > 200) return null;
  return input;
}

export function parseToken(input: unknown): string | null {
  if (typeof input !== "string") return null;
  return TOKEN_RE.test(input) ? input : null;
}

export function parseDisplayName(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== "string") return null;
  const name = input.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (name.length === 0) return null;
  return name.slice(0, 80);
}

export function clientIp(headers: Headers): string {
  // Cloudflare luôn set CF-Connecting-IP; fallback chỉ để chạy test local.
  return headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for") ?? "unknown";
}
