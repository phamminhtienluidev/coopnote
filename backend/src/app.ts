import { Hono } from "hono";
import type { AppEnv } from "./env";
import auth from "./routes/auth";
import events from "./routes/events";
import github from "./routes/github";
import me from "./routes/me";
import teams from "./routes/teams";

/**
 * Toàn bộ API. Tách khỏi entrypoint để dùng chung: `src/server.ts` (Node) gọi
 * `app.fetch(request, env)` — không còn entrypoint Workers.
 */
export const app = new Hono<AppEnv>();

app.get("/healthz", (c) => c.json({ ok: true, service: "coopnote-api" }));

app.route("/auth", auth);
app.route("/", me);
app.route("/", teams);
app.route("/", github);
app.route("/", events);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  // Không log body/header: có thể chứa token hoặc mật khẩu.
  console.error("api_error", { name: err.name, message: err.message });
  return c.json({ error: "internal" }, 500);
});
