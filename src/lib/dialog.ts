import type { VaultInfo } from "./types";
import { isTauri } from "./ipc";

/** Chọn thư mục vault bằng dialog hệ điều hành. Trả null nếu user huỷ. */
export async function pickVaultDirectory(): Promise<string | null> {
  if (!isTauri()) return null;

  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    directory: true,
    multiple: false,
    title: "Chọn thư mục ghi chú",
  });

  return typeof picked === "string" ? picked : null;
}

/**
 * Chọn một hoặc nhiều file Markdown để nhập vào vault.
 *
 * Không đặt filter: Android dùng MIME type thay cho extension nên để trống
 * cho chắc (người dùng tự chọn .md/.txt).
 */
export async function pickMarkdownFiles(): Promise<string[]> {
  if (!isTauri()) return [];
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    multiple: true,
    title: "Chọn file để nhập vào vault",
  });
  if (Array.isArray(picked)) {
    return picked.filter((item): item is string => typeof item === "string");
  }
  return typeof picked === "string" ? [picked] : [];
}

/** Chọn nơi lưu file xuất (mobile trả content URI). */
export async function saveBundleFile(defaultName: string): Promise<string | null> {
  // defaultName: "coopnote-YYYY-MM-DD.zip"
  if (!isTauri()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const picked = await save({ defaultPath: defaultName, title: "Lưu bản xuất" });
  return typeof picked === "string" ? picked : null;
}

export type { VaultInfo };
