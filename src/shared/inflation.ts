// Inflation as reference only: the projection stays nominal. Rates are basis points per month (2.2% = 220).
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
