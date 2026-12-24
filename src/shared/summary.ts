// Balances, monthly summary and the 12-month projection. Pure functions over rows already read from D1.
// shortcut: totals, buckets and summaries are ARS only; a USD account gets just its own balance (byAccountForeign). Add an
// exchange rate when dollars must count in the totals.
import { addMonth, addMonths, type IsoDate } from "./dates.ts";

export const BUCKET_NAMES = ["disponible", "invertido", "prestado"] as const;
export type Bucket = (typeof BUCKET_NAMES)[number];

export interface AccountRow {
  id: number;
  kind: string;
  bucket: string | null;
  currency: string;
  paysFromAccountId: number | null;
}

/** A movement (or a SUM of movements with the same kind and accounts). */
export interface FlowRow {
  kind: "gasto" | "ingreso" | "transfer" | "ajuste";
  accountId: number;
  toAccountId: number | null;
  amountCents: number;
  currency: string;
}

export interface SummaryRow extends FlowRow {
  status: "real" | "previsto";
  date: IsoDate;
  cashDate: IsoDate;
  myShareCents: number | null;
  conceptKind: "gasto" | "ingreso" | "reintegro" | null;
  groupId: number | null;
  groupName: string | null;
  essential: boolean;
  appliesNextMonth: boolean;
}

/** byAccount and byBucket are pesos only; byAccountForeign is each non-ARS account's balance in its own currency. */
export type Balances = { byAccount: Record<number, number>; byAccountForeign: Record<number, number>; byBucket: Record<Bucket, number> };

/**
 * Signed amounts a movement adds to each account. A card is a liability: its purchases lower its own balance (the
 * debt grows) and never touch a money account; a statement payment is a transfer that moves money to the card.
 */
export function effects(m: FlowRow): [number, number][] {
  return m.currency === "ARS" ? signed(m) : [];
}

/** The sign rules, in whatever currency the row is. */
function signed(m: FlowRow): [number, number][] {
  switch (m.kind) {
    case "gasto":
      return [[m.accountId, -m.amountCents]];
    case "ingreso":
    case "ajuste": // ajuste carries its own sign
      return [[m.accountId, m.amountCents]];
    case "transfer":
      return m.toAccountId ? [[m.accountId, -m.amountCents], [m.toAccountId, m.amountCents]] : [];
  }
}

/** Key of a card statement: the card and its due date (= the cash date of its rows). */
export const statementKey = (cardId: number, due: IsoDate) => `${cardId}:${due}`;

/** What a card row adds to its statement: purchases add, refunds on the card subtract. */
export const statementAmount = (r: Pick<FlowRow, "kind" | "amountCents">) =>
  r.kind === "gasto" ? r.amountCents : r.kind === "ingreso" ? -r.amountCents : 0;

export interface Statement {
  cardId: number;
  dueDate: IsoDate;
  totalCents: number;
  paidCents: number;
  /** What is still owed: total minus linked payments, never below zero. */
  outstandingCents: number;
}

/** Card statements from card rows (any status), with what linked payments (`paid`, by statementKey) already cover. */
export function statements(rows: (FlowRow & { cashDate: IsoDate })[], accounts: AccountRow[], paid: Map<string, number>): Statement[] {
  const cards = new Set(accounts.filter((a) => a.kind === "tarjeta").map((a) => a.id));
  const out = new Map<string, Statement>();
  for (const r of rows) {
    if (r.currency !== "ARS" || !cards.has(r.accountId)) continue;
    const key = statementKey(r.accountId, r.cashDate);
    const s = out.get(key) ?? { cardId: r.accountId, dueDate: r.cashDate, totalCents: 0, paidCents: paid.get(key) ?? 0, outstandingCents: 0 };
    s.totalCents += statementAmount(r);
    out.set(key, s);
  }
  for (const s of out.values()) s.outstandingCents = Math.max(0, s.totalCents - s.paidCents);
  return [...out.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.cardId - b.cardId);
}

export function balances(rows: FlowRow[], accounts: AccountRow[]): Balances {
  const map = new Map(accounts.map((a) => [a.id, a]));
  const byAccount: Record<number, number> = {};
  const byAccountForeign: Record<number, number> = {};
  const byBucket: Record<Bucket, number> = { disponible: 0, invertido: 0, prestado: 0 };
  for (const r of rows)
    if (r.currency !== "ARS")
      for (const [id, delta] of signed(r)) {
        if (map.get(id)?.currency === r.currency) byAccountForeign[id] = (byAccountForeign[id] ?? 0) + delta;
      }
  for (const r of rows)
    for (const [id, delta] of effects(r)) {
      byAccount[id] = (byAccount[id] ?? 0) + delta;
      const b = map.get(id)?.bucket as Bucket | undefined;
      if (b && b in byBucket) byBucket[b] += delta;
    }
  return { byAccount, byAccountForeign, byBucket };
}

/** A stored row of a monthly series that can still have virtual occurrences (endless, or cut with gaps left). */
export interface SeriesRow extends SummaryRow {
  seriesId: number;
  seriesIndex: number;
  seriesTotal: number | null;
}

/** A row the projection treats as pending: `virtual` = an occurrence of a monthly series not stored yet. */
export type VirtualRow<T extends SeriesRow> = T & { virtual: true };

/** "seriesId:index" of the occurrences the user skipped ("no pasó este mes"). */
export const skipKey = (seriesId: number, index: number) => `${seriesId}:${index}`;

/**
 * Monthly series store only what was confirmed (or created) as rows; every other month from the first stored one
 * on is a virtual "previsto" occurrence, unless skipped, until its cash date passes `until` (or the series total).
 * Dates step from the first stored row (no day drift after a short month); amounts and accounts come from the
 * latest one, so a corrected amount carries forward. `cashDateOf` handles card accounts (statement due date).
 */
export function expandSeries<T extends SeriesRow>(
  stored: T[],
  skips: Set<string>,
  until: IsoDate,
  cashDateOf: (row: T, date: IsoDate) => IsoDate,
): VirtualRow<T>[] {
  const bySeries = new Map<number, T[]>();
  for (const r of stored) bySeries.set(r.seriesId, [...(bySeries.get(r.seriesId) ?? []), r]);
  const out: VirtualRow<T>[] = [];
  for (const [sid, rows] of bySeries) {
    rows.sort((a, b) => a.seriesIndex - b.seriesIndex);
    const first = rows[0]!, latest = rows.at(-1)!;
    const have = new Set(rows.map((r) => r.seriesIndex));
    for (let k = first.seriesIndex; k < first.seriesIndex + 600; k++) {
      if (latest.seriesTotal !== null && k > latest.seriesTotal) break;
      const date = addMonths(first.date, k - first.seriesIndex);
      const cashDate = cashDateOf(latest, date);
      if (cashDate > until) break;
      if (have.has(k) || skips.has(skipKey(sid, k))) continue;
      out.push({ ...latest, date, cashDate, status: "previsto", seriesIndex: k, virtual: true });
    }
  }
  return out;
}

/** Month a row counts in for the summary: its cash month, or the next one for concepts like salary. */
export const summaryMonth = (r: Pick<SummaryRow, "cashDate" | "appliesNextMonth">) =>
  r.appliesNextMonth ? addMonth(r.cashDate.slice(0, 7), 1) : r.cashDate.slice(0, 7);

export interface GroupTotal {
  groupId: number;
  name: string;
  essential: boolean;
  myShareCents: number;
  cashCents: number;
}

export interface MonthSummary {
  month: string;
  ingresosCents: number;
  reintegrosCents: number;
  /** "Consumiste": what you bought this month (purchase date; a purchase in cuotas counts whole), your share. */
  consumisteCents: number;
  /** "Pagás": what leaves your accounts this month (cash date; each cuota on its due date), your share. */
  gastosMyShareCents: number;
  gastosCashCents: number;
  essentialMyShareCents: number;
  /** Where you consumed this month: by purchase date, like `consumisteCents`. */
  groups: GroupTotal[];
  /** Ingresos + reintegros − gastos (cash), like the spreadsheet's monthly result. Transfers and ajustes don't count. */
  netCents: number;
}

/**
 * The one definition of a month's numbers, used by every screen. Real and previsto rows; gastos count only your share.
 * Ingresos, reintegros and "Pagás" go by cash month (shifted by `appliesNextMonth`); "Consumiste" and the groups go by
 * purchase date. Transfers (card statement payments included) and ajustes never count, so cuotas aren't counted twice.
 */
export function monthlySummary(rows: SummaryRow[], month: string): MonthSummary {
  const s: MonthSummary = { month, ingresosCents: 0, reintegrosCents: 0, consumisteCents: 0, gastosMyShareCents: 0, gastosCashCents: 0, essentialMyShareCents: 0, groups: [], netCents: 0 };
  const groups = new Map<number, GroupTotal>();
  for (const r of rows) {
    if (r.currency !== "ARS") continue;
    if (r.kind === "gasto" && r.date.slice(0, 7) === month) {
      const mine = r.myShareCents ?? r.amountCents;
      s.consumisteCents += mine;
      if (r.groupId !== null) {
        const g = groups.get(r.groupId) ?? { groupId: r.groupId, name: r.groupName ?? "", essential: r.essential, myShareCents: 0, cashCents: 0 };
        g.myShareCents += mine;
        g.cashCents += r.amountCents;
        groups.set(r.groupId, g);
      }
    }
    if (summaryMonth(r) !== month) continue;
    if (r.kind === "ingreso") {
      if (r.conceptKind === "reintegro") s.reintegrosCents += r.amountCents;
      else s.ingresosCents += r.amountCents;
    } else if (r.kind === "gasto") {
      const mine = r.myShareCents ?? r.amountCents;
      s.gastosMyShareCents += mine;
      s.gastosCashCents += r.amountCents;
      if (r.essential) s.essentialMyShareCents += mine;
    }
  }
  s.groups = [...groups.values()].sort((a, b) => b.myShareCents - a.myShareCents);
  s.netCents = s.ingresosCents + s.reintegrosCents - s.gastosCashCents;
  return s;
}

/**
 * The month of `day` up to that day against the previous month up to the same day (clamped to its last one), for both
 * figures: "Consumiste" by purchase date, "Pagás" by cash date. Same rules as `monthlySummary`, so a subset of it.
 */
export function toDateSummary(rows: SummaryRow[], day: IsoDate) {
  const prevDay = addMonths(day, -1);
  const upTo = (date: IsoDate) => ({
    consumisteCents: monthlySummary(rows.filter((r) => r.date <= date), date.slice(0, 7)).consumisteCents,
    gastoCents: monthlySummary(rows.filter((r) => r.cashDate <= date), date.slice(0, 7)).gastosMyShareCents,
  });
  const now = upTo(day), prev = upTo(prevDay);
  return { day, prevDay, ...now, consumistePrevCents: prev.consumisteCents, gastoPrevCents: prev.gastoCents };
}

export interface ProjectionMonth {
  month: string;
  /** Ingresos + reintegros of the month. */
  ingresosCents: number;
  /** Every expense of the month at its cash date: own accounts plus card statements due that month. */
  egresosCents: number;
  cardDuesCents: number;
  /** What is left that month: ingresos − egresos. Not carried over to the next month. */
  netCents: number;
  negative: boolean;
}

/**
 * Month by month, nominal (no inflation), what is left each month on its own, like the spreadsheet's monthly result:
 * the monthly summary of real, previsto and virtual rows. Card statements count in the month they are due, whether
 * paid or not (payments are transfers, which the summary ignores). Pending rows whose date passed are assumed to
 * happen today, so overdue ones from earlier months land in the current month.
 */
export function projection(rows: SummaryRow[], accounts: AccountRow[], firstMonth: string, months: number, today: IsoDate): ProjectionMonth[] {
  const cards = new Set(accounts.filter((a) => a.kind === "tarjeta").map((a) => a.id));
  const all = rows.map((r) => (r.status !== "real" && r.cashDate < today ? { ...r, cashDate: today } : r));
  return Array.from({ length: months }, (_, i) => {
    const month = addMonth(firstMonth, i);
    const s = monthlySummary(all, month);
    let cardDuesCents = 0;
    for (const r of all) if (r.kind === "gasto" && r.currency === "ARS" && cards.has(r.accountId) && summaryMonth(r) === month) cardDuesCents += r.amountCents;
    return { month, ingresosCents: s.ingresosCents + s.reintegrosCents, egresosCents: s.gastosCashCents, cardDuesCents, netCents: s.netCents, negative: s.netCents < 0 };
  });
}
