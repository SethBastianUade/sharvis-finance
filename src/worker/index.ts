import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { auth, requireSession } from "./auth/routes";
import * as schema from "./db/schema";
import { db, type AppEnv } from "./env";
import { onError } from "./http";
import { refreshFxMovements } from "./fx";
import { fx } from "./routes/fx";
import { refreshInflation } from "./inflation";
import { accounts } from "./routes/accounts";
import { agenda } from "./routes/agenda";
import { concepts } from "./routes/concepts";
import { groups } from "./routes/groups";
import { inflationRoutes } from "./routes/inflation";
import { investments } from "./routes/investments";
import { refreshPrices } from "./prices";
import { movements } from "./routes/movements";
import { settings } from "./routes/settings";
import { summaryRoutes } from "./routes/summary";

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
app.route("/inflation", inflationRoutes);
app.route("/", summaryRoutes);
app.route("/agenda", agenda);
app.route("/settings", settings);
app.route("/investments", investments);
app.route("/fx", fx);

export default {
  fetch: app.fetch,
  // Cron Trigger (wrangler.jsonc): refreshes inflation (BCRA) and the price cache; failures keep the previous data.
  async scheduled(_event, env, ctx) {
    const d = drizzle(env.DB, { schema });
    ctx.waitUntil(Promise.all([refreshInflation(d), refreshPrices(d).then(() => refreshFxMovements(d)).catch((e) => console.error("fx refresh", e))]));
  },
} satisfies ExportedHandler<Env>;
