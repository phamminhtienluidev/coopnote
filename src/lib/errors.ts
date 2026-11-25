/** Lỗi từ Rust được serialize thành { code, message, hint }. */
export function errInfo(err: unknown): { code?: string; message: string } {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; message?: unknown };
    return {
      code: typeof e.code === "string" ? e.code : undefined,
      message: typeof e.message === "string" ? e.message : String(err),
    };
  }
  return { message: err instanceof Error ? err.message : String(err) };
}

/** Thông báo thân thiện cho các mã lỗi auth/network. */
export function authErrorMessage(err: unknown): string {
  const info = errInfo(err);
  switch (info.code) {
    case "rate_limited":
      return "Bạn thử quá nhiều lần. Chờ vài phút rồi thử lại.";
    case "network":
      return "Không kết nối được server coopnote. Kiểm tra mạng rồi thử lại.";
    case "auth":
      return "Email hoặc mật khẩu không đúng.";
    case "invalid_input":
      return "Thông tin chưa hợp lệ: mật khẩu cần ít nhất 10 ký tự, email đúng định dạng.";
    default:
      return info.message;
  }
}
