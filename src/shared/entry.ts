// Smart defaults for the "Nuevo movimiento" form, derived from the user's recent movements.
import { formatMoney, splitCents } from "./money.ts";
import type { IsoDate } from "./dates.ts";
import { fold } from "./text.ts";

type EntryKind = "gasto" | "ingreso" | "transfer" | "ajuste";
export interface RecentRow {
  id: number;
  kind: EntryKind;
  accountId: number;
  toAccountId?: number | null;
  conceptId: number | null;
  seriesId?: number | null;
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

/**
 * Accounts shown as chips, out of `ids` (in list order): all of them up to 5, else the 4 most used by recent movements
 * of `kind` (`field` picks source or destination); a series (cuotas, repeats) counts once; ties keep list order.
 */
export function topAccounts(rows: RecentRow[], kind: EntryKind, ids: number[], field: "accountId" | "toAccountId" = "accountId"): number[] {
  if (ids.length <= 5) return ids;
  const uses = new Map<number, number>();
  const series = new Set<number>();
  for (const r of rows) {
    const id = r[field];
    if (r.kind !== kind || id == null || (r.seriesId != null && series.has(r.seriesId))) continue;
    if (r.seriesId != null) series.add(r.seriesId);
    uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return [...ids].sort((a, b) => (uses.get(b) ?? 0) - (uses.get(a) ?? 0)).slice(0, 4);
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

/**
 * `accountIds` for a concept created while `accountId` is chosen. An account with linked concepts only offers those
 * (see conceptsForAccount), so the new one must be linked to it. `pool`: active concepts of the form's kind.
 */
export function linksForNew(pool: { accountIds: number[] }[], accountId: number | null): number[] {
  return accountId !== null && pool.some((c) => c.accountIds.includes(accountId)) ? [accountId] : [];
}

/** The group preselected for a new concept: the one every concept of `pool` uses, if there is exactly one. */
export function onlyGroup(pool: { groupId: number }[]): number | null {
  const ids = new Set(pool.map((c) => c.groupId));
  return ids.size === 1 ? pool[0]!.groupId : null;
}

/**
 * What a typed concept name collides with (names are unique per user): one `offered` here is just picked, any other
 * gets a message saying where it is. `kinds`: the concept kinds of the form. Null when the name is free.
 */
export function nameClash<C extends { name: string; kind: string; active: boolean; accountIds: number[] }>(
  name: string, all: C[], offered: C[], kinds: string[],
): { pick: C } | { message: string } | null {
  const wanted = fold(name);
  const same = (c: C) => fold(c.name) === wanted;
  const here = offered.find(same);
  if (here) return { pick: here };
  const c = all.find(same);
  if (!c) return null;
  const exists = `Ya existe «${c.name}»`;
  if (!c.active) return { message: `${exists}, pero está desactivado. Activalo en Ajustes.` };
  if (!kinds.includes(c.kind)) return { message: `${exists} como ${c.kind}.` };
  if (c.accountIds.length) return { message: `${exists} para otras cuentas.` };
  return { message: `${exists}, pero esta cuenta solo muestra sus propios conceptos. Cambialo en Ajustes.` };
}

export interface ListRow {
  seriesId: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  seriesIndex: number | null;
  amountCents: number;
  myShareCents: number | null;
}

export type ListItem<T extends ListRow> =
  | { kind: "single"; row: T }
  | { kind: "cuotas"; seriesId: number; rows: T[]; amountCents: number; myShareCents: number };

/**
 * Movimientos list: the cuotas of one card purchase collapse into one item (they share the purchase date, so they
 * come back together), keeping the position of the first one. Totals are the plain sums, so the month totals don't move.
 */
export function groupInstallments<T extends ListRow>(rows: T[]): ListItem<T>[] {
  const out: ListItem<T>[] = [];
  const groups = new Map<number, Extract<ListItem<T>, { kind: "cuotas" }>>();
  for (const row of rows) {
    if (row.seriesKind !== "cuotas" || row.seriesId === null) {
      out.push({ kind: "single", row });
      continue;
    }
    let g = groups.get(row.seriesId);
    if (!g) {
      g = { kind: "cuotas", seriesId: row.seriesId, rows: [], amountCents: 0, myShareCents: 0 };
      groups.set(row.seriesId, g);
      out.push(g);
    }
    g.rows.push(row);
    g.amountCents += row.amountCents;
    g.myShareCents += row.myShareCents ?? row.amountCents;
  }
  for (const g of groups.values()) g.rows.sort((a, b) => (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0));
  // A filter that leaves a single cuota shows it as a plain row.
  return out.map((it) => (it.kind === "cuotas" && it.rows.length === 1 ? { kind: "single", row: it.rows[0]! } : it));
}
