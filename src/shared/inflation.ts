// Inflation: reference figures and, when the user opts in, inflating future recurring amounts. Rates are basis points per month (2.2% = 220).
import { addMonth } from "./dates.ts";

export interface InflationRow {
  month: string; // YYYY-MM
  kind: "real" | "rem";
  pctBp: number;
}

/** BCRA statistics API v4 response → [{ fecha, valor }], newest first as the API returns it. */
export function parseBcra(json: unknown): { fecha: string; valor: number }[] {
  const detalle = (json as { results?: { detalle?: { fecha: string; valor: number }[] }[] })?.results?.[0]?.detalle;
  if (!Array.isArray(detalle)) throw new Error("Respuesta del BCRA sin datos");
  return detalle.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) && Number.isFinite(d.valor));
}

/** Monthly rate equivalent to an annual one: (1 + a)^(1/12) − 1, in basis points. */
export const monthlyFromAnnualBp = (annualPct: number) => Math.round((Math.pow(1 + annualPct / 100, 1 / 12) - 1) * 10_000);

/**
 * Rows to store: monthly CPI as `real`, and for the 12 months after the last real one, `rem` = the monthly
 * equivalent of the REM's expected inflation for the next 12 months (BCRA publishes no monthly path as an API).
 */
export function buildInflationRows(real: { fecha: string; valor: number }[], remAnnual: { fecha: string; valor: number } | null): InflationRow[] {
  const rows: InflationRow[] = real.map((r) => ({ month: r.fecha.slice(0, 7), kind: "real", pctBp: Math.round(r.valor * 100) }));
  const lastReal = rows.map((r) => r.month).sort().at(-1);
  if (remAnnual && lastReal) {
    const bp = monthlyFromAnnualBp(remAnnual.valor);
    for (let i = 1; i <= 12; i++) rows.push({ month: addMonth(lastReal, i), kind: "rem", pctBp: bp });
  }
  return rows;
}

/** Rate for a month: the real one when published, else the REM expectation, else null. */
export function rateFor(month: string, rows: InflationRow[]): { pctBp: number; kind: "real" | "rem" } | null {
  const real = rows.find((r) => r.month === month && r.kind === "real");
  const rem = rows.find((r) => r.month === month && r.kind === "rem");
  const hit = real ?? rem;
  return hit ? { pctBp: hit.pctBp, kind: hit.kind } : null;
}

/** Spending change after inflation: (1 + nominal) / (1 + cpi) − 1, in basis points. null without both numbers. */
export function realChangeBp(currentCents: number, previousCents: number, cpiBp: number | null): number | null {
  if (previousCents <= 0 || cpiBp === null) return null;
  return Math.round((currentCents / previousCents / (1 + cpiBp / 10_000) - 1) * 10_000);
}

/** Which future recurring amounts follow inflation (a per-user setting). */
export const ADJUST_MODES = ["none", "gastos", "ingresos", "ambos"] as const;
export type AdjustMode = (typeof ADJUST_MODES)[number];

/**
 * `baseCents` priced in `baseMonth`, carried to `targetMonth` by compounding each month after the base through the
 * target (real CPI, else REM; a typed value already replaced the row). A month with no data counts as 0% and sets
 * `missing`, so the UI can say "sin dato". Rounded to cents once, at the end.
 */
export function inflateAmount(baseCents: number, baseMonth: string, targetMonth: string, rows: InflationRow[]): { cents: number; factor: number; missing: boolean } {
  let factor = 1, missing = false;
  for (let m = addMonth(baseMonth, 1); m <= targetMonth; m = addMonth(m, 1)) {
    const r = rateFor(m, rows);
    if (r) factor *= 1 + r.pctBp / 10_000;
    else missing = true;
  }
  return { cents: Math.round(baseCents * factor), factor, missing };
}

/**
 * "Pesos de hoy": a nominal amount of `month` in pesos of `current`. A past amount is carried up with the CPI of each
 * month after it through `current` (same rates as inflateAmount: typed > real > REM); a future one is divided by the
 * expected inflation from `current` to its month. A month without data counts 0% and sets `missing`.
 */
export function toTodayPesos(cents: number, month: string, current: string, rows: InflationRow[]): { cents: number; missing: boolean } {
  if (month <= current) {
    const r = inflateAmount(cents, month, current, rows);
    return { cents: r.cents, missing: r.missing };
  }
  const { factor, missing } = inflateAmount(1, current, month, rows);
  return { cents: Math.round(cents / factor), missing };
}

export interface Adjustable {
  kind: string;
  status: string;
  date: string;
  cashDate: string;
  amountCents: number;
  myShareCents: number | null;
  seriesKind?: "cuotas" | "repeticion" | null;
  virtual?: true;
  /** Set when the amount was inflated: what it was before. */
  nominalCents?: number;
  inflationMissing?: boolean;
}

/**
 * Inflates the future occurrences of monthly series ("todos los meses": virtual ones, and stored previsto rows of a
 * repetition series) whose kind the mode covers. Real rows, card installments (cuotas), one-off previstos and
 * anything due today or earlier keep their amount. `baseMonthOf` says in which month the copied amount was priced.
 */
export function adjustRows<T extends Adjustable>(rows: T[], mode: AdjustMode, inflationRows: InflationRow[], today: string, baseMonthOf: (r: T) => string | null): T[] {
  if (mode === "none") return rows;
  const kinds = mode === "ambos" ? ["gasto", "ingreso"] : [mode === "gastos" ? "gasto" : "ingreso"];
  return rows.map((r) => {
    if (r.status === "real" || r.cashDate <= today || !kinds.includes(r.kind) || !(r.virtual || r.seriesKind === "repeticion")) return r;
    const base = baseMonthOf(r);
    const target = r.date.slice(0, 7);
    if (!base || target <= base) return r;
    const { cents, factor, missing } = inflateAmount(r.amountCents, base, target, inflationRows);
    if (cents === r.amountCents && !missing) return r;
    const myShareCents = r.myShareCents === null ? null : Math.min(cents, Math.round(r.myShareCents * factor));
    return { ...r, amountCents: cents, myShareCents, nominalCents: r.amountCents, inflationMissing: missing };
  });
}
