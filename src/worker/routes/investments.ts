// Inversiones: positions inside invertido accounts, valued with the global price cache. A buy "from an account" is
// a transfer into the broker plus the position, whose cost is booked out of the broker's cash (see investedByAccount).
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { isIsoDate, todayAR } from "../../shared/dates";
import { arsCents, averagePrice, coingeckoId, investedByAccount, sourceFor, MEP_KEY, PRICE_SCALE, priceKey, rebook, value, type CachedPrice, type Position } from "../../shared/investments";
import { balances, type Balances, type FlowRow } from "../../shared/summary";
import { accounts, appState, movements, POSITION_TYPES, PRICE_MODES, positions as t, prices } from "../db/schema";
import { db, uid, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";
import { instrumentList, PRICE_SOURCES, refreshPrices } from "../prices";
import type { Db } from "./summary";

/** The user's positions valued at the cached prices, plus the MEP and when prices were last refreshed. */
export async function portfolio(d: Db, userId: number) {
  const [rows, cached, kv] = await Promise.all([
    d.select().from(t).where(eq(t.userId, userId)),
    // Global and small: only tickers someone holds, plus the MEP.
    d.select().from(prices),
    d.select().from(appState).where(inArray(appState.key, ["prices_checked_at", "prices_error"])),
  ]);
  const cache = new Map<string, CachedPrice>(cached.map((p) => [priceKey(p.source, p.ticker), { priceE6: p.priceE6, fetchedAt: p.fetchedAt }]));
  const mep = cache.get(priceKey(MEP_KEY.source, MEP_KEY.ticker)) ?? null;
  const get = (k: string) => kv.find((r) => r.key === k)?.value || null;
  return {
    valued: rows.map((p) => value(p as Position, cache, mep?.priceE6 ?? null)),
    mep,
    checkedAt: get("prices_checked_at"),
    error: get("prices_error"),
  };
}

/** Balances with each invertido account as its cash plus its positions' market value (no double counting). */
export async function withInvested(d: Db, userId: number, accs: { id: number; bucket: string | null }[], bal: Balances): Promise<Balances & { cash?: Record<number, number> }> {
  const ids = accs.filter((a) => a.bucket === "invertido").map((a) => a.id);
  if (!ids.length) return bal;
  const { valued } = await portfolio(d, userId);
  if (!valued.length) return bal;
  const r = investedByAccount(bal.byAccount, ids, valued);
  return { ...bal, byAccount: { ...bal.byAccount, ...r.total }, byBucket: { ...bal.byBucket, invertido: r.sum }, cash: r.cash };
}

const price = z.number().int().positive().max(Number.MAX_SAFE_INTEGER); // × 1e6
const ticker = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9.\-]+$/, "Ticker: letras, números, punto o guion").transform((s) => s.toUpperCase());
const fields = {
  ticker,
  quantityE8: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  avgPriceE6: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  refPriceE6: price.nullable().optional(),
  refDate: z.string().refine(isIsoDate, "Fecha inválida").nullable().optional(),
  priceMode: z.enum(PRICE_MODES).default("auto"),
  manualPriceE6: price.nullable().optional(),
};
const create = z.object({
  accountId: z.number().int().positive(),
  type: z.enum(POSITION_TYPES),
  currency: z.enum(["ARS", "USD"]).optional(),
  ...fields,
  funding: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("account"), fromAccountId: z.number().int().positive(), date: z.string().refine(isIsoDate, "Fecha inválida") }),
    // Paid with the cash already in the broker: no transfer, the cost comes out of its cash (bookedCents).
    z.object({ mode: z.literal("cash") }),
    z.object({ mode: z.literal("none") }),
  ]),
});
const patch = z.object({ ...fields, priceMode: z.enum(PRICE_MODES) }).partial();

/** CEDEARs, acciones, letras and bonos trade in pesos, crypto is priced in dollars; "otro" is whatever the user says. */
const currencyOf = (type: (typeof POSITION_TYPES)[number], given?: "ARS" | "USD") => (type === "cripto" ? "USD" : type === "otro" ? (given ?? "ARS") : "ARS");

async function state(d: Db, userId: number) {
  const [p, accs] = await Promise.all([
    portfolio(d, userId),
    d.select({ id: accounts.id, name: accounts.name, currency: accounts.currency, active: accounts.active }).from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.bucket, "invertido"))),
  ]);
  const ids = accs.map((a) => a.id);
  const bal = await movementBalances(d, userId, accs);
  const r = investedByAccount(bal.byAccount, ids, p.valued);
  const names = new Map(accs.map((a) => [a.id, a.name]));
  const mepE6 = p.mep?.priceE6 ?? null;
  return {
    positions: p.valued.map((v) => ({ ...v, accountName: names.get(v.accountId) ?? "" })).sort((a, b) => a.type.localeCompare(b.type) || a.ticker.localeCompare(b.ticker)),
    accounts: accs.filter((a) => a.active || p.valued.some((v) => v.accountId === a.id)).map((a) => ({
      ...a,
      // A dollar account's cash is dollars (positions are only paid from peso cash); totalCents stays in pesos.
      cashCents: (a.currency === "ARS" ? r.cash[a.id] : bal.byAccountForeign[a.id]) ?? 0,
      totalCents: r.total[a.id] ?? 0,
    })),
    totalCents: r.sum,
    totalUsdCents: mepE6 ? Math.round((r.sum * PRICE_SCALE) / mepE6) : null,
    mep: p.mep,
    checkedAt: p.checkedAt,
    error: p.error,
    sources: PRICE_SOURCES,
  };
}

/** Real balance of each account from its movements up to today (cash date), like balancesAt. */
async function movementBalances(d: Db, userId: number, accs: { id: number; currency: string }[]) {
  const m = movements;
  const agg = await d
    .select({ kind: m.kind, accountId: m.accountId, toAccountId: m.toAccountId, currency: m.currency, amountCents: sql<number>`sum(${m.amountCents})` })
    .from(m)
    .where(and(eq(m.userId, userId), eq(m.status, "real"), lte(m.cashDate, todayAR())))
    .groupBy(m.kind, m.accountId, m.toAccountId, m.currency);
  return balances(agg as FlowRow[], accs.map((a) => ({ ...a, kind: "broker", bucket: null, paysFromAccountId: null })));
}

/** A ticker nobody held at the last refresh has no cached price yet: fetch now, so a new position never shows "sin precio". */
async function priceIfMissing(d: Db, p: { type: Position["type"]; ticker: string; priceMode: string }) {
  const src = sourceFor(p.type);
  if (p.priceMode !== "auto" || !src) return;
  const ticker = src === "coingecko" ? coingeckoId(p.ticker) : p.ticker;
  if (!(await d.select().from(prices).where(and(eq(prices.source, src), eq(prices.ticker, ticker))).get())) await refreshPrices(d);
}

async function ownPosition(d: Db, userId: number, id: number) {
  const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.userId, userId))).get();
  if (!row) throw fail(404, "Inversión inexistente");
  return row;
}

export const investments = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await state(db(c), uid(c))))
  // Tickers for the instrument search. A failed source answers an empty list: the user types the ticker instead.
  .get("/instruments", async (c) => {
    const type = z.enum(POSITION_TYPES).safeParse(c.req.query("type"));
    if (!type.success) throw fail(400, "Tipo inválido");
    try {
      return c.json({ tickers: await instrumentList(type.data) });
    } catch (e) {
      return c.json({ tickers: [], error: e instanceof Error ? e.message : String(e) });
    }
  })
  .post("/", async (c) => {
    const b = await parseBody(c, create);
    const d = db(c), userId = uid(c);
    const ids = b.funding.mode === "account" ? [b.accountId, b.funding.fromAccountId] : [b.accountId];
    const found = await d.select().from(accounts).where(and(inArray(accounts.id, ids), eq(accounts.userId, userId)));
    const acct = found.find((a) => a.id === b.accountId);
    if (!acct || !acct.active || acct.bucket !== "invertido") throw fail(400, "Elegí una cuenta de Invertido activa");
    const currency = currencyOf(b.type, b.currency);
    if (b.priceMode === "manual" && !b.manualPriceE6) throw fail(400, "Con precio manual, cargá el precio actual");
    const position = {
      userId, accountId: acct.id, type: b.type, ticker: b.ticker, currency, quantityE8: b.quantityE8, avgPriceE6: b.avgPriceE6,
      refPriceE6: b.refPriceE6 ?? null, refDate: b.refPriceE6 ? (b.refDate ?? todayAR()) : null,
      priceMode: b.priceMode, manualPriceE6: b.manualPriceE6 ?? null, bookedCents: null as number | null,
    };
    // Same instrument in the same account: the buy adds to that position (quantity and average price), not a second row.
    const existing = await d.select().from(t)
      .where(and(eq(t.userId, userId), eq(t.accountId, acct.id), eq(t.type, b.type), eq(t.ticker, b.ticker), eq(t.currency, currency))).get();

    let amount: number | null = null;
    let from: (typeof found)[number] | undefined;
    if (b.funding.mode !== "none") {
      if (b.funding.mode === "account") {
        from = found.find((a) => a.id === (b.funding as { fromAccountId: number }).fromAccountId);
        if (!from || !from.active || from.bucket !== "disponible") throw fail(400, "La plata tiene que salir de una cuenta de Disponible activa");
        if (from.currency !== "ARS") throw fail(400, "Para registrar la transferencia, las dos cuentas tienen que ser en pesos");
      }
      if (acct.currency !== "ARS") throw fail(400, "Para descontar la compra del efectivo, la cuenta de la inversión tiene que ser en pesos");
      const mep = (await portfolio(d, userId)).mep?.priceE6 ?? null;
      amount = arsCents(b.quantityE8, b.avgPriceE6, b.type, currency, mep);
      if (amount === null) throw fail(400, "Todavía no hay cotización del dólar MEP: tocá Actualizar precios o elegí Ya la tenía");
      if (amount <= 0) throw fail(400, "Cantidad por precio tiene que dar más de cero para descontarlo de una cuenta");
    }

    const date = b.funding.mode === "account" ? b.funding.date : todayAR();
    const transfer = from
      ? d.insert(movements).values({
          userId, kind: "transfer", status: "real", date, cashDate: date, accountId: from.id, toAccountId: acct.id,
          amountCents: amount!, currency: "ARS", note: `Compra ${b.ticker}`,
        }).returning({ id: movements.id })
      : null;
    const write = existing
      ? d.update(t).set({
          quantityE8: existing.quantityE8 + b.quantityE8,
          avgPriceE6: averagePrice(existing.quantityE8, existing.avgPriceE6, b.quantityE8, b.avgPriceE6),
          // A paid buy adds its cost to what the position already took out of the cash; "ya la tenía" adds nothing.
          bookedCents: amount === null ? existing.bookedCents : (existing.bookedCents ?? 0) + amount,
        }).where(and(eq(t.id, existing.id), eq(t.userId, userId))).returning({ id: t.id })
      : d.insert(t).values({ ...position, bookedCents: amount }).returning({ id: t.id });
    // One batch: the transfer and the position land together or not at all.
    const [pos, mov] = transfer ? await d.batch([write, transfer]) : [await write, null];
    await priceIfMissing(d, position);
    return c.json({ id: pos[0]!.id, transferId: mov?.[0]?.id ?? null, amountCents: amount, merged: !!existing }, existing ? 200 : 201);
  })
  .patch("/:id", async (c) => {
    const b = await parseBody(c, patch);
    const d = db(c), userId = uid(c);
    const old = await ownPosition(d, userId, idParam(c));
    const next = { quantityE8: b.quantityE8 ?? old.quantityE8, avgPriceE6: b.avgPriceE6 ?? old.avgPriceE6 };
    const set: Partial<typeof t.$inferInsert> = { ...b };
    if (b.quantityE8 !== undefined || b.avgPriceE6 !== undefined) set.bookedCents = rebook(old, next, (await portfolio(d, userId)).mep?.priceE6 ?? null);
    if (b.refPriceE6 && !b.refDate && !old.refDate) set.refDate = todayAR();
    if (b.refPriceE6 === null) set.refDate = null;
    if ((b.priceMode ?? old.priceMode) === "manual" && !(b.manualPriceE6 !== undefined ? b.manualPriceE6 : old.manualPriceE6))
      throw fail(400, "Con precio manual, cargá el precio actual");
    await d.update(t).set(set).where(and(eq(t.id, old.id), eq(t.userId, userId)));
    await priceIfMissing(d, { type: old.type, ticker: b.ticker ?? old.ticker, priceMode: b.priceMode ?? old.priceMode });
    return c.json({ id: old.id });
  })
  .delete("/:id", async (c) => {
    const d = db(c), userId = uid(c);
    const old = await ownPosition(d, userId, idParam(c));
    // The transfer that funded it stays: its money is back as cash in the broker (deleting it is up to Movimientos).
    await d.delete(t).where(and(eq(t.id, old.id), eq(t.userId, userId)));
    return c.json({ deleted: 1 });
  })
  .post("/refresh", async (c) => {
    const d = db(c);
    // Global cache: one refresh per 30 s is plenty, whoever taps the button.
    const last = (await d.select().from(appState).where(eq(appState.key, "prices_checked_at")).get())?.value;
    if (!last || Date.now() - Date.parse(last) > 30_000) await refreshPrices(d);
    return c.json(await state(d, uid(c)));
  });
