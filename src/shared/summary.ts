// Balances, monthly summary and the 12-month projection. Pure functions over rows already read from D1.
// shortcut: everything here is ARS only (USD rows are skipped); add per-currency totals plus an exchange rate when USD accounts matter.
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

export type Balances = { byAccount: Record<number, number>; byBucket: Record<Bucket, number> };

/** Where a movement's money really sits: a card's movements hit the account that pays the card. */
const owner = (id: number, accounts: Map<number, AccountRow>) => {
  const a = accounts.get(id);
  return a?.kind === "tarjeta" && a.paysFromAccountId ? a.paysFromAccountId : id;
};

/** Signed amounts a movement adds to each (owning) account. */
export function effects(m: FlowRow, accounts: Map<number, AccountRow>): [number, number][] {
  if (m.currency !== "ARS") return [];
  const from = owner(m.accountId, accounts);
  switch (m.kind) {
    case "gasto":
      return [[from, -m.amountCents]];
    case "ingreso":
    case "ajuste": // ajuste carries its own sign
      return [[from, m.amountCents]];
    case "transfer":
      return m.toAccountId ? [[from, -m.amountCents], [owner(m.toAccountId, accounts), m.amountCents]] : [];
  }
}

export function balances(rows: FlowRow[], accounts: AccountRow[]): Balances {
  const map = new Map(accounts.map((a) => [a.id, a]));
  const byAccount: Record<number, number> = {};
  const byBucket: Record<Bucket, number> = { disponible: 0, invertido: 0, prestado: 0 };
  for (const r of rows)
    for (const [id, delta] of effects(r, map)) {
      byAccount[id] = (byAccount[id] ?? 0) + delta;
      const b = map.get(id)?.bucket as Bucket | undefined;
      if (b && b in byBucket) byBucket[b] += delta;
    }
  return { byAccount, byBucket };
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
  gastosMyShareCents: number;
  gastosCashCents: number;
  essentialMyShareCents: number;
  groups: GroupTotal[];
  /** Ingresos + reintegros − gastos (cash), like the spreadsheet's monthly result. Transfers and ajustes don't count. */
  netCents: number;
}

/** Real and previsto rows, by cash month (shifted by `appliesNextMonth`). */
export function monthlySummary(rows: SummaryRow[], month: string): MonthSummary {
  const s: MonthSummary = { month, ingresosCents: 0, reintegrosCents: 0, gastosMyShareCents: 0, gastosCashCents: 0, essentialMyShareCents: 0, groups: [], netCents: 0 };
  const groups = new Map<number, GroupTotal>();
  for (const r of rows) {
    if (r.currency !== "ARS" || summaryMonth(r) !== month) continue;
    if (r.kind === "ingreso") {
      if (r.conceptKind === "reintegro") s.reintegrosCents += r.amountCents;
      else s.ingresosCents += r.amountCents;
    } else if (r.kind === "gasto") {
      const mine = r.myShareCents ?? r.amountCents;
      s.gastosMyShareCents += mine;
      s.gastosCashCents += r.amountCents;
      if (r.essential) s.essentialMyShareCents += mine;
      if (r.groupId !== null) {
        const g = groups.get(r.groupId) ?? { groupId: r.groupId, name: r.groupName ?? "", essential: r.essential, myShareCents: 0, cashCents: 0 };
        g.myShareCents += mine;
        g.cashCents += r.amountCents;
        groups.set(r.groupId, g);
      }
    }
  }
  s.groups = [...groups.values()].sort((a, b) => b.myShareCents - a.myShareCents);
  s.netCents = s.ingresosCents + s.reintegrosCents - s.gastosCashCents;
  return s;
}

export interface ProjectionMonth {
  month: string;
  inCents: number;
  outCents: number;
  endCents: number;
}

/**
 * Disponible month by month, nominal (no inflation applied), from today's real balance.
 * `future` = every row due after today (any status, incl. card installments and expanded series) plus overdue
 * "previsto" rows, which are assumed to still happen this month.
 */
export function projection(
  openingDisponible: number,
  future: (FlowRow & { cashDate: IsoDate })[],
  accounts: AccountRow[],
  firstMonth: string,
  months: number,
): { months: ProjectionMonth[]; firstNegative: string | null } {
  const map = new Map(accounts.map((a) => [a.id, a]));
  const out: ProjectionMonth[] = Array.from({ length: months }, (_, i) => ({ month: addMonth(firstMonth, i), inCents: 0, outCents: 0, endCents: 0 }));
  const index = new Map(out.map((m, i) => [m.month, i]));
  for (const r of future) {
    const i = r.cashDate.slice(0, 7) < firstMonth ? 0 : index.get(r.cashDate.slice(0, 7));
    if (i === undefined) continue;
    for (const [id, delta] of effects(r, map)) {
      if (map.get(id)?.bucket !== "disponible") continue;
      if (delta > 0) out[i]!.inCents += delta;
      else out[i]!.outCents -= delta;
    }
  }
  let bal = openingDisponible;
  let firstNegative: string | null = null;
  for (const m of out) {
    bal += m.inCents - m.outCents;
    m.endCents = bal;
    if (bal < 0 && !firstNegative) firstNegative = m.month;
  }
  return { months: out, firstNegative };
}
