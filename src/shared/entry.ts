// Smart defaults for the "Nuevo movimiento" form, derived from the user's recent movements.
import { formatMoney, splitCents } from "./money.ts";
import type { IsoDate } from "./dates.ts";

type EntryKind = "gasto" | "ingreso" | "transfer" | "ajuste";
export interface RecentRow {
  id: number;
  kind: EntryKind;
  accountId: number;
  conceptId: number | null;
}

/** A movement dated after today is a plan, not a fact. */
export const defaultStatus = (date: IsoDate, today: IsoDate): "real" | "previsto" => (date > today ? "previsto" : "real");

/** Concept ids of `kind`, most used first; ties go to the most recently created. */
export function topConcepts(rows: RecentRow[], kind: EntryKind, n = 6): number[] {
  const stats = new Map<number, { count: number; last: number }>();
  for (const r of rows) {
    if (r.kind !== kind || r.conceptId === null) continue;
    const s = stats.get(r.conceptId) ?? { count: 0, last: 0 };
    stats.set(r.conceptId, { count: s.count + 1, last: Math.max(s.last, r.id) });
  }
  return [...stats].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last).slice(0, n).map(([id]) => id);
}

/** The most recently created row matching `match` (ids grow with creation, dates do not: series are created ahead). */
export function lastRow(rows: RecentRow[], match: (r: RecentRow) => boolean): RecentRow | undefined {
  let best: RecentRow | undefined;
  for (const r of rows) if (match(r) && (!best || r.id > best.id)) best = r;
  return best;
}

/** "6 × $20.000 · 1.ª vence 11/12", or "Vence 11/12" for a single payment. */
export function installmentPreview(n: number, totalCents: number | null, firstDue: IsoDate, currency: "ARS" | "USD" = "ARS"): string {
  const due = `${firstDue.slice(8, 10)}/${firstDue.slice(5, 7)}`;
  if (n <= 1) return `Vence ${due}`;
  const each = totalCents ? ` × ${formatMoney(splitCents(totalCents, n)[0]!, currency)}` : " cuotas";
  return `${n}${each} · 1.ª vence ${due}`;
}

/** How to show a stored share when editing: as a percentage when it is a whole one (50%), else as an amount. */
export function shareForEdit(amountCents: number, myShareCents: number): { mode: "pct" | "amount"; value: number } {
  const pct = amountCents ? (myShareCents * 100) / amountCents : 0;
  return Math.abs(pct - Math.round(pct)) < 0.01 ? { mode: "pct", value: Math.round(pct) } : { mode: "amount", value: myShareCents };
}

/**
 * Concepts offered for `accountId` (already filtered by kind): if the account has concepts linked to it, only those
 * (a card shows "Gastos de tarjeta" and not "UADE"); otherwise only the unlinked ones, which go on every account.
 * With no account chosen yet, the unlinked ones.
 */
export function conceptsForAccount<C extends { accountIds: number[] }>(concepts: C[], accountId: number | null): C[] {
  const linked = accountId === null ? [] : concepts.filter((c) => c.accountIds.includes(accountId));
  return linked.length ? linked : concepts.filter((c) => c.accountIds.length === 0);
}
