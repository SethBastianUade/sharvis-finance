// The official dollar (dolarapi.com, retail "venta") for card purchases made in USD. Cached in the prices table
// like the MEP; the daily cron re-values the unpaid ones.
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { arsFromUsd, followsRate, rescaleShare } from "../shared/fx";
import { OFICIAL_KEY, parseDolarApi } from "../shared/investments";
import { todayAR } from "../shared/dates";
import * as schema from "./db/schema";
import { movements, prices } from "./db/schema";

type Db = DrizzleD1Database<typeof schema>;

export const FX_SOURCE = "dolarapi.com (dólar oficial, venta)";
const URL = "https://dolarapi.com/v1/dolares/oficial";
const STALE_MS = 6 * 3600 * 1000;

const stored = (d: Db) => d.select().from(prices).where(and(eq(prices.source, OFICIAL_KEY.source), eq(prices.ticker, OFICIAL_KEY.ticker))).get();

/** The official rate: the stored one if under 6 h old, else a fresh fetch; if that fails, the last stored one. Null if there never was one. */
export async function getOficial(d: Db): Promise<{ rateE6: number; fetchedAt: string } | null> {
  const row = await stored(d);
  if (row && Date.now() - Date.parse(row.fetchedAt) < STALE_MS) return { rateE6: row.priceE6, fetchedAt: row.fetchedAt };
  try {
    const res = await fetch(URL, { headers: { accept: "application/json", "user-agent": "sharvis-finance/1.0" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`dolarapi respondió ${res.status}`);
    const fresh = { ...OFICIAL_KEY, priceE6: parseDolarApi(await res.json()).e6, currency: "ARS" as const, fetchedAt: new Date().toISOString().slice(0, 19) + "Z" };
    await d.insert(prices).values(fresh).onConflictDoUpdate({ target: [prices.source, prices.ticker], set: { priceE6: fresh.priceE6, fetchedAt: fresh.fetchedAt } });
    return { rateE6: fresh.priceE6, fetchedAt: fresh.fetchedAt };
  } catch (e) {
    console.error("oficial", e instanceof Error ? e.message : e);
    return row ? { rateE6: row.priceE6, fetchedAt: row.fetchedAt } : null;
  }
}

/** Re-values, at the stored official rate, every USD card purchase whose statement is still open (not paid, due today or later). */
export async function refreshFxMovements(d: Db, today = todayAR()): Promise<number> {
  const rate = await stored(d);
  if (!rate) return 0;
  const m = movements;
  const open = await d
    .select({ id: m.id, userId: m.userId, accountId: m.accountId, cashDate: m.cashDate, origCurrency: m.origCurrency, orig: m.origAmountCents, amount: m.amountCents, share: m.myShareCents, rate: m.fxRateE6 })
    .from(m)
    .where(and(isNotNull(m.origAmountCents), gte(m.cashDate, today)));
  if (!open.length) return 0;
  const pays = await d
    .select({ userId: m.userId, to: m.toAccountId, due: m.statementDueDate })
    .from(m)
    .where(and(isNotNull(m.statementDueDate), inArray(m.toAccountId, [...new Set(open.map((r) => r.accountId))])));
  const paid = new Set(pays.map((p) => `${p.userId}|${p.to}|${p.due}`));
  const updates = open
    .filter((r) => r.rate !== rate.priceE6 && followsRate({ ...r, paid: paid.has(`${r.userId}|${r.accountId}|${r.cashDate}`) }, today))
    .map((r) => {
      const amountCents = arsFromUsd(r.orig!, rate.priceE6);
      return d.update(m).set({ amountCents, myShareCents: rescaleShare(r.share, r.amount, amountCents), fxRateE6: rate.priceE6 }).where(and(eq(m.id, r.id), eq(m.userId, r.userId)));
    });
  for (let i = 0; i < updates.length; i += 50) await d.batch(updates.slice(i, i + 50) as [(typeof updates)[0], ...typeof updates]);
  return updates.length;
}
