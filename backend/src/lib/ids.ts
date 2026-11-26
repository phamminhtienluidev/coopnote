const encoder = new TextEncoder();

export function newId(): string {
  return crypto.randomUUID();
}

/** Token ngẫu nhiên 32 byte, mã hoá base64url (dùng cho refresh/verify/reset). */
export function newSecret(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

export function base64url(bytes: Uint8Array): string {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** So sánh chuỗi theo thời gian hằng (tránh timing leak khi so hash). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * ID công khai của tài khoản — thứ người khác dùng để mời vào team.
 *
 * Bỏ các ký tự dễ nhầm khi đọc/đánh máy (0, 1, i, l, o). 8 ký tự × 31 ký tự
 * ≈ 8.5e11 khả năng: đủ để không dò được, nhưng vẫn ngắn để gửi qua chat.
 */
const PUBLIC_ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
const PUBLIC_ID_RE = /^[2-9a-hjkmnp-z]{6,12}$/;

export function newPublicId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += PUBLIC_ID_ALPHABET[byte % PUBLIC_ID_ALPHABET.length];
  return out;
}

export function isPublicId(value: string): boolean {
  return PUBLIC_ID_RE.test(value);
}
