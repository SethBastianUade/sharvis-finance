// "Te alcanza hasta": how long Disponible lasts. Monthly granularity: every flow of a month counts at once, the
// current month whole (conservative: part of it is already spent and inside Disponible).
import { addDays, addMonth, type IsoDate } from "./dates.ts";
import type { SummaryRow } from "./summary.ts";

export type RunwayRow = SummaryRow & { seriesKind?: "cuotas" | "repeticion" | null };

/**
 * Essential level: average monthly cash total of real gastos in essential groups over `months` (closed months),
 * by cash date, so a card purchase counts under its concept's group in the month its statement is due.
 */
export function essentialLevel(rows: RunwayRow[], months: string[]): number {
  if (!months.length) return 0;
  const set = new Set(months);
  let sum = 0;
  for (const r of rows) if (r.kind === "gasto" && r.status === "real" && r.essential && r.currency === "ARS" && set.has(r.cashDate.slice(0, 7))) sum += r.amountCents;
  return Math.round(sum / months.length);
}

export interface RunwayFlow { month: string; ingresosCents: number; cuotasCents: number }

/**
 * Per month from `firstMonth`: planned ingresos (pending rows; overdue ones count now, reintegros left out) and card
 * installments still to pay for NON-essential purchases (essential ones are inside the level: not counted twice).
 */
export function plannedFlows(rows: RunwayRow[], firstMonth: string, count: number, today: IsoDate): RunwayFlow[] {
  const out = Array.from({ length: count }, (_, i) => ({ month: addMonth(firstMonth, i), ingresosCents: 0, cuotasCents: 0 }));
  const at = new Map(out.map((f) => [f.month, f]));
  for (const r of rows) {
    if (r.currency !== "ARS") continue;
    if (r.kind === "ingreso" && r.status !== "real" && r.conceptKind !== "reintegro") {
      const f = at.get((r.cashDate < today ? today : r.cashDate).slice(0, 7));
      if (f) f.ingresosCents += r.amountCents;
    } else if (r.kind === "gasto" && r.seriesKind === "cuotas" && !r.essential && r.cashDate >= today) {
      const f = at.get(r.cashDate.slice(0, 7));
      if (f) f.cuotasCents += r.amountCents;
    }
  }
  return out;
}

export interface RunwayMonth extends RunwayFlow { essentialCents: number; balanceCents: number }

export interface Runway {
  disponibleCents: number;
  levelCents: number;
  months: RunwayMonth[];
  /** Scenario A: first month whose cumulative balance is below zero; null = lasts the whole horizon. */
  runsOutMonth: string | null;
  /** Scenario B: Disponible / level, one decimal; null = no essential spending ("sin límite"). */
  coverageMonths: number | null;
  coverageDate: IsoDate | null;
}

export function runway(disponibleCents: number, levelCents: number, flows: RunwayFlow[], today: IsoDate): Runway {
  let bal = disponibleCents;
  const months = flows.map((f) => {
    bal += f.ingresosCents - levelCents - f.cuotasCents;
    return { ...f, essentialCents: levelCents, balanceCents: bal };
  });
  const coverage = levelCents > 0 ? Math.max(0, Math.round((disponibleCents / levelCents) * 10) / 10) : null;
  return {
    disponibleCents,
    levelCents,
    months,
    runsOutMonth: months.find((m) => m.balanceCents < 0)?.month ?? null,
    coverageMonths: coverage,
    coverageDate: coverage === null ? null : addDays(today, Math.round(coverage * 30.44)), // 30.44 = average days per month
  };
}
