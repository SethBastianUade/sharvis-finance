// Agenda: Vencimientos (overdue + upcoming, card statements as one line) and Semana a semana, plus confirming
// or skipping what was expected and paying card statements. Same balance rule as Inicio: only real rows count;
// overdue pending ones (and unpaid statements) are assumed to happen today.
import { and, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { dueItems, historyDays, toLines, weeklyBlocks, type AgendaRow } from "../../shared/agenda";
import { addDays, addMonth, addMonths, isIsoDate, monthRange, todayAR } from "../../shared/dates";
import { cashDateFor, patchRow } from "../../shared/movements";
import { statementAmount, statementKey } from "../../shared/summary";
import { accounts, CURRENCIES, movements as t, series, seriesSkips } from "../db/schema";
import { loadOverrides } from "../cards";
import { db, uid, type AppEnv } from "../env";
import { fail, parseBody } from "../http";
import { resolveRefs } from "./movements";
import { balancesAt, context, paidMap, rows, unpaidRows, type Db } from "./summary";

const iso = z.string().refine(isIsoDate, "Fecha inválida (AAAA-MM-DD)");
const id = z.number().int().positive();
const corrections = {
  amountCents: z.number().int().refine((n) => n !== 0, "El monto no puede ser cero").optional(),
  date: iso.optional(),
  accountId: id.optional(),
};
const confirmBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("row"), id, ...corrections }),
  z.object({ type: z.literal("virtual"), seriesId: id, seriesIndex: id, ...corrections }),
  // Paying a card statement: a transfer from `fromAccountId` (default: the card's paying account) for `amountCents`
  // (default: what it still owes), on `date` (default: today).
  z.object({ type: z.literal("statement"), accountId: id, dueDate: iso, fromAccountId: id.optional(), amountCents: z.number().int().positive().optional(), date: iso.optional() }),
]);
const skipBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("row"), id }),
  z.object({ type: z.literal("virtual"), seriesId: id, seriesIndex: id }),
]);
const monthQ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional();

/** Stored rows of a monthly series, oldest first, checking that `index` is one of its months and not stored yet. */
async function seriesMonth(d: Db, userId: number, seriesId: number, index: number) {
  const found = await d
    .select({ m: t, kind: series.kind, total: series.total })
    .from(t)
    .innerJoin(series, eq(series.id, t.seriesId))
    .where(and(eq(t.seriesId, seriesId), eq(t.userId, userId)))
    .orderBy(t.seriesIndex);
  if (!found.length || found[0]!.kind !== "repeticion") throw fail(404, "Serie mensual inexistente");
  const first = found[0]!.m, latest = found.at(-1)!.m, total = found[0]!.total;
  if (index < first.seriesIndex! || (total !== null && index > total)) throw fail(400, "Ese mes no es parte de la serie");
  if (found.some((r) => r.m.seriesIndex === index)) throw fail(409, "Ese mes ya está cargado");
  const skipped = await d.select().from(seriesSkips).where(and(eq(seriesSkips.seriesId, seriesId), eq(seriesSkips.seriesIndex, index))).get();
  if (skipped) throw fail(409, "Ese mes está omitido");
  return { first, latest, total, count: found.length };
}

/** Stored rows plus extra ones (unpaid past statements, virtual occurrences), each stored row once. */
function merge(stored: AgendaRow[], unpaid: AgendaRow[], virtual: AgendaRow[]): AgendaRow[] {
  const seen = new Set(stored.map((r) => r.id));
  return [...stored, ...unpaid.filter((r) => !seen.has(r.id)), ...virtual];
}

export const agenda = new Hono<AppEnv>()
  .get("/due", async (c) => {
    const today = todayAR();
    const q = c.req.query("until");
    if (q !== undefined && !isIsoDate(q)) throw fail(400, "until: fecha inválida (AAAA-MM-DD)");
    const until = q ?? monthRange(addMonth(today.slice(0, 7), 1)).to; // through the end of next month
    const d = db(c);
    const ctx = await context(d, uid(c));
    const [bal, stored, paid] = await Promise.all([
      balancesAt(d, ctx, today),
      rows(d, ctx.userId, or(and(eq(t.status, "previsto"), lt(t.cashDate, today)), and(gte(t.cashDate, today), lte(t.cashDate, until)))),
      paidMap(d, ctx.userId),
    ]);
    const unpaid = await unpaidRows(d, ctx, paid, today);
    const due = dueItems(ctx.adjust(ctx.markSkipFinal(merge(stored, unpaid, ctx.virtual(until))), today), ctx.accs, bal.byBucket.disponible, today, until, paid);
    // Omitted months that can be undone: from the start of last month (recent overdue ones) through `until`.
    const skipped = ctx.skipped(monthRange(addMonth(today.slice(0, 7), -1)).from, until).sort((a, b) => a.cashDate.localeCompare(b.cashDate)).map((r) => ({
      seriesId: r.seriesId, seriesIndex: r.seriesIndex, date: r.date, cashDate: r.cashDate, conceptName: r.conceptName, note: r.note, amountCents: r.amountCents, kind: r.kind,
    }));
    return c.json({ today, until, openingCents: bal.byBucket.disponible, inflationAdjust: ctx.inflationAdjust, ...due, skipped });
  })

  // A past month (or the current one through today's confirmed rows) as it happened: real balance running day by day.
  // Today's pending rows stay in Vencimientos only, so nothing is listed twice.
  .get("/history", async (c) => {
    const today = todayAR();
    const q = monthQ.safeParse(c.req.query("month"));
    if (!q.success || !q.data || q.data > today.slice(0, 7)) throw fail(400, "Mes inválido (AAAA-MM, hasta el actual)");
    const { from, to } = monthRange(q.data);
    const until = to < today ? to : today;
    const d = db(c);
    const ctx = await context(d, uid(c));
    const [bal, stored, paid] = await Promise.all([
      balancesAt(d, ctx, addDays(from, -1)),
      rows(d, ctx.userId, and(gte(t.cashDate, from), lte(t.cashDate, until), or(lt(t.cashDate, today), eq(t.status, "real")))),
      paidMap(d, ctx.userId),
    ]);
    const h = historyDays(stored, ctx.accs, bal.byBucket.disponible, today, paid);
    return c.json({ month: q.data, from, until, today, openingCents: bal.byBucket.disponible, ...h });
  })

  .get("/weeks", async (c) => {
    const today = todayAR();
    const q = monthQ.safeParse(c.req.query("month"));
    if (!q.success) throw fail(400, "Mes inválido (AAAA-MM)");
    const month = q.data ?? today.slice(0, 7);
    const { from, to } = monthRange(month);
    const d = db(c);
    const ctx = await context(d, uid(c));
    const [stored, paid] = await Promise.all([
      rows(d, ctx.userId, or(and(gte(t.cashDate, from < today ? from : today), lte(t.cashDate, to)), and(eq(t.status, "previsto"), lt(t.cashDate, today)))),
      paidMap(d, ctx.userId),
    ]);
    const all = ctx.adjust(ctx.markSkipFinal(merge(stored, await unpaidRows(d, ctx, paid, today), ctx.virtual(to))), today);
    let opening: number;
    if (from <= today) {
      opening = (await balancesAt(d, ctx, addDays(from, -1))).byBucket.disponible;
    } else {
      // A month ahead starts where the running Disponible of Vencimientos would be the day before.
      const now = (await balancesAt(d, ctx, today)).byBucket.disponible;
      opening = dueItems(all, ctx.accs, now, today, addDays(from, -1), paid).endCents;
    }
    const carried = toLines(all.filter((r) => r.cashDate < from && r.cashDate < today), ctx.accs, today, paid)
      .filter((l) => l.pending)
      .reduce((s, l) => s + l.pendingCents, 0);
    const blocks = weeklyBlocks(month, all, ctx.accs, opening, today, carried, paid);
    return c.json({ month, today, openingCents: opening, inflationAdjust: ctx.inflationAdjust, blocks });
  })

  .post("/confirm", async (c) => {
    const body = await parseBody(c, confirmBody);
    const d = db(c);
    const userId = uid(c);
    // Confirming means it happened now: a later date would leave a "real" row in the future that looks stuck.
    if (body.type !== "statement" && body.date !== undefined && body.date > todayAR()) throw fail(400, "La fecha no puede ser posterior a hoy: confirmar es marcarlo como pagado.");

    if (body.type === "row") {
      const found = await d
        .select({ m: t, seriesKind: series.kind })
        .from(t)
        .leftJoin(series, eq(series.id, t.seriesId))
        .where(and(eq(t.id, body.id), eq(t.userId, userId)))
        .get();
      if (!found) throw fail(404, "Movimiento inexistente");
      const m = found.m;
      if (m.status === "real") throw fail(409, "Ya estaba confirmado");
      const account = await resolveRefs(d, userId, m.kind, { accountId: body.accountId ?? m.accountId, toAccountId: m.toAccountId, conceptId: m.conceptId }, body.accountId !== undefined);
      const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
      const derived = patchRow(m, { date: body.date, amountCents: body.amountCents }, account, m.kind, found.seriesKind, overrides);
      await d.update(t).set({ status: "real", accountId: account.id, currency: account.currency, ...derived }).where(eq(t.id, m.id));
      return c.json({ confirmed: 1 });
    }

    if (body.type === "virtual") {
      const { first, latest } = await seriesMonth(d, userId, body.seriesId, body.seriesIndex);
      const account = await resolveRefs(d, userId, latest.kind, { accountId: body.accountId ?? latest.accountId, toAccountId: latest.toAccountId, conceptId: latest.conceptId }, body.accountId !== undefined);
      const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
      const expected = { date: addMonths(first.date, body.seriesIndex - first.seriesIndex!), amountCents: latest.amountCents, myShareCents: latest.myShareCents, seriesIndex: body.seriesIndex };
      const derived = patchRow(expected, { date: body.date, amountCents: body.amountCents }, account, latest.kind, "repeticion", overrides);
      const [row] = await d
        .insert(t)
        .values({
          userId, kind: latest.kind, status: "real", ...derived, accountId: account.id, toAccountId: latest.toAccountId, conceptId: latest.conceptId,
          currency: account.currency, seriesId: body.seriesId, seriesIndex: body.seriesIndex, note: latest.note, source: "manual",
        })
        .returning({ id: t.id });
      return c.json({ confirmed: 1, id: row!.id }, 201);
    }

    // A card statement: a payment transfer linked to it, and every pending row due that day on that card (virtual
    // monthly charges included) becomes real.
    const ctx = await context(d, userId);
    const card = ctx.accs.find((a) => a.id === body.accountId);
    if (!card || card.kind !== "tarjeta") throw fail(400, "Esa cuenta no es una tarjeta");
    const from = ctx.accs.find((a) => a.id === (body.fromAccountId ?? card.paysFromAccountId));
    if (!from || from.kind === "tarjeta") throw fail(400, "Elegí la cuenta (que no sea una tarjeta) de la que salió el pago");
    if (body.fromAccountId !== undefined && !from.active) throw fail(400, "La cuenta está desactivada");
    if (from.currency !== card.currency) throw fail(400, "La cuenta de pago tiene que ser de la misma moneda que la tarjeta");
    const virtual = ctx.virtual(body.dueDate).filter((r) => r.accountId === card.id && r.cashDate === body.dueDate);
    const [stored, paid] = await Promise.all([
      d.select({ kind: t.kind, amountCents: t.amountCents }).from(t).where(and(eq(t.userId, userId), eq(t.accountId, card.id), eq(t.cashDate, body.dueDate))),
      paidMap(d, userId),
    ]);
    const total = [...stored, ...virtual].reduce((n, r) => n + statementAmount(r), 0);
    const owed = Math.max(0, total - (paid.get(statementKey(card.id, body.dueDate)) ?? 0));
    // shortcut: partial payments just leave the rest owed; no minimum-payment or interest handling.
    const amount = body.amountCents ?? owed;
    if (!stored.length && !virtual.length) throw fail(409, "No hay nada en ese resumen");
    if (amount <= 0) throw fail(409, "Ese resumen ya está pago");
    const date = body.date ?? todayAR();
    const ops = [
      d.insert(t).values({
        userId, kind: "transfer", status: "real", date, cashDate: date, accountId: from.id, toAccountId: card.id, amountCents: amount,
        currency: card.currency, note: "Pago resumen", source: "manual", statementDueDate: body.dueDate,
      }).returning({ id: t.id }),
      d.update(t).set({ status: "real" }).where(and(eq(t.userId, userId), eq(t.accountId, card.id), eq(t.cashDate, body.dueDate), eq(t.status, "previsto"))).returning({ id: t.id }),
      ...virtual.map((r) =>
        d.insert(t).values({
          userId, kind: r.kind, status: "real", date: r.date, cashDate: r.cashDate, accountId: r.accountId, toAccountId: r.toAccountId, conceptId: r.conceptId,
          amountCents: r.amountCents, myShareCents: r.myShareCents, currency: r.currency as (typeof CURRENCIES)[number], seriesId: r.seriesId, seriesIndex: r.seriesIndex, note: r.note, source: "manual",
        }).returning({ id: t.id }),
      ),
    ];
    const [payment, ...confirmed] = await d.batch(ops as [(typeof ops)[0], ...typeof ops]);
    return c.json({ paymentId: payment[0]!.id, confirmed: confirmed.reduce((s, r) => s + r.length, 0), outstandingCents: Math.max(0, owed - amount) }, 201);
  })

  .post("/skip", async (c) => {
    const body = await parseBody(c, skipBody);
    const d = db(c);
    const userId = uid(c);
    if (body.type === "virtual") {
      await seriesMonth(d, userId, body.seriesId, body.seriesIndex);
      await d.insert(seriesSkips).values({ seriesId: body.seriesId, userId, seriesIndex: body.seriesIndex });
      return c.json({ skipped: 1, undo: { seriesId: body.seriesId, seriesIndex: body.seriesIndex } });
    }

    const found = await d
      .select({ m: t, seriesKind: series.kind, total: series.total })
      .from(t)
      .leftJoin(series, eq(series.id, t.seriesId))
      .where(and(eq(t.id, body.id), eq(t.userId, userId)))
      .get();
    if (!found) throw fail(404, "Movimiento inexistente");
    const m = found.m;
    if (m.status === "real") throw fail(409, "Un movimiento confirmado se borra desde Movimientos");
    if (m.seriesId === null || found.seriesKind !== "repeticion") {
      await d.delete(t).where(eq(t.id, m.id));
      return c.json({ skipped: 1, undo: null });
    }
    const sid = m.seriesId;
    const skip = d.insert(seriesSkips).values({ seriesId: sid, userId, seriesIndex: m.seriesIndex! }).onConflictDoNothing();
    const stored = await d.select().from(t).where(eq(t.seriesId, sid)).orderBy(t.seriesIndex);
    const first = stored[0]!.seriesIndex!;
    if (m.seriesIndex === first) {
      // Virtual months start at the first stored row: if the next month is not stored, move the row there instead of
      // deleting it, so the months after it don't vanish.
      const skipped = new Set((await d.select().from(seriesSkips).where(eq(seriesSkips.seriesId, sid))).map((k) => k.seriesIndex));
      let k = m.seriesIndex! + 1;
      while (skipped.has(k)) k++;
      if ((found.total === null || k <= found.total) && !stored.some((r) => r.seriesIndex === k)) {
        // It takes the latest row's values, which is what that month was showing.
        const { accountId, toAccountId, conceptId, amountCents, myShareCents, currency, note } = stored.at(-1)!;
        const account = (await d.select().from(accounts).where(eq(accounts.id, accountId)).get())!;
        const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
        const date = addMonths(m.date, k - m.seriesIndex!);
        await d.batch([
          skip,
          d.update(t).set({ seriesIndex: k, date, cashDate: cashDateFor(date, account, 0, overrides), accountId, toAccountId, conceptId, amountCents, myShareCents, currency, note }).where(eq(t.id, m.id)),
        ]);
        return c.json({ skipped: 1, undo: null });
      }
    }
    await d.batch([
      d.delete(t).where(eq(t.id, m.id)),
      skip,
      d.delete(series).where(and(eq(series.id, sid), sql`NOT EXISTS (SELECT 1 FROM ${t} WHERE ${t.seriesId} = ${sid})`)),
    ]);
    // Removing the skip brings a month back only as a virtual occurrence, which starts after the first stored row.
    const undo = first < m.seriesIndex! ? { seriesId: sid, seriesIndex: m.seriesIndex! } : null;
    return c.json({ skipped: 1, undo });
  })

  .delete("/skip", async (c) => {
    const sid = Number(c.req.query("seriesId")), k = Number(c.req.query("seriesIndex"));
    if (!Number.isInteger(sid) || sid <= 0 || !Number.isInteger(k) || k <= 0) throw fail(400, "seriesId y seriesIndex requeridos");
    const gone = await db(c)
      .delete(seriesSkips)
      .where(and(eq(seriesSkips.seriesId, sid), eq(seriesSkips.seriesIndex, k), eq(seriesSkips.userId, uid(c))))
      .returning({ k: seriesSkips.seriesIndex });
    return c.json({ deleted: gone.length });
  });
