import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./db/schema";

export type AppEnv = { Bindings: Env };

export const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", async (c) => {
  const db = drizzle(c.env.DB, { schema });
  const row = await db.get<{ tables: number }>(
    sql`SELECT count(*) AS tables FROM sqlite_master
        WHERE type = 'table' AND name <> 'd1_migrations' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`,
  );
  return c.json({ ok: true, tables: row?.tables ?? 0 });
});

export default app;
