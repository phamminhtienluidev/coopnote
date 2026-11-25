import { Hono } from "hono";
import type { AppEnv } from "./env";
import auth from "./routes/auth";
import me from "./routes/me";

const app = new Hono<AppEnv>();

app.get("/healthz", (c) => c.json({ ok: true, service: "coopnote-api" }));

app.route("/auth", auth);
app.route("/", me);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  // Không log body/header: có thể chứa token hoặc mật khẩu.
  console.error("api_error", { name: err.name, message: err.message });
  return c.json({ error: "internal" }, 500);
});

export default app;
