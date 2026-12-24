// Inicio and Cuentas: KPIs, the month summary, the 12-month projection and per-account balances. Reads stay few and
// small: accounts, card corrections, monthly series rows and skips, one range of movements and SUM … GROUP BY
// aggregates (≈8 queries). The Agenda routes reuse `context`, `rows`, `balancesAt`, `paidMap` and `unpaidRows`.
import { and, eq, gte, inArray, isNotNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { Hono } from "hono";
import { z } from "zod";
import { addMonth, monthRange, todayAR, type IsoDate } from "../../shared/dates";
import { adjustRows, rateFor, realChangeBp, type AdjustMode, type InflationRow } from "../../shared/inflation";
import { cashDateFor } from "../../shared/movements";
import { balances, expandSeries, monthlySummary, projection, skipKey, statementKey, statements, summaryMonth, toDateSummary, type FlowRow, type SeriesRow } from "../../shared/summary";
import { essentialLevel, plannedFlows, runway } from "../../shared/runway";
import type { AgendaRow } from "../../shared/agenda";
import type { Overrides } from "../../shared/cards";
import * as schema from "../db/schema";
import { accounts, cardStatements, concepts, groups, inflation, movements as m, series, seriesSkips, userSettings } from "../db/schema";
import { db, uid, type AppEnv } from "../env";
import { fail } from "../http";
import { withInvested } from "./investments";

export type Db = DrizzleD1Database<typeof schema>;

const rowCols = {
  kind: m.kind,
  status: m.status,
  date: m.date,
  cashDate: m.cashDate,
  accountId: m.accountId,
  toAccountId: m.toAccountId,
  amountCents: m.amountCents,
  myShareCents: m.myShareCents,
  currency: m.currency,
  origCurrency: m.origCurrency,
  origAmountCents: m.origAmountCents,
  conceptKind: concepts.kind,
  groupId: groups.id,
  groupName: groups.name,
  essential: groups.essential,
  appliesNextMonth: concepts.appliesNextMonth,
  id: m.id,
  seriesId: m.seriesId,
  seriesIndex: m.seriesIndex,
  seriesTotal: series.total,
  seriesKind: series.kind,
  conceptId: m.conceptId,
  conceptName: concepts.name,
  note: m.note,
  statementDueDate: m.statementDueDate,
};

type Raw = Omit<AgendaRow, "essential" | "appliesNextMonth"> & { essential: boolean | null; appliesNextMonth: boolean | null };
const clean = (r: Raw): AgendaRow => ({ ...r, essential: !!r.essential, appliesNextMonth: !!r.appliesNextMonth });

/** The user's movements matching `where`, with concept, group and series info. */
export async function rows(d: Db, userId: number, where: SQL | undefined): Promise<AgendaRow[]> {
  const raw = await d
    .select(rowCols)
    .from(m)
    .leftJoin(concepts, eq(concepts.id, m.conceptId))
    .leftJoin(groups, eq(groups.id, concepts.groupId))
    .leftJoin(series, eq(series.id, m.seriesId))
    .where(and(eq(m.userId, userId), where));
  return raw.map(clean);
}

/**
 * Monthly series that can still have virtual occurrences: endless ones, and cut ones with months neither stored
 * nor skipped (stored + skipped < total).
 */
export const expandableSeries = sql`${series.kind} = 'repeticion' AND (${series.total} IS NULL OR ${series.total} >
  (SELECT count(*) FROM movements x WHERE x.series_id = ${series.id}) + (SELECT count(*) FROM series_skips k WHERE k.series_id = ${series.id}))`;

/** Everything the Inicio and Agenda endpoints need for one user, loaded once. Inflation is shared by everyone. */
export async function context(d: Db, userId: number) {
  const [accs, statements, seriesRows, skips, infl, setting, monthly] = await Promise.all([
    d.select().from(accounts).where(eq(accounts.userId, userId)),
    d.select().from(cardStatements).where(eq(cardStatements.userId, userId)),
    // Series with skips too, so a skipped month of a fully stored cut series can still be listed (and undone).
    rows(d, userId, sql`${m.seriesId} IN (SELECT ${series.id} FROM ${series} WHERE ${expandableSeries} OR (${series.kind} = 'repeticion' AND EXISTS (SELECT 1 FROM series_skips k WHERE k.series_id = ${series.id})))`),
    d.select().from(seriesSkips).where(eq(seriesSkips.userId, userId)),
    d.select({ month: inflation.month, kind: inflation.kind, pctBp: inflation.pctBp }).from(inflation),
    d.select({ mode: userSettings.inflationAdjust }).from(userSettings).where(eq(userSettings.userId, userId)).get(),
    // Every stored row of the user's monthly series (index, month, status): where each copied amount was priced.
    d
      .select({ seriesId: m.seriesId, seriesIndex: m.seriesIndex, date: m.date, status: m.status })
      .from(m)
      .innerJoin(series, eq(series.id, m.seriesId))
      .where(and(eq(m.userId, userId), eq(series.kind, "repeticion"))),
  ]);
  const overrides: Record<number, Overrides> = {};
  for (const s of statements) (overrides[s.accountId] ??= {})[s.month] = { closing: s.closingDate, due: s.dueDate };
  const byId = new Map(accs.map((a) => [a.id, a]));
  const cashDateOf = (r: AgendaRow, date: IsoDate) => {
    const a = byId.get(r.accountId);
    return a ? cashDateFor(date, a, 0, overrides[a.id]) : date;
  };
  const skipSet = new Set(skips.map((k) => skipKey(k.seriesId, k.seriesIndex)));
  const stored = seriesRows as (AgendaRow & SeriesRow)[];
  const mode: AdjustMode = setting?.mode ?? "none";
  const bySeries = new Map<number, typeof monthly>();
  for (const r of monthly) bySeries.set(r.seriesId!, [...(bySeries.get(r.seriesId!) ?? []), r]);
  // A virtual occurrence copies the latest stored row; a stored previsto row of a fixed series keeps the amount of
  // the latest confirmed month before it, or of the series' first month.
  // shortcut: an edit "from this month on" re-prices later rows in the month edited, which is not tracked; the base stays the confirmed/first month.
  const baseMonthOf = (r: AgendaRow) => {
    const list = (bySeries.get(r.seriesId ?? -1) ?? []).sort((a, b) => a.seriesIndex! - b.seriesIndex!);
    if (!list.length) return null;
    if (r.virtual) return list.at(-1)!.date.slice(0, 7);
    const confirmed = list.filter((x) => x.status === "real" && x.seriesIndex! < r.seriesIndex!).at(-1);
    return (confirmed ?? list[0]!).date.slice(0, 7);
  };
  return {
    userId,
    accs,
    overrides,
    inflation: infl as InflationRow[],
    inflationAdjust: mode,
    /** Virtual occurrences (never stored, not skipped) with a cash date up to `until`, past ones included. */
    virtual: (until: IsoDate): AgendaRow[] => expandSeries(stored, skipSet, until, cashDateOf).map((r) => ({ ...r, id: null })),
    /** Skipped occurrences with a cash date in [from, until]: the same expansion, keeping only what was skipped. */
    skipped: (from: IsoDate, until: IsoDate): AgendaRow[] =>
      expandSeries(stored, new Set(), until, cashDateOf).filter((r) => r.cashDate >= from && skipSet.has(skipKey(r.seriesId, r.seriesIndex))),
    /** Flags the pending stored rows whose omission cannot be undone: one-offs and the first stored month of a series. */
    markSkipFinal: (list: AgendaRow[]): AgendaRow[] =>
      list.map((r) =>
        r.id !== null && r.status !== "real" && (r.seriesKind !== "repeticion" || bySeries.get(r.seriesId!)!.every((x) => x.seriesIndex! >= r.seriesIndex!))
          ? { ...r, skipFinal: true }
          : r),
    /** Future recurring amounts inflated as the user's setting says; everything else unchanged. */
    adjust: (list: AgendaRow[], today: IsoDate): AgendaRow[] => adjustRows(list, mode, infl as InflationRow[], today, baseMonthOf),
  };
}

export type Ctx = Awaited<ReturnType<typeof context>>;

/** Real balances on `asOf` (cash date), summed in SQL. */
export async function balancesAt(d: Db, ctx: Pick<Ctx, "userId" | "accs">, asOf: IsoDate) {
  const agg = await d
    .select({ kind: m.kind, accountId: m.accountId, toAccountId: m.toAccountId, currency: m.currency, amountCents: sql<number>`sum(${m.amountCents})` })
    .from(m)
    .where(and(eq(m.userId, ctx.userId), eq(m.status, "real"), lte(m.cashDate, asOf)))
    .groupBy(m.kind, m.accountId, m.toAccountId, m.currency);
  return balances(agg as FlowRow[], ctx.accs);
}

/** Payments linked to each card statement (statementKey → cents), summed in SQL. */
export async function paidMap(d: Db, userId: number): Promise<Map<string, number>> {
  const agg = await d
    .select({ cardId: m.toAccountId, due: m.statementDueDate, cents: sql<number>`sum(${m.amountCents})` })
    .from(m)
    .where(and(eq(m.userId, userId), isNotNull(m.statementDueDate)))
    .groupBy(m.toAccountId, m.statementDueDate);
  return new Map(agg.map((p) => [statementKey(p.cardId!, p.due!), p.cents]));
}

/**
 * Rows of card statements due before `before` that payments don't cover yet, so an overdue statement shows (and
 * weighs) in Agenda even when all its rows are real. Candidates come from one SUM … GROUP BY.
 * shortcut: virtual monthly charges on a card are not part of this check (they show on their own as pending), and
 * only the 40 most recent unpaid statements are read; enough unless years of statements go unpaid.
 */
export async function unpaidRows(d: Db, ctx: Ctx, paid: Map<string, number>, before: IsoDate): Promise<AgendaRow[]> {
  const cards = ctx.accs.filter((a) => a.kind === "tarjeta").map((a) => a.id);
  if (!cards.length) return [];
  const agg = await d
    .select({ cardId: m.accountId, due: m.cashDate, total: sql<number>`sum(CASE ${m.kind} WHEN 'gasto' THEN ${m.amountCents} WHEN 'ingreso' THEN -${m.amountCents} ELSE 0 END)` })
    .from(m)
    .where(and(eq(m.userId, ctx.userId), inArray(m.accountId, cards), lt(m.cashDate, before), eq(m.currency, "ARS")))
    .groupBy(m.accountId, m.cashDate);
  const owed = agg
    .filter((s) => s.total - (paid.get(statementKey(s.cardId, s.due)) ?? 0) > 0)
    .sort((a, b) => b.due.localeCompare(a.due))
    .slice(0, 40);
  if (!owed.length) return [];
  return rows(d, ctx.userId, or(...owed.map((s) => and(eq(m.accountId, s.cardId), eq(m.cashDate, s.due)))));
}

/** Month-by-month net from the current month: every row from last month on (salary can count a month later) plus pending ones. */
async function project(d: Db, ctx: Ctx, today: IsoDate, months: number) {
  const first = today.slice(0, 7);
  const until = monthRange(addMonth(first, months - 1)).to;
  const [bal, stored] = await Promise.all([
    balancesAt(d, ctx, today),
    rows(d, ctx.userId, and(lte(m.cashDate, until), or(gte(m.cashDate, `${addMonth(first, -1)}-01`), eq(m.status, "previsto")))),
  ]);
  const all = ctx.adjust([...stored, ...ctx.virtual(until)], today);
  // What inflation added to each month's net (ingresos up, gastos down), and whether a month lacked data.
  const delta = new Map<string, { cents: number; missing: boolean }>();
  for (const r of all) {
    if (r.nominalCents === undefined) continue;
    const k = summaryMonth(r), e = delta.get(k) ?? { cents: 0, missing: false };
    e.cents += (r.kind === "ingreso" ? 1 : -1) * (r.amountCents - r.nominalCents);
    e.missing ||= !!r.inflationMissing;
    delta.set(k, e);
  }
  const ms = projection(all, ctx.accs, first, months, today).map((x) => {
    const e = delta.get(x.month);
    return { ...x, inflationDeltaCents: e?.cents ?? 0, inflationMissing: e?.missing ?? false };
  });
  return { bal, months: ms };
}

const monthQ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional();
const monthsQ = z.coerce.number().int().min(1).max(36).default(12);

export const summaryRoutes = new Hono<AppEnv>()
  .get("/summary", async (c) => {
    const today = todayAR();
    const current = today.slice(0, 7);
    const q = monthQ.safeParse(c.req.query("month"));
    if (!q.success) throw fail(400, "Mes inválido (AAAA-MM)");
    const month = q.data ?? current;
    const acc = z.coerce.number().int().positive().optional().safeParse(c.req.query("accountId") || undefined);
    if (!acc.success) throw fail(400, "Cuenta inválida");
    const d = db(c);
    const ctx = await context(d, uid(c));
    const { to } = monthRange(month);
    // Two months back: the previous month's summary can include salary paid the month before it.
    const from = `${addMonth(month, -2)}-01`;
    // Plus rows bought this month or last one but paid later (cuotas), for "Consumiste".
    const boughtFrom = `${addMonth(month, -1)}-01`;
    const stored = await rows(d, ctx.userId, or(and(gte(m.cashDate, from), lte(m.cashDate, to)), and(gte(m.date, boughtFrom), lte(m.date, to))));
    const virtual = ctx.virtual(monthRange(addMonth(month, 2)).to).filter((r) => (r.cashDate >= from && r.cashDate <= to) || (r.date >= boughtFrom && r.date <= to));
    // Movimientos asks for one account's numbers (a card's "Consumiste en la tarjeta").
    const all = ctx.adjust([...stored, ...virtual], today).filter((r) => acc.data === undefined || r.accountId === acc.data);
    const summary = monthlySummary(all, month);
    const previous = monthlySummary(all, addMonth(month, -1));

    // What is left that month (its net, not a running balance): real for past months, projected from this one on.
    let end: { cents: number; kind: "real" | "proyectado" };
    let bal;
    if (month < current) {
      bal = await balancesAt(d, ctx, today);
      end = { cents: summary.netCents, kind: "real" };
    } else {
      const months = (Number(month.slice(0, 4)) - Number(current.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(current.slice(5)) + 1;
      const p = await project(d, ctx, today, Math.min(months, 36));
      bal = p.bal;
      end = { cents: p.months.at(-1)!.netCents, kind: "proyectado" };
    }
    const cpi = rateFor(month, ctx.inflation);
    // The month in progress is compared up to the same day; any other month, whole against whole.
    const toDate = month === current ? toDateSummary(all, today) : null;
    const [consumo, consumoPrev] = toDate ? [toDate.consumisteCents, toDate.consumistePrevCents] : [summary.consumisteCents, previous.consumisteCents];
    const [gasto, gastoPrev] = toDate ? [toDate.gastoCents, toDate.gastoPrevCents] : [summary.gastosMyShareCents, previous.gastosMyShareCents];
    bal = await withInvested(d, ctx.userId, ctx.accs, bal);
    // Inicio's first steps show until the user records a gasto or ingreso.
    const started = !!(await d.select({ id: m.id }).from(m).where(and(eq(m.userId, ctx.userId), inArray(m.kind, ["gasto", "ingreso"]))).limit(1).get());
    return c.json({
      month,
      today,
      started,
      kpis: {
        disponibleCents: bal.byBucket.disponible,
        invertidoCents: bal.byBucket.invertido,
        prestadoCents: bal.byBucket.prestado,
        gastoCents: summary.gastosMyShareCents,
        gastoPrevCents: previous.gastosMyShareCents,
        gastoChangeBp: gastoPrev > 0 ? Math.round((gasto / gastoPrev - 1) * 10_000) : null,
        gastoRealChangeBp: realChangeBp(gasto, gastoPrev, cpi?.pctBp ?? null),
        consumisteCents: summary.consumisteCents,
        consumoChangeBp: consumoPrev > 0 ? Math.round((consumo / consumoPrev - 1) * 10_000) : null,
        consumoRealChangeBp: realChangeBp(consumo, consumoPrev, cpi?.pctBp ?? null),
        toDate,
        cpi,
        ingresosCents: summary.ingresosCents,
        finDeMes: end,
        inflationAdjust: ctx.inflationAdjust,
        // Some amount of this month was inflated (the UI tags the numbers).
        adjusted: all.some((r) => r.nominalCents !== undefined && summaryMonth(r) === month),
      },
      summary,
    });
  })
  .get("/projection", async (c) => {
    const q = monthsQ.safeParse(c.req.query("months"));
    if (!q.success) throw fail(400, "months debe ser un número entre 1 y 36");
    const months = q.data;
    const d = db(c);
    const ctx = await context(d, uid(c));
    const p = await project(d, ctx, todayAR(), months);
    const firstNegative = p.months.find((x) => x.negative)?.month ?? null;
    // inCents/outCents/endCents/openingCents/firstNegative: compat for the pre-redesign Inicio; drop once the UI reads netCents.
    return c.json({
      months: p.months.map((x) => ({ ...x, inCents: x.ingresosCents, outCents: x.egresosCents, endCents: x.netCents })),
      firstNegative,
      openingCents: p.bal.byBucket.disponible,
      inflationAdjust: ctx.inflationAdjust,
    });
  })
  // "Te alcanza": Disponible today against planned ingresos, the essential level (last 3 closed months) and
  // non-essential card installments, 24 months ahead; plus how long Disponible lasts with no income.
  .get("/runway", async (c) => {
    const today = todayAR(), first = today.slice(0, 7);
    const d = db(c);
    const ctx = await context(d, uid(c));
    const closed = [-3, -2, -1].map((n) => addMonth(first, n));
    const until = monthRange(addMonth(first, 23)).to;
    const [bal, past, future] = await Promise.all([
      balancesAt(d, ctx, today),
      rows(d, ctx.userId, and(eq(m.kind, "gasto"), eq(m.status, "real"), gte(m.cashDate, `${closed[0]}-01`), lte(m.cashDate, monthRange(closed[2]!).to))),
      rows(d, ctx.userId, and(lte(m.cashDate, until), or(eq(m.status, "previsto"), gte(m.cashDate, today)))),
    ]);
    const level = essentialLevel(past, closed);
    const flows = plannedFlows(ctx.adjust([...future, ...ctx.virtual(until)], today), first, 24, today);
    return c.json({ today, closedMonths: closed, inflationAdjust: ctx.inflationAdjust, ...runway(bal.byBucket.disponible, level, flows, today) });
  })
  .get("/balances", async (c) => {
    const today = todayAR();
    const d = db(c);
    const ctx = await context(d, uid(c));
    const cards = ctx.accs.filter((a) => a.kind === "tarjeta");
    const cardIds = cards.map((a) => a.id);
    const until = monthRange(addMonth(today.slice(0, 7), 1)).to;
    const [bal, paid, purchases, upcoming] = await Promise.all([
      // Invertido accounts: cash plus the market value of their positions.
      balancesAt(d, ctx, today).then((b) => withInvested(d, ctx.userId, ctx.accs, b)),
      paidMap(d, ctx.userId),
      cardIds.length
        ? d
            .select({ cardId: m.accountId, cents: sql<number>`sum(CASE ${m.kind} WHEN 'gasto' THEN ${m.amountCents} WHEN 'ingreso' THEN -${m.amountCents} ELSE 0 END)` })
            .from(m)
            .where(and(eq(m.userId, ctx.userId), inArray(m.accountId, cardIds), lte(m.date, today), eq(m.currency, "ARS")))
            .groupBy(m.accountId)
        : [],
      cardIds.length ? rows(d, ctx.userId, and(inArray(m.accountId, cardIds), gte(m.cashDate, today), lte(m.cashDate, until))) : [],
    ]);
    const owed = statements([...(await unpaidRows(d, ctx, paid, today)), ...upcoming, ...ctx.virtual(until).filter((r) => cardIds.includes(r.accountId))], ctx.accs, paid);
    let cardsPendingCents = 0;
    const cardList = cards.map((card) => {
      const unpaid = owed.filter((s) => s.cardId === card.id && s.outstandingCents > 0);
      // Pending now: every overdue statement plus the next one due.
      const nextUpcoming = unpaid.find((s) => s.dueDate >= today);
      cardsPendingCents += unpaid.filter((s) => s.dueDate < today || s === nextUpcoming).reduce((n, s) => n + s.outstandingCents, 0);
      const payments = [...paid].filter(([k]) => k.startsWith(`${card.id}:`)).reduce((n, [, v]) => n + v, 0);
      const bought = purchases.find((p) => p.cardId === card.id)?.cents ?? 0;
      return {
        id: card.id,
        name: card.name,
        debtCents: Math.max(0, bought - payments),
        nextDueDate: unpaid[0]?.dueDate ?? null,
        nextDueCents: unpaid[0]?.outstandingCents ?? 0,
        paysFromAccountId: card.paysFromAccountId,
      };
    });
    const accountList = ctx.accs
      .filter((a) => a.kind !== "tarjeta" && a.active)
      .map((a) => ({ id: a.id, name: a.name, kind: a.kind, bucket: a.bucket, currency: a.currency, balanceCents: (a.currency === "ARS" ? bal.byAccount : bal.byAccountForeign)[a.id] ?? 0,
        ...(a.bucket === "invertido" ? { cashCents: (a.currency === "ARS" ? (bal.cash ?? bal.byAccount) : bal.byAccountForeign)[a.id] ?? 0 } : {}),
        // A dollar account's positions are valued in pesos and do count in the totals.
        ...(a.currency !== "ARS" && bal.byAccount[a.id] ? { investedCents: bal.byAccount[a.id] } : {}) }));
    return c.json({
      accounts: accountList,
      cards: cardList,
      buckets: bal.byBucket,
      totalDisponibleCents: bal.byBucket.disponible,
      cardsPendingCents,
      availableAfterCardsCents: bal.byBucket.disponible - cardsPendingCents,
    });
  });

