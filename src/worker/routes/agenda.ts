// Agenda: Vencimientos (overdue + upcoming, card statements as one line) and Semana a semana, plus confirming
// or skipping what was expected. Same balance rule as Inicio: only real rows count; overdue pending ones are
// assumed to happen today.
import { and, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { dueItems, isPending, toLines, weeklyBlocks } from "../../shared/agenda";
import { addDays, addMonth, addMonths, isIsoDate, monthRange, todayAR } from "../../shared/dates";
import { cashDateFor, patchRow } from "../../shared/movements";
import { accounts, CURRENCIES, movements as t, series, seriesSkips } from "../db/schema";
import { loadOverrides } from "../cards";
import { db, uid, type AppEnv } from "../env";
import { fail, parseBody } from "../http";
import { resolveRefs } from "./movements";
import { balancesAt, context, rows, type Db } from "./summary";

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
  z.object({ type: z.literal("statement"), accountId: id, dueDate: iso }),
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

export const agenda = new Hono<AppEnv>()
  .get("/due", async (c) => {
    const today = todayAR();
    const q = c.req.query("until");
    if (q !== undefined && !isIsoDate(q)) throw fail(400, "until: fecha inválida (AAAA-MM-DD)");
    const until = q ?? monthRange(addMonth(today.slice(0, 7), 1)).to; // through the end of next month
    const d = db(c);
    const ctx = await context(d, uid(c));
    const [bal, stored] = await Promise.all([
      balancesAt(d, ctx, today),
      rows(d, ctx.userId, or(and(eq(t.status, "previsto"), lt(t.cashDate, today)), and(gte(t.cashDate, today), lte(t.cashDate, until)))),
    ]);
    const due = dueItems([...stored, ...ctx.virtual(until)], ctx.accs, bal.byBucket.disponible, today, until);
    return c.json({ today, until, openingCents: bal.byBucket.disponible, ...due });
  })

  .get("/weeks", async (c) => {
    const today = todayAR();
    const q = monthQ.safeParse(c.req.query("month"));
    if (!q.success) throw fail(400, "Mes inválido (AAAA-MM)");
    const month = q.data ?? today.slice(0, 7);
    const { from, to } = monthRange(month);
    const d = db(c);
    const ctx = await context(d, uid(c));
    const stored = await rows(
      d,
      ctx.userId,
      or(and(gte(t.cashDate, from < today ? from : today), lte(t.cashDate, to)), and(eq(t.status, "previsto"), lt(t.cashDate, today))),
    );
    const all = [...stored, ...ctx.virtual(to)];
    let opening: number;
    if (from <= today) {
      opening = (await balancesAt(d, ctx, addDays(from, -1))).byBucket.disponible;
    } else {
      // A month ahead starts where the running Disponible of Vencimientos would be the day before.
      const now = (await balancesAt(d, ctx, today)).byBucket.disponible;
      opening = dueItems(all, ctx.accs, now, today, addDays(from, -1)).endCents;
    }
    const carried = toLines(all.filter((r) => isPending(r) && r.cashDate < from && r.cashDate < today), ctx.accs, today).reduce((s, l) => s + l.pendingCents, 0);
    const blocks = weeklyBlocks(month, all, ctx.accs, opening, today, carried);
    return c.json({ month, today, openingCents: opening, blocks });
  })

  .post("/confirm", async (c) => {
    const body = await parseBody(c, confirmBody);
    const d = db(c);
    const userId = uid(c);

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

    // A card statement: every pending row due that day on that card, virtual monthly charges included.
    if (body.dueDate > todayAR()) throw fail(400, "Un resumen se marca pagado desde el día de su vencimiento");
    const card = await d.select().from(accounts).where(and(eq(accounts.id, body.accountId), eq(accounts.userId, userId))).get();
    if (!card || card.kind !== "tarjeta") throw fail(400, "Esa cuenta no es una tarjeta");
    const ctx = await context(d, userId);
    const virtual = ctx.virtual(body.dueDate).filter((r) => r.accountId === card.id && r.cashDate === body.dueDate);
    const ops = [
      d.update(t).set({ status: "real" }).where(and(eq(t.accountId, card.id), eq(t.cashDate, body.dueDate), eq(t.status, "previsto"))).returning({ id: t.id }),
      ...virtual.map((r) =>
        d.insert(t).values({
          userId, kind: r.kind, status: "real", date: r.date, cashDate: r.cashDate, accountId: r.accountId, toAccountId: r.toAccountId, conceptId: r.conceptId,
          amountCents: r.amountCents, myShareCents: r.myShareCents, currency: r.currency as (typeof CURRENCIES)[number], seriesId: r.seriesId, seriesIndex: r.seriesIndex, note: r.note, source: "manual",
        }).returning({ id: t.id }),
      ),
    ];
    const results = await d.batch(ops as [(typeof ops)[0], ...typeof ops]);
    const n = results.reduce((s, r) => s + r.length, 0);
    if (n === 0) throw fail(409, "No hay nada pendiente en ese resumen");
    return c.json({ confirmed: n });
  })

  .post("/skip", async (c) => {
    const body = await parseBody(c, skipBody);
    const d = db(c);
    const userId = uid(c);
    if (body.type === "virtual") {
      await seriesMonth(d, userId, body.seriesId, body.seriesIndex);
      await d.insert(seriesSkips).values({ seriesId: body.seriesId, userId, seriesIndex: body.seriesIndex });
      return c.json({ skipped: 1 });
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
      return c.json({ skipped: 1 });
    }
    const sid = m.seriesId;
    const skip = d.insert(seriesSkips).values({ seriesId: sid, userId, seriesIndex: m.seriesIndex! }).onConflictDoNothing();
    const others = await d.select({ n: sql<number>`count(*)` }).from(t).where(eq(t.seriesId, sid)).get();
    if (found.total === null && (others?.n ?? 0) === 1) {
      // The only stored row of an endless series is also its template: move it to the next month instead of
      // deleting it, so the series keeps going.
      const skipped = new Set((await d.select().from(seriesSkips).where(eq(seriesSkips.seriesId, sid))).map((k) => k.seriesIndex));
      let k = m.seriesIndex! + 1;
      while (skipped.has(k)) k++;
      const account = (await d.select().from(accounts).where(eq(accounts.id, m.accountId)).get())!;
      const overrides = account.kind === "tarjeta" ? await loadOverrides(d, account.id) : {};
      const date = addMonths(m.date, k - m.seriesIndex!);
      await d.batch([skip, d.update(t).set({ seriesIndex: k, date, cashDate: cashDateFor(date, account, 0, overrides) }).where(eq(t.id, m.id))]);
      return c.json({ skipped: 1 });
    }
    await d.batch([
      d.delete(t).where(eq(t.id, m.id)),
      skip,
      d.delete(series).where(and(eq(series.id, sid), sql`NOT EXISTS (SELECT 1 FROM ${t} WHERE ${t.seriesId} = ${sid})`)),
    ]);
    return c.json({ skipped: 1 });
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
