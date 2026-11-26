/**
 * Kênh báo "vừa có push" cho các app đang mở (SSE).
 *
 * Không polling: server giữ một kết nối tới mỗi client; khi GitHub gửi webhook
 * `push`, server đẩy sự kiện cho những client có quyền với repo đó. Client nhận
 * xong thì kéo **một lần**.
 *
 * Registry nằm trong RAM → phù hợp mô hình 1 process (xem ADR-022). Nếu sau này
 * chạy nhiều instance phải thay bằng pub/sub ngoài.
 */

export interface PushEvent {
  /** `owner/repo`, lowercase. */
  repo: string;
  /** ID máy đã push (đọc từ trailer commit); null nếu không có. */
  machineId: string | null;
  /** Tài khoản đã push (tra từ trailer + DB); null nếu không xác định. */
  account: { id: string; name: string | null } | null;
  at: number;
}

export interface Subscriber {
  userId: string;
  /** Các repo client này được phép nhận sự kiện. */
  repos: Set<string>;
  send: (event: PushEvent) => void;
}

const subscribers = new Set<Subscriber>();

export function subscribe(subscriber: Subscriber): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

/** Trả về số client đã được báo (dùng cho test/log). */
export function publishPush(event: PushEvent): number {
  const repo = event.repo.toLowerCase();
  let sent = 0;
  for (const subscriber of subscribers) {
    if (!subscriber.repos.has(repo)) continue;
    try {
      subscriber.send({ ...event, repo });
      sent += 1;
    } catch {
      // Client đã đóng: bỏ qua, vòng onAbort sẽ tự dọn.
    }
  }
  return sent;
}

export function subscriberCount(): number {
  return subscribers.size;
}

/** Chỉ dùng trong test. */
export function resetSubscribers(): void {
  subscribers.clear();
}

/** Đọc `Coopnote-Account: <public_id>` trong commit message. */
export function parseAccountId(message: string | null | undefined): string | null {
  if (!message) return null;
  const match = /Coopnote-Account:\s*([2-9a-z]{4,32})/i.exec(message);
  return match?.[1]?.toLowerCase() ?? null;
}

/**
 * Đọc `Coopnote-Machine: <id>` trong commit message.
 *
 * Client tự thêm trailer này khi commit, nên server biết máy nào vừa push mà
 * không cần client gửi kèm gì lúc push.
 */
export function parseMachineId(message: string | null | undefined): string | null {
  if (!message) return null;
  const match = /Coopnote-Machine:\s*([2-9a-z]{4,32})/i.exec(message);
  return match?.[1]?.toLowerCase() ?? null;
}
