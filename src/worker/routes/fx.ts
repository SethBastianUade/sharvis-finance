import { Hono } from "hono";
import { db, type AppEnv } from "../env";
import { fail } from "../http";
import { FX_SOURCE, getOficial } from "../fx";

export const fx = new Hono<AppEnv>().get("/oficial", async (c) => {
  const r = await getOficial(db(c));
  if (!r) throw fail(503, "No pudimos obtener el dólar oficial. Probá de nuevo en un rato.");
  return c.json({ rate: r.rateE6 / 1e6, rateE6: r.rateE6, date: r.fetchedAt, source: FX_SOURCE });
});
