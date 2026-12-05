import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { appState, INFLATION_KINDS, inflation as t } from "../db/schema";
import { db, type AppEnv } from "../env";
import { parseBody } from "../http";
import { INFLATION_SOURCE, refreshInflation } from "../inflation";
import type { Db } from "./summary";

async function state(d: Db) {
  const [rows, kv] = await Promise.all([
    d.select({ month: t.month, kind: t.kind, pctBp: t.pctBp, source: t.source }).from(t).orderBy(asc(t.month), asc(t.kind)),
    d.select().from(appState).where(inArray(appState.key, ["inflation_checked_at", "inflation_error"])),
  ]);
  const get = (k: string) => kv.find((r) => r.key === k)?.value || null;
  return { source: INFLATION_SOURCE, checkedAt: get("inflation_checked_at"), error: get("inflation_error"), rows };
}

const put = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM)"),
  kind: z.enum(INFLATION_KINDS),
  // Percent per month with up to two decimals, as basis points; null removes a manual value.
  pctBp: z.number().int().min(-5_000).max(50_000).nullable(),
});

export const inflationRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await state(db(c))))
  .put("/", async (c) => {
    const { month, kind, pctBp } = await parseBody(c, put);
    const d = db(c);
    if (pctBp === null) {
      // Removing a hand-typed value brings back the published one right away.
      await d.delete(t).where(and(eq(t.month, month), eq(t.kind, kind), eq(t.source, "manual")));
      await refreshInflation(d);
    } else
      await d
        .insert(t)
        .values({ month, kind, pctBp, source: "manual", updatedAt: new Date().toISOString().slice(0, 19) + "Z" })
        .onConflictDoUpdate({ target: [t.month, t.kind], set: { pctBp, source: "manual" } });
    return c.json(await state(d));
  })
  .post("/refresh", async (c) => {
    const d = db(c);
    await refreshInflation(d);
    return c.json(await state(d));
  });
