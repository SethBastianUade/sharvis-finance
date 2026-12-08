// Refreshes the global price cache from keyless public APIs. Used by the daily cron and "Actualizar precios".
// At most 6 subrequests per run (bulk endpoints), far under the free plan's 50.
import { eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { coingeckoId, CRYPTO_TICKERS, MEP_KEY, OFICIAL_KEY, parseCoinGecko, parseData912, parseDolarApi, sourceFor } from "../shared/investments";
import * as schema from "./db/schema";
import { appState, positions, prices, type POSITION_TYPES } from "./db/schema";

type Db = DrizzleD1Database<typeof schema>;

export const PRICE_SOURCES = "data912.com (CEDEARs, acciones, letras y bonos), CoinGecko (cripto en USD), dolarapi.com (dólar MEP y oficial)";
const URLS = {
  data912_cedears: "https://data912.com/live/arg_cedears",
  data912_stocks: "https://data912.com/live/arg_stocks",
  data912_notes: "https://data912.com/live/arg_notes",
  data912_bonds: "https://data912.com/live/arg_bonds",
  coingecko: (ids: string[]) => `https://api.coingecko.com/api/v3/simple/price?ids=${ids.map(encodeURIComponent).join(",")}&vs_currencies=usd`,
  dolarapi: "https://dolarapi.com/v1/dolares/bolsa",
  oficial: "https://dolarapi.com/v1/dolares/oficial",
};

async function getJson(url: string): Promise<unknown> {
  // CoinGecko answers 403 to a request without a descriptive User-Agent (Workers sends none by default).
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "sharvis-finance/1.0" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} respondió ${res.status}`);
  return res.json();
}

type Row = typeof prices.$inferInsert;

/**
 * Fetches prices for the tickers someone holds in auto mode, plus the MEP, and upserts them. Never throws: a source
 * that fails keeps its previous prices and its error is recorded; the others still update.
 */
export async function refreshPrices(d: Db): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString().slice(0, 19) + "Z";
  const held = await d.selectDistinct({ type: positions.type, ticker: positions.ticker }).from(positions).where(eq(positions.priceMode, "auto"));
  const want = (src: string) => new Set(held.filter((h) => sourceFor(h.type) === src).map((h) => (src === "coingecko" ? coingeckoId(h.ticker) : h.ticker)));
  const jobs: Promise<Row[]>[] = [
    getJson(URLS.dolarapi).then((j) => [{ ...MEP_KEY, priceE6: parseDolarApi(j).e6, currency: "ARS" as const, fetchedAt: now }]),
    getJson(URLS.oficial).then((j) => [{ ...OFICIAL_KEY, priceE6: parseDolarApi(j).e6, currency: "ARS" as const, fetchedAt: now }]),
  ];
  for (const src of ["data912_cedears", "data912_stocks", "data912_notes", "data912_bonds"] as const) {
    const tickers = want(src);
    if (tickers.size)
      jobs.push(getJson(URLS[src]).then((j) => [...parseData912(j)].filter(([t]) => tickers.has(t)).map(([ticker, priceE6]) => ({ source: src, ticker, priceE6, currency: "ARS" as const, fetchedAt: now }))));
  }
  const ids = [...want("coingecko")];
  if (ids.length)
    jobs.push(getJson(URLS.coingecko(ids)).then((j) => [...parseCoinGecko(j)].filter(([id]) => ids.includes(id)).map(([ticker, priceE6]) => ({ source: "coingecko", ticker, priceE6, currency: "USD" as const, fetchedAt: now }))));

  const results = await Promise.allSettled(jobs);
  const rows = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const errors = results.flatMap((r) => (r.status === "rejected" ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : []));
  try {
    // 5 params per row, under D1's 100 per query.
    for (let i = 0; i < rows.length; i += 15)
      await d
        .insert(prices)
        .values(rows.slice(i, i + 15))
        .onConflictDoUpdate({ target: [prices.source, prices.ticker], set: { priceE6: sql`excluded.price_e6`, fetchedAt: sql`excluded.fetched_at` } });
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  const error = errors.join("; ");
  if (error) console.error("price refresh", error);
  await d
    .insert(appState)
    .values([{ key: "prices_checked_at", value: now }, { key: "prices_error", value: error }])
    .onConflictDoUpdate({ target: appState.key, set: { value: sql`excluded.value` } })
    .catch(() => {});
  return error ? { ok: false, error } : { ok: true };
}

const LIST_TTL = 6 * 3600;

/**
 * Every ticker data912 lists for a type, for the instrument search (crypto: the known CoinGecko tickers). Cached in
 * the Cache API for 6 h, so a search costs no subrequest most of the time. Empty for "otro" (typed by hand).
 */
export async function instrumentList(type: (typeof POSITION_TYPES)[number]): Promise<string[]> {
  if (type === "cripto") return CRYPTO_TICKERS;
  const src = sourceFor(type);
  if (!src || src === "coingecko") return [];
  const key = new Request(`https://sharvis.internal/instruments/${src}`);
  const cache = typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default;
  const hit = await cache?.match(key);
  if (hit) return hit.json();
  const tickers = [...parseData912(await getJson(URLS[src])).keys()].sort();
  await cache?.put(key, new Response(JSON.stringify(tickers), { headers: { "cache-control": `max-age=${LIST_TTL}`, "content-type": "application/json" } }));
  return tickers;
}
