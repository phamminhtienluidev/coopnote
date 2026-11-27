/** Nền tảng mobile (Android/iOS) — dựa vào user agent của webview. */
export function isMobilePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** Đang chạy trong app (không phải browser dev). */
export function isMobileApp(): boolean {
  return isMobilePlatform() && "__TAURI_INTERNALS__" in window;
}
