import { Hono } from "hono";
import type { AppEnv } from "./env";
import { scheduled } from "./jobs/prune";
import auth from "./routes/auth";
import me from "./routes/me";
import teams from "./routes/teams";
import github from "./routes/github";

export const app = new Hono<AppEnv>();

app.get("/healthz", (c) => c.json({ ok: true, service: "coopnote-api" }));

app.route("/auth", auth);
app.route("/", me);
app.route("/", teams);
app.route("/", github);

app.notFound((c) => c.json({ error: "not_found" }, 404));

app.onError((err, c) => {
  // Không log body/header: có thể chứa token hoặc mật khẩu.
  console.error("api_error", { name: err.name, message: err.message });
  return c.json({ error: "internal" }, 500);
});

export default {
  fetch: (request: Request, env: AppEnv["Bindings"], ctx: ExecutionContext) =>
    app.fetch(request, env, ctx),
  scheduled: (_event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) => {
    ctx.waitUntil(scheduled(env));
  },
};
