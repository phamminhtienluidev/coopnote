import { useState } from "react";
import { KeyRound, Loader2, LogIn, MailCheck, ShieldCheck } from "lucide-react";
import { ipc } from "@/lib/ipc";
import { authErrorMessage } from "@/lib/errors";
import type { AuthState } from "@/lib/types";

type Mode = "login" | "register" | "verify" | "forgot" | "reset";

interface Props {
  state: AuthState;
  onChanged: (next: AuthState) => void;
  /** Mở màn Cài đặt để đổi địa chỉ server (khi đang trỏ nhầm / server chết). */
  onOpenSettings?: () => void;
}

const TITLES: Record<Mode, string> = {
  login: "Đăng nhập",
  register: "Tạo tài khoản",
  verify: "Xác nhận email",
  forgot: "Quên mật khẩu",
  reset: "Đặt mật khẩu mới",
};

const SUBTITLES: Record<Mode, string> = {
  login: "Ghi chú vẫn nằm trên máy bạn — server chỉ giữ danh tính.",
  register: "Chưa cần xác nhận email để bắt đầu viết.",
  verify: "Dán mã trong email để xác nhận địa chỉ.",
  forgot: "Nhập email, mã đặt lại sẽ được gửi nếu tài khoản tồn tại.",
  reset: "Dán mã trong email và chọn mật khẩu mới.",
};

export function AuthGate({ state, onChanged, onOpenSettings }: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState(state.user?.email ?? "");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (mode === "login") {
        const next = await ipc.authLogin(email, password, "coopnote desktop");
        onChanged(next);
        return;
      }
      if (mode === "register") {
        await ipc.authRegister(email, password, displayName || undefined);
        setNotice("Đã gửi mã xác nhận (nếu email dùng được). Bạn có thể đăng nhập ngay.");
        setMode("verify");
        return;
      }
      if (mode === "verify") {
        const next = await ipc.authVerify(token.trim());
        if (next.signedIn) {
          onChanged(next);
          return;
        }
        setNotice("Email đã xác nhận. Đăng nhập để tiếp tục.");
        setMode("login");
        return;
      }
      if (mode === "forgot") {
        await ipc.authForgot(email);
        setNotice("Nếu email tồn tại, mã đặt lại đã được gửi.");
        setMode("reset");
        return;
      }
      const next = await ipc.authReset(token.trim(), password);
      onChanged(next);
      setNotice("Đã đổi mật khẩu. Đăng nhập lại bằng mật khẩu mới.");
      setMode("login");
    });
  };

  const canSubmit =
    !busy &&
    (mode === "verify" || mode === "reset"
      ? token.trim().length >= 16 && (mode === "verify" || password.length >= 10)
      : email.includes("@") && password.length >= 10);

  return (
    <div className="auth-screen" role="main" aria-label="Đăng nhập coopnote">
      <form className="auth-card" onSubmit={submit}>
        <header className="auth-head">
          <span className="auth-logo" aria-hidden="true">
            <ShieldCheck size={18} />
          </span>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 600 }}>{TITLES[mode]}</h1>
            <p className="auth-sub">{SUBTITLES[mode]}</p>
          </div>
        </header>

        {error ? (
          <div className="callout" data-tone="danger" role="alert">
            <span>{error}</span>
          </div>
        ) : null}
        {notice ? (
          <div className="callout" data-tone="info" role="status">
            <span>{notice}</span>
          </div>
        ) : null}

        {mode === "register" ? (
          <label className="auth-field">
            <span>Tên hiển thị (tuỳ chọn)</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              autoComplete="nickname"
              maxLength={80}
            />
          </label>
        ) : null}

        {mode !== "verify" && mode !== "reset" ? (
          <label className="auth-field">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
            />
          </label>
        ) : null}

        {mode === "login" || mode === "register" || mode === "reset" ? (
          <label className="auth-field">
            <span>{mode === "reset" ? "Mật khẩu mới (≥ 10 ký tự)" : "Mật khẩu"}</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={10}
            />
          </label>
        ) : null}

        {mode === "verify" || mode === "reset" ? (
          <label className="auth-field">
            <span>Mã trong email</span>
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              spellCheck={false}
              autoComplete="one-time-code"
              placeholder="dán mã từ email"
            />
          </label>
        ) : null}

        <button
          type="submit"
          className="btn auth-submit"
          data-variant="primary"
          disabled={!canSubmit}
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : mode === "login" ? (
            <LogIn size={14} aria-hidden="true" />
          ) : mode === "verify" ? (
            <MailCheck size={14} aria-hidden="true" />
          ) : (
            <KeyRound size={14} aria-hidden="true" />
          )}
          {busy ? "Đang xử lý…" : TITLES[mode]}
        </button>

        {!canSubmit && !busy && password.length > 0 && password.length < 10 ? (
          <p className="auth-foot" style={{ color: "#d97706" }} role="status">
            Mật khẩu cần ít nhất 10 ký tự (đang có {password.length}).
          </p>
        ) : null}
        {!canSubmit && !busy && email.length > 0 && !email.includes("@") ? (
          <p className="auth-foot" style={{ color: "#d97706" }} role="status">
            Email chưa hợp lệ.
          </p>
        ) : null}

        <nav className="auth-links" aria-label="Chuyển chế độ">
          {mode !== "login" ? (
            <button type="button" onClick={() => setMode("login")}>
              Đã có tài khoản
            </button>
          ) : (
            <button type="button" onClick={() => setMode("register")}>
              Tạo tài khoản mới
            </button>
          )}
          {mode !== "forgot" ? (
            <button type="button" onClick={() => setMode("forgot")}>
              Quên mật khẩu
            </button>
          ) : null}
        </nav>

        {state.baseUrl ? (
          <p className="auth-foot">
            Server: <code>{state.baseUrl}</code>
          </p>
        ) : null}

        {onOpenSettings ? (
          <p className="auth-foot">
            <button type="button" onClick={onOpenSettings}>
              Đổi server / Cài đặt
            </button>
          </p>
        ) : null}
      </form>
    </div>
  );
}
