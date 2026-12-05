// Card statement corrections stored in D1, and keeping movements' cash dates in step with them.
import { eq, inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Overrides } from "../shared/cards";
import { cashDateFor, type AccountInfo } from "../shared/movements";
import * as schema from "./db/schema";
import { cardStatements, movements, series } from "./db/schema";

type Db = DrizzleD1Database<typeof schema>;

export async function loadOverrides(d: Db, accountId: number): Promise<Overrides> {
  const rows = await d.select().from(cardStatements).where(eq(cardStatements.accountId, accountId));
  return Object.fromEntries(rows.map((r) => [r.month, { closing: r.closingDate, due: r.dueDate }]));
}

/** Recomputes the cash date of every movement on a card and rewrites only the ones that moved. Returns how many. */
export async function reflowCard(d: Db, account: AccountInfo & { id: number }): Promise<number> {
  const overrides = await loadOverrides(d, account.id);
  const rows = await d
    .select({ id: movements.id, date: movements.date, cashDate: movements.cashDate, seriesIndex: movements.seriesIndex, seriesKind: series.kind })
    .from(movements)
    .leftJoin(series, eq(series.id, movements.seriesId))
    .where(eq(movements.accountId, account.id));
  const byCash = new Map<string, number[]>();
  for (const r of rows) {
    const index = r.seriesKind === "cuotas" && r.seriesIndex ? r.seriesIndex - 1 : 0;
    const cash = cashDateFor(r.date, account, index, overrides);
    if (cash !== r.cashDate) byCash.set(cash, [...(byCash.get(cash) ?? []), r.id]);
  }
  // One UPDATE per new cash date; ids chunked to stay under D1's 100 bound parameters.
  const updates = [...byCash].flatMap(([cash, ids]) =>
    Array.from({ length: Math.ceil(ids.length / 90) }, (_, i) =>
      d.update(movements).set({ cashDate: cash }).where(inArray(movements.id, ids.slice(i * 90, i * 90 + 90))),
    ),
  );
  if (updates.length) await d.batch(updates as [(typeof updates)[0], ...typeof updates]);
  return [...byCash.values()].reduce((n, ids) => n + ids.length, 0);
}
