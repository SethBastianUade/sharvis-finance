import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { auth, requireSession } from "./auth/routes";
import { db, type AppEnv } from "./env";
import { onError } from "./http";
import { accounts } from "./routes/accounts";
import { concepts } from "./routes/concepts";
import { groups } from "./routes/groups";
import { movements } from "./routes/movements";

export const app = new Hono<AppEnv>().basePath("/api");

app.onError(onError);
// Default csrf() only accepts form-like POSTs from this same origin; JSON from other origins already needs CORS, which we never grant.
app.use(csrf());

const PUBLIC = new Set(["/api/login", "/api/logout", "/api/health"]);
app.use((c, next) => (PUBLIC.has(c.req.path) ? next() : requireSession(c, next)));

app.get("/health", async (c) => {
  const row = await db(c).get<{ tables: number }>(
    sql`SELECT count(*) AS tables FROM sqlite_master
        WHERE type = 'table' AND name <> 'd1_migrations' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`,
  );
  return c.json({ ok: true, tables: row?.tables ?? 0 });
});

app.route("/", auth);
app.route("/accounts", accounts);
app.route("/groups", groups);
app.route("/concepts", concepts);
app.route("/movements", movements);

export default app;
