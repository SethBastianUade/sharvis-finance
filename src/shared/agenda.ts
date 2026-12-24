// Vencimientos and Semana a semana. Pure functions over rows already read (and expanded) by the Worker.
// One rule everywhere (balances, projection, here): only "real" rows are in the balance; a pending row
// (previsto or virtual) whose date passed is "vencido" and assumed to still happen today. Card purchases never touch
// an account: an unpaid statement takes what it still owes from the total on its due date, and a payment is a
// transfer that counts on its own date.
import { addDays, monthRange, type IsoDate } from "./dates.ts";
import { effects, statementAmount, statementKey, type AccountRow, type SummaryRow } from "./summary.ts";

export interface AgendaRow extends SummaryRow {
  /** null = virtual occurrence of a monthly series (not stored yet). */
  id: number | null;
  seriesId: number | null;
  seriesIndex: number | null;
  seriesTotal: number | null;
  seriesKind: "cuotas" | "repeticion" | null;
  /** Card purchases made in dollars: the USD amount behind amountCents. */
  origCurrency?: "USD" | null;
  origAmountCents?: number | null;
  conceptId: number | null;
  conceptName: string | null;
  note: string | null;
  /** Set on a card payment: the due date of the statement it pays. */
  statementDueDate?: IsoDate | null;
  virtual?: true;
  /** Set on a pending stored row whose omission cannot be undone. */
  skipFinal?: true;
  /** Set when the user's inflation setting changed the amount: the amount before, and whether a month had no data. */
  nominalCents?: number;
  inflationMissing?: boolean;
}

export interface Line {
  /** "s:<card>:<due>" for a card statement, "m:<id>" or "v:<series>:<index>" for one movement. */
  key: string;
  type: "statement" | "movement";
  cashDate: IsoDate;
  accountId: number;
  rows: AgendaRow[];
  /** Signed effect on Disponible of every row in the line, and of the ones still unconfirmed (for a statement: what it still owes). */
  effectCents: number;
  pendingCents: number;
  pending: boolean;
  overdue: boolean;
  /** A single movement already confirmed (real) but dated after today: paid ahead. Counted once, like any real row. */
  early: boolean;
  /** Statements only: purchases minus refunds, what linked payments cover, and what is left. */
  totalCents?: number;
  paidCents?: number;
  outstandingCents?: number;
  paid?: boolean;
}

export const isPending = (r: AgendaRow) => r.status !== "real";

function disponibleEffect(r: AgendaRow, accounts: Map<number, AccountRow>): number {
  let sum = 0;
  for (const [id, delta] of effects(r)) if (accounts.get(id)?.bucket === "disponible") sum += delta;
  return sum;
}

/**
 * Groups rows into lines: card rows with the same due date collapse into one statement line, which is pending while
 * payments (`paid`, by statementKey) don't cover it and then weighs only what it still owes. Sorted by date.
 */
export function toLines(rows: AgendaRow[], accounts: AccountRow[], today: IsoDate, paid: Map<string, number> = new Map()): Line[] {
  const map = new Map(accounts.map((a) => [a.id, a]));
  const lines = new Map<string, Line>();
  for (const r of rows) {
    if (r.currency !== "ARS") continue; // shortcut: ARS only, like summary.ts
    const card = map.get(r.accountId)?.kind === "tarjeta";
    const key = card ? `s:${r.accountId}:${r.cashDate}` : r.id !== null ? `m:${r.id}` : `v:${r.seriesId}:${r.seriesIndex}`;
    const l = lines.get(key) ?? { key, type: card ? "statement" : "movement", cashDate: r.cashDate, accountId: r.accountId, rows: [], effectCents: 0, pendingCents: 0, pending: false, overdue: false, early: false, ...(card && { totalCents: 0 }) };
    l.rows.push(r);
    lines.set(key, l);
    if (card) {
      l.totalCents! += statementAmount(r);
      continue;
    }
    const e = disponibleEffect(r, map);
    l.effectCents += e;
    if (isPending(r)) {
      l.pendingCents += e;
      l.pending = true;
      l.overdue = r.cashDate < today;
    } else if (r.cashDate > today) l.early = true;
  }
  for (const l of lines.values()) {
    if (l.type !== "statement") continue;
    l.paidCents = paid.get(statementKey(l.accountId, l.cashDate)) ?? 0;
    l.outstandingCents = Math.max(0, l.totalCents! - l.paidCents);
    l.paid = l.outstandingCents === 0;
    l.pending = !l.paid;
    l.effectCents = l.pendingCents = -l.outstandingCents;
    l.overdue = l.pending && l.cashDate < today;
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
export function dueItems(rows: AgendaRow[], accounts: AccountRow[], openingCents: number, today: IsoDate, until: IsoDate, paid: Map<string, number> = new Map()): Due {
  const lines = toLines(rows.filter((r) => r.cashDate <= until), accounts, today, paid);
  const overdue = lines.filter((l) => l.pending && l.cashDate < today);
  const pendienteCents = overdue.reduce((s, l) => s + l.pendingCents, 0);
  let bal = openingCents + pendienteCents;
  let firstNegative: Due["firstNegative"] = overdue.length && bal < 0 ? "vencidos" : null;
  const byDay = new Map<IsoDate, Line[]>();
  for (const l of lines.filter((l) => l.cashDate > today || (l.cashDate === today && l.pending))) byDay.set(l.cashDate, [...(byDay.get(l.cashDate) ?? []), l]);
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
 * The month in four blocks (1–7, 8–14, 15–21, 22–end) with Entra / Sale / Saldo for Disponible.
 * `openingCents`: Disponible the day before the month starts (real for past and current months, projected ahead).
 * `rows`: everything with a cash date in the month. `carriedPendingCents`: overdue pending rows of earlier months.
 * Pending rows whose date passed are listed in their block but counted on today's, so the balance never
 * includes something that has not been confirmed as already happened.
 */
export function weeklyBlocks(month: string, rows: AgendaRow[], accounts: AccountRow[], openingCents: number, today: IsoDate, carriedPendingCents = 0, paid: Map<string, number> = new Map()): Block[] {
  const { from, to } = monthRange(month);
  const starts = [from, addDays(from, 7), addDays(from, 14), addDays(from, 21)];
  const blocks: Block[] = starts.map((s, i) => ({ from: s, to: i < 3 ? addDays(s, 6) : to, inCents: 0, outCents: 0, pendingCents: 0, endCents: 0, lines: [] }));
  const at = (d: IsoDate) => blocks[Math.min(3, Math.floor((Number(d.slice(8)) - 1) / 7))]!;
  const todayBlock = today >= from && today <= to ? at(today) : null;
  if (todayBlock) todayBlock.pendingCents += carriedPendingCents;
  for (const l of toLines(rows.filter((r) => r.cashDate >= from && r.cashDate <= to), accounts, today, paid)) {
    const b = at(l.cashDate);
    b.lines.push(l);
    if (l.pending && l.cashDate < today) {
      if (todayBlock) todayBlock.pendingCents += l.pendingCents;
      continue;
    }
    if (l.effectCents > 0) b.inCents += l.effectCents;
    else b.outCents -= l.effectCents;
  }
  let bal = openingCents;
  for (const b of blocks) {
    bal += b.inCents - b.outCents + b.pendingCents;
    b.endCents = bal;
  }
  return blocks;
}

export interface History {
  days: DueDay[];
  inCents: number;
  outCents: number;
  endCents: number;
}

/**
 * What already happened in a stretch of past days, day by day, with Disponible running from `openingCents` (the real
 * balance the day before). Only confirmed effects move it: overdue pending lines are listed but not counted.
 */
export function historyDays(rows: AgendaRow[], accounts: AccountRow[], openingCents: number, today: IsoDate, paid: Map<string, number> = new Map()): History {
  const byDay = new Map<IsoDate, Line[]>();
  for (const l of toLines(rows, accounts, today, paid)) byDay.set(l.cashDate, [...(byDay.get(l.cashDate) ?? []), l]);
  let bal = openingCents, inCents = 0, outCents = 0;
  const days: DueDay[] = [];
  for (const [date, lines] of byDay) {
    for (const l of lines) {
      if (l.pending) continue;
      bal += l.effectCents;
      if (l.effectCents > 0) inCents += l.effectCents;
      else outCents -= l.effectCents;
    }
    days.push({ date, lines, balanceCents: bal });
  }
  return { days, inCents, outCents, endCents: bal };
}

/**
 * The current month as one list: what already happened (`history`, day 1 through today) followed by what is still
 * coming (`dueDays` in that month). Pending lines are dropped from the history side because Vencimientos lists them
 * (overdue block, or today's pending day), so nothing is shown or counted twice. Days carry a `done` flag for the UI.
 * `startCents` is where the pending side starts (Disponible today plus overdue pending), used when nothing else is due.
 */
export function currentMonth<D extends { date: string; lines: { pending: boolean; effectCents: number }[]; balanceCents: number }>(
  history: { days: D[]; inCents: number; outCents: number },
  dueDays: D[],
  ym: string,
  startCents: number,
): { days: (D & { done: boolean })[]; inCents: number; outCents: number; endCents: number } {
  const days: (D & { done: boolean })[] = history.days
    .map((d) => ({ ...d, lines: d.lines.filter((l) => !l.pending), done: true }))
    .filter((d) => d.lines.length);
  let inCents = history.inCents, outCents = history.outCents;
  for (const d of dueDays.filter((d) => d.date.startsWith(ym))) {
    for (const l of d.lines) l.effectCents > 0 ? (inCents += l.effectCents) : (outCents -= l.effectCents);
    const last = days[days.length - 1];
    // Today can hold both confirmed and pending lines: one day row, with the balance after the pending ones.
    if (last?.date === d.date) days[days.length - 1] = { ...d, lines: [...last.lines, ...d.lines], done: false };
    else days.push({ ...d, done: false });
  }
  const ahead = dueDays.filter((d) => d.date.startsWith(ym));
  return { days, inCents, outCents, endCents: ahead.length ? ahead[ahead.length - 1]!.balanceCents : startCents };
}

export type StatementStatus = "pagado" | "abierto" | "vencido" | "cerrado";

/** One card's statements from /agenda/due lines, with closing dates from the card's statement calendar (by due date). */
export function cardStatements<L extends Pick<Line, "type" | "accountId" | "cashDate" | "paid">>(
  lines: L[],
  cardId: number,
  today: IsoDate,
  closingByDue: Map<IsoDate, IsoDate>,
): { line: L; closing: IsoDate | null; status: StatementStatus }[] {
  const seen = new Set<string>();
  return lines
    .filter((l) => l.type === "statement" && l.accountId === cardId && !seen.has(l.cashDate) && seen.add(l.cashDate))
    .sort((a, b) => a.cashDate.localeCompare(b.cashDate))
    .map((line) => {
      const closing = closingByDue.get(line.cashDate) ?? null;
      const status: StatementStatus = line.paid ? "pagado" : closing && closing > today ? "abierto" : line.cashDate < today ? "vencido" : "cerrado";
      return { line, closing, status };
    });
}

/** The statement to act on (the oldest unpaid one, else the next one still to come) and the one after it. */
export function currentAndNext<S extends { status: StatementStatus; line: { cashDate: IsoDate } }>(list: S[], today: IsoDate): [S | null, S | null] {
  const i = list.findIndex((s) => s.status !== "pagado");
  const at = i >= 0 ? i : list.findIndex((s) => s.line.cashDate >= today);
  if (at < 0) return [null, null];
  return [list[at]!, list[at + 1] ?? null];
}

/** What Inicio lists: overdue lines first, then the next payments still to make. */
export function comingUp<L extends Pick<Line, "pending" | "effectCents">>(due: { overdue: L[]; days: { lines: L[] }[] }, n = 3): { overdue: L[]; next: L[] } {
  return { overdue: due.overdue, next: due.days.flatMap((d) => d.lines).filter((l) => l.pending && l.effectCents < 0).slice(0, n) };
}

/** What still has to be paid from today through today + days, overdue apart. Positive cents. */
export function outWithin(due: { days: { date: IsoDate; lines: Pick<Line, "pending" | "effectCents">[] }[] }, today: IsoDate, days = 7): number {
  const last = addDays(today, days);
  return due.days
    .filter((d) => d.date >= today && d.date <= last)
    .flatMap((d) => d.lines)
    .reduce((sum, l) => (l.pending && l.effectCents < 0 ? sum - l.effectCents : sum), 0);
}
