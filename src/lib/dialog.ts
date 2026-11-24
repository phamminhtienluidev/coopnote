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

export type { VaultInfo };
