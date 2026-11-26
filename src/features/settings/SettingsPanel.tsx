import { useEffect, useState } from "react";
import { Loader2, Server, ShieldAlert, X } from "lucide-react";
import { ipc } from "@/lib/ipc";
import { errInfo } from "@/lib/errors";
import type { AppSettings } from "@/lib/types";

interface Props {
  open: boolean;
  settings: AppSettings | null;
  onClose: () => void;
  onSaved: (next: AppSettings) => void;
}

const SOURCE_TEXT: Record<AppSettings["source"], string> = {
  env: "Đang dùng biến môi trường COOPNOTE_API_URL (do người chạy app đặt).",
  file: "Đã lưu trong cấu hình app trên máy này.",
  none: "Chưa kết nối server — app chạy hoàn toàn trên máy, không đăng nhập.",
};

/**
 * Màn Cài đặt tối thiểu: địa chỉ backend.
 *
 * Vì sao cần: bản đóng gói không có cách nào đặt `COOPNOTE_API_URL`, nên nếu
 * không có màn này thì người nhận app không thể dùng team/sync.
 */
export function SettingsPanel({ open, settings, onClose, onSaved }: Props) {
  const [value, setValue] = useState(settings?.apiUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue(settings?.apiUrl ?? "");
    setError(null);
    setNotice(null);
  }, [open, settings?.apiUrl]);

  if (!open) return null;

  const locked = settings?.envOverride ?? false;
  const trimmed = value.trim();
  const insecure = /^http:\/\//i.test(trimmed);

  const save = async (url: string | null) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await ipc.settingsSetApiUrl(url);
      onSaved(next);
      if (url === null) {
        setValue("");
        setNotice("Đã ngắt kết nối. App chạy hoàn toàn trên máy.");
      } else {
        setValue(next.apiUrl ?? "");
        setNotice("Đã lưu. Token cũ đã bị xoá — đăng nhập lại nếu cần.");
      }
    } catch (err) {
      setError(errInfo(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Cài đặt"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <Server size={15} aria-hidden="true" />
          <h2 className="text-[13px] font-semibold">Cài đặt</h2>
          <button
            type="button"
            className="btn ml-auto"
            data-size="icon"
            onClick={onClose}
            aria-label="Đóng cài đặt"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <label className="block text-[12px]" htmlFor="settings-api-url">
            Địa chỉ server coopnote
          </label>
          <input
            id="settings-api-url"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            disabled={locked || busy}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !locked && trimmed) void save(trimmed);
            }}
            placeholder="https://api.example.com hoặc http://127.0.0.1:8787"
            style={{
              width: "100%",
              height: 32,
              marginTop: 6,
              padding: "0 10px",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-sm)",
              background: "var(--bg)",
              color: "var(--fg)",
              fontSize: 12.5,
            }}
          />

          <p className="mt-2 text-[11.5px]" style={{ color: "var(--muted-fg)" }}>
            {settings ? SOURCE_TEXT[settings.source] : "Đang tải…"}
            {locked ? " Muốn đổi thì bỏ biến môi trường rồi mở lại app." : ""}
          </p>

          {insecure && !locked ? (
            <div className="callout" data-tone="warn" style={{ marginTop: 12 }}>
              <ShieldAlert size={15} aria-hidden="true" />
              <span>
                Địa chỉ dùng <code>http://</code> nên mật khẩu và token đi không mã hoá. Chỉ dùng
                khi server ở chính máy này (127.0.0.1) hoặc trong mạng LAN bạn tin cậy.
              </span>
            </div>
          ) : null}

          {error ? (
            <div className="callout" data-tone="danger" role="alert" style={{ marginTop: 12 }}>
              <span>{error}</span>
            </div>
          ) : null}
          {notice ? (
            <div className="callout" role="status" style={{ marginTop: 12 }}>
              <span>{notice}</span>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn"
              data-variant="primary"
              disabled={busy || locked || !trimmed}
              onClick={() => void save(trimmed)}
            >
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
              Lưu và kết nối
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || locked || !settings?.apiUrl}
              onClick={() => void save(null)}
              title="Bỏ địa chỉ server, app chạy local"
            >
              Ngắt kết nối
            </button>
          </div>

          <p className="mt-3 text-[11px]" style={{ color: "var(--muted-fg)" }}>
            Đổi server sẽ xoá phiên đăng nhập hiện tại (token thuộc server cũ). Ghi chú trong vault
            không bị ảnh hưởng.
          </p>
        </div>
      </div>
    </div>
  );
}
