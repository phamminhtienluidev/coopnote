/**
 * Chuẩn bị ảnh trước khi lưu (M8):
 * - chặn file > 100 MB và file không phải ảnh
 * - thu nhỏ cạnh dài về ≤ 2048px
 * - nén WebP (fallback PNG nếu webview không hỗ trợ)
 *
 * Việc xác định "có phải ảnh thật" do Rust kiểm bằng magic bytes — ở đây chỉ
 * kiểm MIME để báo lỗi sớm cho người dùng.
 */

export const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_DIMENSION = 2048;
const QUALITY = 0.82;

export interface PreparedImage {
  base64: string;
  bytes: number;
  mime: string;
}

export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Tệp này không phải ảnh.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Ảnh quá lớn: ${Math.round(file.size / (1024 * 1024))} MB (giới hạn 100 MB).`,
    );
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Không tạo được canvas để nén ảnh.");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const encoded =
    (await toBlob(canvas, "image/webp", QUALITY)) ?? (await toBlob(canvas, "image/png"));
  if (!encoded) throw new Error("Không nén được ảnh.");

  const bytes = new Uint8Array(await encoded.arrayBuffer());
  return { base64: toBase64(bytes), bytes: bytes.length, mime: encoded.type };
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
