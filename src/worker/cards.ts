// Card statement corrections stored in D1, and keeping movements' cash dates in step with them.
import { and, eq, gte, inArray, min } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { ruleChangeFrom, statementDates, statementFor, type CardRule, type Overrides } from "../shared/cards";
import { addMonth, type IsoDate } from "../shared/dates";
import { cashDateFor, type AccountInfo } from "../shared/movements";
import * as schema from "./db/schema";
import { cardStatements, movements, series } from "./db/schema";

type Db = DrizzleD1Database<typeof schema>;

export async function loadOverrides(d: Db, accountId: number): Promise<Overrides> {
  const rows = await d.select().from(cardStatements).where(eq(cardStatements.accountId, accountId));
  return Object.fromEntries(rows.map((r) => [r.month, { closing: r.closingDate, due: r.dueDate }]));
}

/** The closing rule of a stored card (the accounts_card_shape CHECK guarantees the fields). */
export const ruleOf = (a: { closingDay: number | null; closingWeekday: number | null; dueOffsetDays: number | null }): CardRule => ({
  closingDay: a.closingDay!,
  closingWeekday: a.closingWeekday,
  dueOffsetDays: a.dueOffsetDays!,
});

/**
 * A rule change only goes forward: stores the old dates of every earlier statement as overrides. Returns the inserts, to
 * run in the same batch as the account update, and the old due date from which movements must be reflowed.
 */
export async function freezeStatements(d: Db, card: typeof schema.accounts.$inferSelect, next: CardRule, today: IsoDate) {
  const old = ruleOf(card);
  const overrides = await loadOverrides(d, card.id);
  const from = ruleChangeFrom(old, next, overrides, today);
  const first = await d.select({ date: min(movements.date) }).from(movements).where(eq(movements.accountId, card.id)).get();
  let month = statementFor(today, old, overrides);
  if (first?.date) {
    const earliest = addMonth(first.date.slice(0, 7), -1);
    if (earliest < month) month = earliest;
  }
  // shortcut: freezes at most 60 months back; older statements follow the new rule only if something recomputes them.
  if (month < addMonth(from, -60)) month = addMonth(from, -60);
  const values: (typeof cardStatements.$inferInsert)[] = [];
  for (; month < from; month = addMonth(month, 1)) {
    const { closing, due } = statementDates(old, month, overrides);
    values.push({ accountId: card.id, userId: card.userId, month, closingDate: closing, dueDate: due });
  }
  // 5 bound params per row, under D1's 100 per query. Real corrections stay as they are.
  const inserts = Array.from({ length: Math.ceil(values.length / 19) }, (_, i) =>
    d.insert(cardStatements).values(values.slice(i * 19, i * 19 + 19)).onConflictDoNothing(),
  );
  return { since: statementDates(old, from, overrides).due, inserts };
}

/**
 * Recomputes the cash date of every movement on a card and rewrites only the ones that moved. Returns how many. With
 * `since`, rows due before it are not even read, so earlier statements are never rewritten.
 */
export async function reflowCard(d: Db, account: AccountInfo & { id: number }, since?: IsoDate): Promise<number> {
  const overrides = await loadOverrides(d, account.id);
  const rows = await d
    .select({ id: movements.id, date: movements.date, cashDate: movements.cashDate, seriesIndex: movements.seriesIndex, seriesKind: series.kind })
    .from(movements)
    .leftJoin(series, eq(series.id, movements.seriesId))
    .where(and(eq(movements.accountId, account.id), since ? gte(movements.cashDate, since) : undefined));
  const byCash = new Map<string, number[]>();
  const movedTo = new Map<string, Set<string>>(); // old due date → new due dates of its rows
  for (const r of rows) {
    const index = r.seriesKind === "cuotas" && r.seriesIndex ? r.seriesIndex - 1 : 0;
    const cash = cashDateFor(r.date, account, index, overrides);
    (movedTo.get(r.cashDate) ?? movedTo.set(r.cashDate, new Set()).get(r.cashDate)!).add(cash);
    if (cash !== r.cashDate) byCash.set(cash, [...(byCash.get(cash) ?? []), r.id]);
  }
  // One UPDATE per new cash date; ids chunked to stay under D1's 100 bound parameters.
  const updates = [...byCash].flatMap(([cash, ids]) =>
    Array.from({ length: Math.ceil(ids.length / 90) }, (_, i) =>
      d.update(movements).set({ cashDate: cash }).where(inArray(movements.id, ids.slice(i * 90, i * 90 + 90))),
    ),
  );
  // A statement that moved as a whole takes its payments along; a split one keeps them on the old date.
  for (const [old, news] of movedTo) {
    const [due] = news;
    if (news.size === 1 && due !== old)
      updates.push(d.update(movements).set({ statementDueDate: due }).where(and(eq(movements.toAccountId, account.id), eq(movements.statementDueDate, old))));
  }
  if (updates.length) await d.batch(updates as [(typeof updates)[0], ...typeof updates]);
  return [...byCash.values()].reduce((n, ids) => n + ids.length, 0);
}
