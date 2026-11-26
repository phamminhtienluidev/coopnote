import { argon2Verify, argon2id } from "hash-wasm";

/**
 * Tham số Argon2id theo OWASP (19 MiB, 2 vòng, 1 song song).
 * Không tăng quá cao: Workers có giới hạn CPU 10ms/request ở free tier,
 * 19 MiB / 2 vòng là mức cân bằng cho phép đo thực tế trên CI.
 */
const PARAMS = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19456,
  hashLength: 32,
} as const;

/**
 * Giá trị `password_hash` cho tài khoản chỉ đăng nhập bằng Google.
 *
 * Không thể là PHC string hợp lệ → `argon2Verify` luôn thất bại. Không dùng NULL
 * vì cột đang `NOT NULL` và không thể bỏ ràng buộc mà không rebuild bảng `users`
 * (rebuild sẽ cascade xoá sessions — xem migrations/0005_google.sql).
 */
export const NO_PASSWORD_HASH = "!google";

/** Tài khoản có mật khẩu thật hay chỉ có Google? */
export function hasPassword(encoded: string): boolean {
  return encoded.startsWith("$argon2");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  return argon2id({ password, salt, ...PARAMS, outputType: "encoded" });
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash: encoded });
  } catch {
    return false;
  }
}

let dummyHash: string | null = null;

/**
 * Chạy một phép verify giả khi email không tồn tại để thời gian phản hồi
 * không tiết lộ email có tài khoản hay không.
 */
export async function burnPasswordTime(password: string): Promise<void> {
  dummyHash ??= await hashPassword("coopnote-timing-equaliser");
  await verifyPassword(password, dummyHash);
}
