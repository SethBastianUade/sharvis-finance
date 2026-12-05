// Vencimientos and Semana a semana. Pure functions over rows already read (and expanded) by the Worker.
// One rule everywhere (balances, projection, here): only "real" rows are in the balance; a pending row
// (previsto or virtual) whose date passed is "vencido" and assumed to still happen today.
import { addDays, monthRange, type IsoDate } from "./dates.ts";
import { effects, type AccountRow, type SummaryRow } from "./summary.ts";

export interface AgendaRow extends SummaryRow {
  /** null = virtual occurrence of a monthly series (not stored yet). */
  id: number | null;
  seriesId: number | null;
  seriesIndex: number | null;
  seriesTotal: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  conceptId: number | null;
  conceptName: string | null;
  note: string | null;
  virtual?: true;
}

export interface Line {
  /** "s:<card>:<due>" for a card statement, "m:<id>" or "v:<series>:<index>" for one movement. */
  key: string;
  type: "statement" | "movement";
  cashDate: IsoDate;
  accountId: number;
  rows: AgendaRow[];
  /** Signed effect on Disponible of every row in the line, and of the ones still unconfirmed. */
  effectCents: number;
  pendingCents: number;
  pending: boolean;
  overdue: boolean;
}

export const isPending = (r: AgendaRow) => r.status !== "real";

function disponibleEffect(r: AgendaRow, accounts: Map<number, AccountRow>): number {
  let sum = 0;
  for (const [id, delta] of effects(r, accounts)) if (accounts.get(id)?.bucket === "disponible") sum += delta;
  return sum;
}

/** Groups rows into lines: card rows with the same due date collapse into one statement line. Sorted by date. */
export function toLines(rows: AgendaRow[], accounts: AccountRow[], today: IsoDate): Line[] {
  const map = new Map(accounts.map((a) => [a.id, a]));
  const lines = new Map<string, Line>();
  for (const r of rows) {
    if (r.currency !== "ARS") continue; // shortcut: ARS only, like summary.ts
    const card = map.get(r.accountId)?.kind === "tarjeta";
    const key = card ? `s:${r.accountId}:${r.cashDate}` : r.id !== null ? `m:${r.id}` : `v:${r.seriesId}:${r.seriesIndex}`;
    const l = lines.get(key) ?? { key, type: card ? "statement" : "movement", cashDate: r.cashDate, accountId: r.accountId, rows: [], effectCents: 0, pendingCents: 0, pending: false, overdue: false };
    const e = disponibleEffect(r, map);
    l.rows.push(r);
    l.effectCents += e;
    if (isPending(r)) {
      l.pendingCents += e;
      l.pending = true;
      l.overdue = r.cashDate < today;
    }
    lines.set(key, l);
  }
  return [...lines.values()].sort((a, b) => a.cashDate.localeCompare(b.cashDate) || a.key.localeCompare(b.key));
}

export interface DueDay {
  date: IsoDate;
  lines: Line[];
  /** Disponible after this day. */
  balanceCents: number;
}

export interface Due {
  overdue: Line[];
  pendienteCents: number;
  days: DueDay[];
  /** "vencidos" when the overdue items alone already leave Disponible below zero. */
  firstNegative: IsoDate | "vencidos" | null;
  endCents: number;
}

/**
 * Overdue pending lines first, then everything due from today to `until`, with Disponible running from
 * `openingCents` (today's real balance, which already includes real rows due today).
 */
export function dueItems(rows: AgendaRow[], accounts: AccountRow[], openingCents: number, today: IsoDate, until: IsoDate): Due {
  const overdueRows = rows.filter((r) => isPending(r) && r.cashDate < today);
  const upcomingRows = rows.filter((r) => r.cashDate <= until && (r.cashDate > today || (r.cashDate === today && isPending(r))));
  const overdue = toLines(overdueRows, accounts, today);
  const pendienteCents = overdue.reduce((s, l) => s + l.pendingCents, 0);
  let bal = openingCents + pendienteCents;
  let firstNegative: Due["firstNegative"] = overdue.length && bal < 0 ? "vencidos" : null;
  const byDay = new Map<IsoDate, Line[]>();
  for (const l of toLines(upcomingRows, accounts, today)) byDay.set(l.cashDate, [...(byDay.get(l.cashDate) ?? []), l]);
  const days: DueDay[] = [];
  for (const [date, lines] of byDay) {
    bal += lines.reduce((s, l) => s + l.effectCents, 0);
    if (bal < 0 && !firstNegative) firstNegative = date;
    days.push({ date, lines, balanceCents: bal });
  }
  return { overdue, pendienteCents, days, firstNegative, endCents: bal };
}

export interface Block {
  from: IsoDate;
  to: IsoDate;
  inCents: number;
  outCents: number;
  /** Overdue pending rows (this month's and earlier) counted on today's block, as the projection does. */
  pendingCents: number;
  endCents: number;
  lines: Line[];
}

/**
 * The month in four blocks (1–7, 8–14, 15–21, 22–end) with Entra / Sale / Queda for Disponible.
 * `openingCents`: Disponible the day before the month starts (real for past and current months, projected ahead).
 * `rows`: everything with a cash date in the month. `carriedPendingCents`: overdue pending rows of earlier months.
 * Pending rows whose date passed are listed in their block but counted on today's, so the balance never
 * includes something that has not been confirmed as already happened.
 */
export function weeklyBlocks(month: string, rows: AgendaRow[], accounts: AccountRow[], openingCents: number, today: IsoDate, carriedPendingCents = 0): Block[] {
  const { from, to } = monthRange(month);
  const starts = [from, addDays(from, 7), addDays(from, 14), addDays(from, 21)];
  const blocks: Block[] = starts.map((s, i) => ({ from: s, to: i < 3 ? addDays(s, 6) : to, inCents: 0, outCents: 0, pendingCents: 0, endCents: 0, lines: [] }));
  const at = (d: IsoDate) => blocks[Math.min(3, Math.floor((Number(d.slice(8)) - 1) / 7))]!;
  const map = new Map(accounts.map((a) => [a.id, a]));
  const todayBlock = today >= from && today <= to ? at(today) : null;
  if (todayBlock) todayBlock.pendingCents += carriedPendingCents;
  for (const r of rows) {
    if (r.currency !== "ARS" || r.cashDate < from || r.cashDate > to) continue;
    const e = disponibleEffect(r, map);
    if (isPending(r) && r.cashDate < today) {
      if (todayBlock) todayBlock.pendingCents += e;
      continue;
    }
    const b = at(r.cashDate);
    if (e > 0) b.inCents += e;
    else b.outCents -= e;
  }
  for (const l of toLines(rows.filter((r) => r.cashDate >= from && r.cashDate <= to), accounts, today)) at(l.cashDate).lines.push(l);
  let bal = openingCents;
  for (const b of blocks) {
    bal += b.inCents - b.outCents + b.pendingCents;
    b.endCents = bal;
  }
  return blocks;
}
