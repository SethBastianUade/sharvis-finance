// Inicio: KPIs, the month summary and the 12-month projection. Reads stay few and small: accounts, card
// corrections, endless series heads, one range of movements and balances as SUM … GROUP BY (≈7 queries).
import { and, eq, gt, gte, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { Hono } from "hono";
import { z } from "zod";
import { addMonth, monthRange, todayAR, type IsoDate } from "../../shared/dates";
import { rateFor, realChangeBp, type InflationRow } from "../../shared/inflation";
import { cashDateFor } from "../../shared/movements";
import { balances, expandSeries, monthlySummary, projection, type EndlessRow, type FlowRow, type SummaryRow } from "../../shared/summary";
import type { Overrides } from "../../shared/cards";
import * as schema from "../db/schema";
import { accounts, cardStatements, concepts, groups, inflation, movements as m, series } from "../db/schema";
import { db, type AppEnv } from "../env";
import { fail } from "../http";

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
  conceptKind: concepts.kind,
  groupId: groups.id,
  groupName: groups.name,
  essential: groups.essential,
  appliesNextMonth: concepts.appliesNextMonth,
  seriesId: m.seriesId,
};

type Raw = Omit<SummaryRow, "essential" | "appliesNextMonth"> & { essential: boolean | null; appliesNextMonth: boolean | null; seriesId: number | null };
const clean = (r: Raw): SummaryRow & { seriesId: number | null } => ({ ...r, essential: !!r.essential, appliesNextMonth: !!r.appliesNextMonth });

async function rows(d: Db, where: SQL | undefined) {
  const raw = await d
    .select(rowCols)
    .from(m)
    .leftJoin(concepts, eq(concepts.id, m.conceptId))
    .leftJoin(groups, eq(groups.id, concepts.groupId))
    .where(where);
  return raw.map(clean);
}

/** Everything both endpoints need, loaded once. */
async function context(d: Db) {
  const [accs, statements, endless, infl] = await Promise.all([
    d.select().from(accounts),
    d.select().from(cardStatements),
    // Latest stored row of each series that repeats with no end.
    d
      .select(rowCols)
      .from(m)
      .innerJoin(series, eq(series.id, m.seriesId))
      .leftJoin(concepts, eq(concepts.id, m.conceptId))
      .leftJoin(groups, eq(groups.id, concepts.groupId))
      .where(and(isNull(series.total), eq(m.seriesIndex, sql`(SELECT max(x.series_index) FROM movements x WHERE x.series_id = ${m.seriesId})`))),
    d.select({ month: inflation.month, kind: inflation.kind, pctBp: inflation.pctBp }).from(inflation),
  ]);
  const overrides: Record<number, Overrides> = {};
  for (const s of statements) (overrides[s.accountId] ??= {})[s.month] = { closing: s.closingDate, due: s.dueDate };
  const byId = new Map(accs.map((a) => [a.id, a]));
  const cashDateOf = (r: EndlessRow, date: IsoDate) => {
    const a = byId.get(r.accountId);
    return a ? cashDateFor(date, a, 0, overrides[a.id]) : date;
  };
  const heads = endless.map(clean) as EndlessRow[];
  return { accs, inflation: infl as InflationRow[], virtual: (until: IsoDate) => expandSeries(heads, until, cashDateOf) };
}

type Ctx = Awaited<ReturnType<typeof context>>;

/** Real balances on `asOf` (cash date), summed in SQL. */
async function balancesAt(d: Db, ctx: Ctx, asOf: IsoDate) {
  const agg = await d
    .select({ kind: m.kind, accountId: m.accountId, toAccountId: m.toAccountId, currency: m.currency, amountCents: sql<number>`sum(${m.amountCents})` })
    .from(m)
    .where(and(eq(m.status, "real"), lte(m.cashDate, asOf)))
    .groupBy(m.kind, m.accountId, m.toAccountId, m.currency);
  return balances(agg as FlowRow[], ctx.accs);
}

/** Projection from today: rows due after today, overdue "previsto" rows, and endless series from this month on. */
async function project(d: Db, ctx: Ctx, today: IsoDate, months: number) {
  const first = today.slice(0, 7);
  const until = monthRange(addMonth(first, months - 1)).to;
  const [bal, stored] = await Promise.all([
    balancesAt(d, ctx, today),
    rows(d, and(lte(m.cashDate, until), or(gt(m.cashDate, today), eq(m.status, "previsto")))),
  ]);
  const future = [...stored, ...ctx.virtual(until).filter((r) => r.cashDate >= `${first}-01`)];
  return { bal, ...projection(bal.byBucket.disponible, future, ctx.accs, first, months) };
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
    const d = db(c);
    const ctx = await context(d);
    const { to } = monthRange(month);
    // Two months back: the previous month's summary can include salary paid the month before it.
    const from = `${addMonth(month, -2)}-01`;
    const stored = await rows(d, and(gte(m.cashDate, from), lte(m.cashDate, to)));
    const all = [...stored, ...ctx.virtual(to).filter((r) => r.cashDate >= from)];
    const summary = monthlySummary(all, month);
    const previous = monthlySummary(all, addMonth(month, -1));

    // End-of-month Disponible: real for past months, projected for this one and the ones ahead.
    let end: { cents: number; kind: "real" | "proyectado" };
    let bal;
    if (month < current) {
      const [now, then] = await Promise.all([balancesAt(d, ctx, today), balancesAt(d, ctx, to)]);
      bal = now;
      end = { cents: then.byBucket.disponible, kind: "real" };
    } else {
      const months = (Number(month.slice(0, 4)) - Number(current.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(current.slice(5)) + 1;
      const p = await project(d, ctx, today, Math.min(months, 36));
      bal = p.bal;
      end = { cents: p.months.at(-1)!.endCents, kind: "proyectado" };
    }
    const cpi = rateFor(month, ctx.inflation);
    return c.json({
      month,
      today,
      kpis: {
        disponibleCents: bal.byBucket.disponible,
        invertidoCents: bal.byBucket.invertido,
        prestadoCents: bal.byBucket.prestado,
        gastoCents: summary.gastosMyShareCents,
        gastoPrevCents: previous.gastosMyShareCents,
        gastoChangeBp: previous.gastosMyShareCents > 0 ? Math.round((summary.gastosMyShareCents / previous.gastosMyShareCents - 1) * 10_000) : null,
        gastoRealChangeBp: realChangeBp(summary.gastosMyShareCents, previous.gastosMyShareCents, cpi?.pctBp ?? null),
        cpi,
        ingresosCents: summary.ingresosCents,
        finDeMes: end,
      },
      summary,
    });
  })
  .get("/projection", async (c) => {
    const q = monthsQ.safeParse(c.req.query("months"));
    if (!q.success) throw fail(400, "months debe ser un número entre 1 y 36");
    const months = q.data;
    const d = db(c);
    const ctx = await context(d);
    const p = await project(d, ctx, todayAR(), months);
    return c.json({ openingCents: p.bal.byBucket.disponible, months: p.months, firstNegative: p.firstNegative });
  });

