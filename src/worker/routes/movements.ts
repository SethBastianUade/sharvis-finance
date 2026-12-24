import { and, desc, eq, gte, inArray, lte, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import { z } from "zod";
import { arsFromUsd } from "../../shared/fx";
import { isIsoDate, monthRange, todayAR } from "../../shared/dates";
import { patchRow, planMovement, type Kind } from "../../shared/movements";
import { fold } from "../../shared/text";
import * as schema from "../db/schema";
import { accounts, concepts, groups, MOVEMENT_KINDS, MOVEMENT_STATUSES, movements as t, series, seriesSkips } from "../db/schema";
import { loadOverrides } from "../cards";
import { getOficial } from "../fx";
import { db, uid, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";

type Db = DrizzleD1Database<typeof schema>;

const iso = z.string().refine(isIsoDate, "Fecha inválida (AAAA-MM-DD)");
const id = z.number().int().positive();
const share = z
  .object({ mode: z.enum(["pct", "amount"]), value: z.number().min(0) })
  .refine((s) => (s.mode === "pct" ? s.value <= 100 : Number.isInteger(s.value)), "Mi parte: porcentaje 0–100 o monto en centavos");
const amount = z.number().int().refine((n) => n !== 0, "El monto no puede ser cero");

const usdCents = z.number().int().positive("El monto en dólares tiene que ser mayor a cero");

const create = z.object({
  kind: z.enum(MOVEMENT_KINDS),
  status: z.enum(MOVEMENT_STATUSES).default("real"),
  date: iso,
  accountId: id,
  toAccountId: id.nullish(),
  conceptId: id.nullish(),
  // Either pesos (amountCents) or a card purchase in dollars (origCurrency + origAmountCents, valued at the official rate).
  amountCents: amount.optional(),
  origCurrency: z.literal("USD", { message: "Solo se admite USD" }).optional(),
  origAmountCents: usdCents.optional(),
  share: share.optional(),
  installments: z.number().int().min(1).max(60).optional(),
  repeat: z.object({ mode: z.enum(["none", "monthly", "months"]), months: z.number().int().min(1).max(120).optional() }).optional(),
  note: z.string().trim().max(500).nullish(),
}).refine((v) => (v.origCurrency ? v.origAmountCents !== undefined && v.amountCents === undefined : v.amountCents !== undefined && v.origAmountCents === undefined), {
  message: "Indicá el monto en pesos, o en dólares con origCurrency y origAmountCents",
});

const patch = z.object({
  status: z.enum(MOVEMENT_STATUSES).optional(),
  date: iso.optional(),
  accountId: id.optional(),
  toAccountId: id.nullish(),
  conceptId: id.nullish(),
  amountCents: amount.optional(),
  origAmountCents: usdCents.optional(),
  share: share.optional(),
  note: z.string().trim().max(500).nullish(),
});

const listQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM)").optional(),
  from: iso.optional(),
  to: iso.optional(),
  kind: z.enum(MOVEMENT_KINDS).optional(),
  status: z.enum(MOVEMENT_STATUSES).optional(),
  accountId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(100).optional(),
  groupId: z.coerce.number().int().positive().optional(),
  // "cash" filters the range on cash_date, like the monthly summary (card purchases land in the month they are paid).
  by: z.enum(["date", "cash"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

// D1 has no unaccent and its lower() is ASCII only. Inlined as literals: bound params are capped at 100 per query.
const ACCENTS = [["a", "áàâäã"], ["e", "éèêë"], ["i", "íìîï"], ["o", "óòôöõ"], ["u", "úùûü"], ["n", "ñ"], ["c", "ç"]]
  .flatMap(([plain, marked]) => [...marked!, ...marked!.toUpperCase()].map((from) => [plain!, from]));
const folded = (col: AnyColumn) => ACCENTS.reduce((x, [to, from]) => sql`replace(${x}, ${sql.raw(`'${from}', '${to}'`)})`, sql`lower(${col})`);
// instr, not LIKE: D1 rejects LIKE patterns over 50 bytes, and here % and _ are literal with no escaping.
const contains = (col: AnyColumn, q: string) => sql`instr(${folded(col)}, ${q}) > 0`;

const scopeOf = (v: string | undefined) => {
  if (v === undefined || v === "one" || v === "future") return v ?? "one";
  throw fail(400, "scope debe ser one o future");
};

/** Checks the accounts and concept a movement points to belong to the user, and returns its account. */
export async function resolveRefs(
  d: Db,
  userId: number,
  kind: Kind,
  refs: { accountId: number; toAccountId?: number | null; conceptId?: number | null },
  requireActive: boolean,
  /** Only a card payment (a transfer linked to a statement) may go to a card. */
  cardPayment = false,
) {
  const ids = [refs.accountId, ...(kind === "transfer" && refs.toAccountId ? [refs.toAccountId] : [])];
  const found = await d.select().from(accounts).where(and(inArray(accounts.id, ids), eq(accounts.userId, userId)));
  const account = found.find((a) => a.id === refs.accountId);
  if (!account) throw fail(400, "Cuenta inexistente");
  if (requireActive && !account.active) throw fail(400, "La cuenta está desactivada");
  if ((kind === "transfer" || kind === "ajuste") && account.kind === "tarjeta") {
    throw fail(400, "Las transferencias y ajustes no van sobre una tarjeta");
  }
  if (kind === "transfer") {
    const to = found.find((a) => a.id === refs.toAccountId);
    if (!to || to.id === account.id) throw fail(400, "Elegí una cuenta destino distinta de la de origen");
    // A payment must be linked to its statement, so Agenda knows what it covers; it is made from there.
    if (to.kind === "tarjeta" && !cardPayment) throw fail(400, "El pago de una tarjeta se registra desde Agenda, en su resumen");
    // shortcut: one amount per movement, so no ARS↔USD transfers; add a second amount when exchange is needed.
    if (to.currency !== account.currency) throw fail(400, "Las transferencias entre monedas distintas todavía no están soportadas");
  }
  if (kind === "gasto" || kind === "ingreso") {
    const concept = refs.conceptId
      ? await d.select().from(concepts).where(and(eq(concepts.id, refs.conceptId), eq(concepts.userId, userId))).get()
      : undefined;
    if (!concept) throw fail(400, "Elegí un concepto");
    const ok = kind === "gasto" ? concept.kind === "gasto" : concept.kind !== "gasto";
    if (!ok) throw fail(400, kind === "gasto" ? "Ese concepto no es de gasto" : "Ese concepto no es de ingreso ni reintegro");
  }
  return account;
}

/** D1 caps a query at 100 bound parameters; a movement row binds 17, so 5 rows per INSERT leaves margin. */
const chunk = <T>(xs: T[], n = 5) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

const toAcc = alias(accounts, "to_acc");

export const movements = new Hono<AppEnv>()
  .get("/", async (c) => {
    const r = listQuery.safeParse(c.req.query());
    if (!r.success) throw fail(400, r.error.issues.map((i) => i.message).join("; "));
    const f = r.data;
    const q = fold(f.q ?? "");
    // A search with no dates looks through every month.
    const range = f.month ? monthRange(f.month) : f.from || f.to || q ? { from: f.from, to: f.to } : monthRange(todayAR().slice(0, 7));
    const col = f.by === "cash" ? t.cashDate : t.date;
    const where: (SQL | undefined)[] = [
      eq(t.userId, uid(c)),
      range.from ? gte(col, range.from) : undefined,
      range.to ? lte(col, range.to) : undefined,
      f.groupId ? eq(concepts.groupId, f.groupId) : undefined,
      f.kind ? eq(t.kind, f.kind) : undefined,
      f.status ? eq(t.status, f.status) : undefined,
      f.accountId ? or(eq(t.accountId, f.accountId), eq(t.toAccountId, f.accountId)) : undefined,
      q ? or(contains(t.note, q), contains(concepts.name, q)) : undefined,
    ];
    const rows = await db(c)
      .select({
        id: t.id, kind: t.kind, status: t.status, date: t.date, cashDate: t.cashDate,
        accountId: t.accountId, accountName: accounts.name, toAccountId: t.toAccountId, toAccountName: toAcc.name,
        conceptId: t.conceptId, conceptName: concepts.name, groupName: groups.name, amountCents: t.amountCents, myShareCents: t.myShareCents,
        currency: t.currency, origCurrency: t.origCurrency, origAmountCents: t.origAmountCents, fxRateE6: t.fxRateE6, seriesId: t.seriesId, seriesIndex: t.seriesIndex, seriesTotal: series.total, seriesKind: series.kind,
        note: t.note, source: t.source, statementDueDate: t.statementDueDate,
      })
      .from(t)
      .innerJoin(accounts, eq(accounts.id, t.accountId))
      .leftJoin(toAcc, eq(toAcc.id, t.toAccountId))
      .leftJoin(concepts, eq(concepts.id, t.conceptId))
      .leftJoin(groups, eq(groups.id, concepts.groupId))
      .leftJoin(series, eq(series.id, t.seriesId))
      .where(and(...where))
      .orderBy(desc(t.date), desc(t.id))
      .limit(f.limit ?? -1);
    return c.json(rows);
  })

  .post("/", async (c) => {
    const data = await parseBody(c, create);
    const d = db(c);
    const userId = uid(c);
    const account = await resolveRefs(d, userId, data.kind, data, true);
    const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
    // A USD purchase is valued in pesos at today's official rate; the cron keeps re-valuing it until the statement is due.
    let usd: { orig: number; rateE6: number } | null = null;
    let amountCents = data.amountCents!;
    if (data.origCurrency) {
      if (account.kind !== "tarjeta" || data.kind !== "gasto") throw fail(400, "Los consumos en dólares son gastos de una tarjeta");
      if ((data.installments ?? 1) > 1) throw fail(400, "Las cuotas no están disponibles para consumos en dólares: cargalo en un solo pago");
      const rate = await getOficial(d);
      if (!rate) throw fail(503, "No pudimos obtener el dólar oficial. Probá de nuevo en un rato.");
      usd = { orig: data.origAmountCents!, rateE6: rate.rateE6 };
      amountCents = arsFromUsd(usd.orig, rate.rateE6);
      if (amountCents < 1) throw fail(400, "El monto en dólares es demasiado chico");
    }
    const plan = planMovement({ ...data, amountCents }, account, todayAR(), overrides);

    // D1 has no interactive transactions and a batch cannot feed one statement's RETURNING into the next,
    // so the series is inserted first and removed again if the rows fail.
    let seriesId: number | null = null;
    if (plan.series) [{ id: seriesId }] = (await d.insert(series).values({ ...plan.series, userId }).returning({ id: series.id })) as [{ id: number }];

    const values = plan.rows.map((r) => ({
      userId,
      kind: data.kind,
      status: r.status,
      date: r.date,
      cashDate: r.cashDate,
      accountId: account.id,
      toAccountId: data.kind === "transfer" ? data.toAccountId! : null,
      conceptId: data.kind === "gasto" || data.kind === "ingreso" ? data.conceptId! : null,
      amountCents: r.amountCents,
      myShareCents: r.myShareCents,
      currency: account.currency,
      origCurrency: usd ? ("USD" as const) : null,
      origAmountCents: usd?.orig ?? null,
      fxRateE6: usd?.rateE6 ?? null,
      seriesId,
      seriesIndex: r.seriesIndex,
      note: data.note ?? null,
      source: "manual" as const,
    }));
    try {
      const inserts = chunk(values).map((v) => d.insert(t).values(v).returning({ id: t.id }));
      const results = await d.batch(inserts as [(typeof inserts)[0], ...typeof inserts]);
      return c.json({ ids: results.flat().map((r) => r.id) }, 201);
    } catch (e) {
      if (seriesId !== null) await d.delete(series).where(eq(series.id, seriesId));
      throw e;
    }
  })

  .patch("/:id", async (c) => {
    const movementId = idParam(c);
    const scope = scopeOf(c.req.query("scope"));
    const data = await parseBody(c, patch);
    const d = db(c);
    const userId = uid(c);
    const row = await d
      .select({ m: t, seriesKind: series.kind })
      .from(t)
      .leftJoin(series, eq(series.id, t.seriesId))
      .where(and(eq(t.id, movementId), eq(t.userId, userId)))
      .get();
    if (!row) throw fail(404, "Movimiento inexistente");
    const m = row.m;
    const future = scope === "future" && m.seriesId !== null;
    if (future && data.date) throw fail(400, "La fecha se cambia de a un movimiento (scope=one)");

    const refs = {
      accountId: data.accountId ?? m.accountId,
      toAccountId: "toAccountId" in data ? data.toAccountId : m.toAccountId,
      conceptId: "conceptId" in data ? data.conceptId : m.conceptId,
    };
    const account = await resolveRefs(d, userId, m.kind, refs, data.accountId !== undefined, m.statementDueDate !== null);

    if (m.origCurrency && (data.amountCents !== undefined || account.kind !== "tarjeta")) throw fail(400, "Un consumo en dólares se edita en dólares y sigue en una tarjeta");
    if (data.origAmountCents !== undefined && !m.origCurrency) throw fail(400, "Solo los consumos en dólares tienen monto en dólares");
    let usd: { orig: number; rateE6: number; amountCents: number } | null = null;
    if (data.origAmountCents !== undefined && data.origAmountCents !== m.origAmountCents) {
      const rate = await getOficial(d);
      if (!rate) throw fail(503, "No pudimos obtener el dólar oficial. Probá de nuevo en un rato.");
      usd = { orig: data.origAmountCents, rateE6: rate.rateE6, amountCents: arsFromUsd(data.origAmountCents, rate.rateE6) };
    }

    const targets = future
      ? await d.select().from(t).where(and(eq(t.userId, userId), eq(t.seriesId, m.seriesId!), gte(t.seriesIndex, m.seriesIndex!)))
      : [m];
    const common = {
      ...(data.status && { status: data.status }),
      ...("note" in data && { note: data.note ?? null }),
      accountId: account.id,
      toAccountId: m.kind === "transfer" ? refs.toAccountId! : null,
      conceptId: m.kind === "gasto" || m.kind === "ingreso" ? refs.conceptId! : null,
      currency: account.currency,
    };
    // Rows that end up with the same values share one UPDATE, keeping the batch small (cuotas usually collapse to one).
    const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
    const groups = new Map<string, { set: object; ids: number[] }>();
    for (const r of targets) {
      const set = { ...common, ...patchRow(r, usd ? { ...data, amountCents: usd.amountCents } : data, account, m.kind, row.seriesKind, overrides), ...(usd && { origAmountCents: usd.orig, fxRateE6: usd.rateE6 }) };
      const key = JSON.stringify(set);
      const g = groups.get(key) ?? groups.set(key, { set, ids: [] }).get(key)!;
      g.ids.push(r.id);
    }
    const updates = [...groups.values()].map((g) => d.update(t).set(g.set).where(inArray(t.id, g.ids)));
    await d.batch(updates as [(typeof updates)[0], ...typeof updates]);
    return c.json({ updated: targets.length });
  })

  .delete("/:id", async (c) => {
    const movementId = idParam(c);
    const scope = scopeOf(c.req.query("scope"));
    const d = db(c);
    const userId = uid(c);
    const found = await d
      .select({ m: t, seriesKind: series.kind })
      .from(t)
      .leftJoin(series, eq(series.id, t.seriesId))
      .where(and(eq(t.id, movementId), eq(t.userId, userId)))
      .get();
    if (!found) throw fail(404, "Movimiento inexistente");
    const m = found.m;
    const future = scope === "future" && m.seriesId !== null;
    const del = d
      .delete(t)
      .where(and(eq(t.userId, userId), future ? and(eq(t.seriesId, m.seriesId!), gte(t.seriesIndex, m.seriesIndex!)) : eq(t.id, movementId)))
      .returning({ id: t.id });
    if (m.seriesId === null) return c.json({ deleted: (await del).length });

    const sid = m.seriesId;
    const [deleted] = await d.batch([
      del,
      // Cutting a series from here on also ends it, so an endless repetition stops being projected.
      ...(future ? [d.update(series).set({ total: m.seriesIndex! - 1 }).where(eq(series.id, sid))] : []),
      // A monthly occurrence deleted on its own is remembered as skipped, so it doesn't come back as pending.
      ...(!future && found.seriesKind === "repeticion" ? [d.insert(seriesSkips).values({ seriesId: sid, userId, seriesIndex: m.seriesIndex! }).onConflictDoNothing()] : []),
      d.delete(series).where(and(eq(series.id, sid), sql`NOT EXISTS (SELECT 1 FROM ${t} WHERE ${t.seriesId} = ${sid})`)),
    ]);
    return c.json({ deleted: deleted.length });
  });
