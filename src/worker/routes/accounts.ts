import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { statementDates } from "../../shared/cards";
import { addMonth, isIsoDate, todayAR } from "../../shared/dates";
import { investedByAccount } from "../../shared/investments";
import { ACCOUNT_KINDS, accounts as t, BUCKETS, cardStatements, CURRENCIES, movements } from "../db/schema";
import { loadOverrides, reflowCard } from "../cards";
import { db, uid, type AppEnv } from "../env";
import { fail, idParam, parseBody } from "../http";
import { portfolio } from "./investments";
import { balancesAt } from "./summary";

const cols = {
  id: t.id, name: t.name, kind: t.kind, bucket: t.bucket, currency: t.currency,
  closingDay: t.closingDay, closingWeekday: t.closingWeekday, dueOffsetDays: t.dueOffsetDays,
  paysFromAccountId: t.paysFromAccountId, active: t.active,
};
// The card-vs-bucket shape is enforced by the accounts_card_shape CHECK; its failure maps to a readable 400.
const body = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(ACCOUNT_KINDS),
  bucket: z.enum(BUCKETS).nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  closingDay: z.number().int().min(1).max(31).nullable().optional(),
  closingWeekday: z.number().int().min(0).max(6).nullable().optional(),
  dueOffsetDays: z.number().int().min(1).max(31).nullable().optional(),
  paysFromAccountId: z.number().int().positive().nullable().optional(),
});
const patch = body.partial().extend({ active: z.boolean().optional() });
const balanceBody = z.object({ balanceCents: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER) });
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const statementBody = z
  .object({ closingDate: z.string().refine(isIsoDate, "Fecha inválida"), dueDate: z.string().refine(isIsoDate, "Fecha inválida") })
  .refine((s) => s.dueDate > s.closingDate, "El vencimiento tiene que ser después del cierre");

/** A card is paid from a real active account, never from another card (that would hide where the money leaves). */
async function checkPayer(c: Parameters<typeof db>[0], paysFromAccountId: number | null | undefined) {
  if (paysFromAccountId == null) return;
  const payer = await db(c).select({ kind: t.kind, active: t.active }).from(t).where(and(eq(t.id, paysFromAccountId), eq(t.userId, uid(c)))).get();
  if (!payer || !payer.active || payer.kind === "tarjeta") throw fail(400, "La cuenta de pago tiene que ser una cuenta activa que no sea tarjeta");
}

async function cardOf(c: Parameters<typeof db>[0]) {
  const card = await db(c).select().from(t).where(and(eq(t.id, idParam(c)), eq(t.userId, uid(c)))).get();
  if (!card || card.kind !== "tarjeta") throw fail(404, "Tarjeta inexistente");
  return card;
}

const monthParam = (c: Parameters<typeof db>[0]) => {
  const m = c.req.param("month") ?? "";
  if (!monthRe.test(m)) throw fail(400, "Mes inválido (AAAA-MM)");
  return m;
};

export const accounts = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await db(c).select(cols).from(t).where(eq(t.userId, uid(c))).orderBy(asc(t.name))))
  .post("/", async (c) => {
    const data = await parseBody(c, body);
    await checkPayer(c, data.paysFromAccountId);
    const [row] = await db(c).insert(t).values({ ...data, userId: uid(c) }).returning(cols);
    return c.json(row, 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const data = await parseBody(c, patch);
    if (data.paysFromAccountId === id) throw fail(400, "Una tarjeta no puede pagarse a sí misma");
    await checkPayer(c, data.paysFromAccountId);
    const mine = and(eq(t.id, id), eq(t.userId, uid(c)));
    const [row] = Object.keys(data).length
      ? await db(c).update(t).set(data).where(mine).returning(cols)
      : await db(c).select(cols).from(t).where(mine);
    if (!row) throw fail(404, "Cuenta inexistente");
    // A new closing rule moves the statement every purchase falls in.
    if (row.kind === "tarjeta" && ("closingDay" in data || "closingWeekday" in data || "dueOffsetDays" in data)) await reflowCard(db(c), row);
    return c.json(row);
  })

  // "Corregir saldo": the difference to what the user says is there today, as an ajuste.
  .post("/:id/balance", async (c) => {
    const id = idParam(c);
    const { balanceCents } = await parseBody(c, balanceBody);
    const d = db(c), userId = uid(c);
    const account = await d.select().from(t).where(and(eq(t.id, id), eq(t.userId, userId))).get();
    if (!account) throw fail(404, "Cuenta inexistente");
    if (account.kind === "tarjeta") throw fail(400, "El saldo de una tarjeta se corrige con sus consumos y pagos");
    if (!account.active) throw fail(400, "La cuenta está desactivada");
    const today = todayAR();
    const bal = await balancesAt(d, { userId, accs: [account] }, today);
    let current = (account.currency === "ARS" ? bal.byAccount : bal.byAccountForeign)[id] ?? 0;
    // A peso investment account: its cash is what the movements add up to minus what its positions took out of it.
    if (account.bucket === "invertido" && account.currency === "ARS") current = investedByAccount(bal.byAccount, [id], (await portfolio(d, userId)).valued).cash[id]!;
    const diffCents = balanceCents - current;
    if (!diffCents) return c.json({ id: null, diffCents: 0 });
    if (!Number.isSafeInteger(diffCents)) throw fail(400, "El monto es demasiado grande");
    const [row] = await d
      .insert(movements)
      .values({ userId, kind: "ajuste", status: "real", date: today, cashDate: today, accountId: id, amountCents: diffCents, currency: account.currency, note: "Corrección de saldo", source: "manual" })
      .returning({ id: movements.id });
    return c.json({ id: row!.id, diffCents }, 201);
  })

  // Statements of a card: dates by rule, replaced by the real ones where the user corrected them.
  .get("/:id/statements", async (c) => {
    const card = await cardOf(c);
    const from = c.req.query("from") ?? todayAR().slice(0, 7);
    const count = Number(c.req.query("count") ?? 6);
    if (!monthRe.test(from) || !Number.isInteger(count) || count < 1 || count > 36) throw fail(400, "from (AAAA-MM) y count (1–36) inválidos");
    const overrides = await loadOverrides(db(c), card.id);
    const rule = { closingDay: card.closingDay!, closingWeekday: card.closingWeekday, dueOffsetDays: card.dueOffsetDays! };
    return c.json(
      Array.from({ length: count }, (_, i) => {
        const month = addMonth(from, i);
        const { closing, due } = statementDates(rule, month, overrides);
        return { month, closingDate: closing, dueDate: due, overridden: month in overrides };
      }),
    );
  })
  .put("/:id/statements/:month", async (c) => {
    const card = await cardOf(c);
    const month = monthParam(c);
    const { closingDate, dueDate } = await parseBody(c, statementBody);
    const d = db(c);
    await d
      .insert(cardStatements)
      .values({ accountId: card.id, userId: card.userId, month, closingDate, dueDate })
      .onConflictDoUpdate({ target: [cardStatements.accountId, cardStatements.month], set: { closingDate, dueDate } });
    return c.json({ month, closingDate, dueDate, overridden: true, moved: await reflowCard(d, card) });
  })
  .delete("/:id/statements/:month", async (c) => {
    const card = await cardOf(c);
    const month = monthParam(c);
    const d = db(c);
    await d.delete(cardStatements).where(and(eq(cardStatements.accountId, card.id), eq(cardStatements.month, month)));
    return c.json({ month, overridden: false, moved: await reflowCard(d, card) });
  });
