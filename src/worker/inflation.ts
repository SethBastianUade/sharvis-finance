// Pulls inflation from the BCRA statistics API (no key needed). Used by the daily cron and the "Actualizar ahora" button.
import { sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { addMonth, todayAR } from "../shared/dates";
import { buildInflationRows, parseBcra } from "../shared/inflation";
import * as schema from "./db/schema";
import { appState, inflation } from "./db/schema";

type Db = DrizzleD1Database<typeof schema>;

const API = "https://api.bcra.gob.ar/estadisticas/v4.0/monetarias";
// 27 = monthly CPI (INDEC, as published by BCRA); 29 = REM median expected CPI for the next 12 months.
const CPI = 27, REM = 29;
export const INFLATION_SOURCE = "BCRA · API de estadísticas monetarias (variables 27 y 29)";

async function series(id: number, from: string): Promise<{ fecha: string; valor: number }[]> {
  const res = await fetch(`${API}/${id}?desde=${from}&limit=100`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`BCRA respondió ${res.status} para la variable ${id}`);
  return parseBcra(await res.json());
}

/** Fetches and upserts. Never throws: on failure the previous data stays and the error is recorded. */
export async function refreshInflation(d: Db): Promise<{ ok: boolean; error?: string }> {
  const now = new Date().toISOString().slice(0, 19) + "Z";
  try {
    const from = `${addMonth(todayAR().slice(0, 7), -24)}-01`;
    const [real, rem] = await Promise.all([series(CPI, from), series(REM, `${addMonth(todayAR().slice(0, 7), -3)}-01`)]);
    if (!real.length) throw new Error("El BCRA no devolvió inflación mensual");
    const rows = buildInflationRows(real, rem[0] ?? null);
    // Upsert in chunks (4 params per row, under D1's 100); a value the user typed by hand ("manual") always wins,
    // and unchanged values are not rewritten, so the daily run costs almost no row writes.
    for (let i = 0; i < rows.length; i += 20) {
      await d
        .insert(inflation)
        .values(rows.slice(i, i + 20).map((r) => ({ ...r, source: "bcra" as const, updatedAt: now })))
        .onConflictDoUpdate({
          target: [inflation.month, inflation.kind],
          set: { pctBp: sql`excluded.pct_bp`, updatedAt: sql`excluded.updated_at` },
          setWhere: sql`${inflation.source} <> 'manual' AND ${inflation.pctBp} <> excluded.pct_bp`,
        });
    }
    await setState(d, { inflation_checked_at: now, inflation_error: "" });
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("inflation refresh failed", error);
    await setState(d, { inflation_checked_at: now, inflation_error: error }).catch(() => {});
    return { ok: false, error };
  }
}

async function setState(d: Db, values: Record<string, string>) {
  const rows = Object.entries(values).map(([key, value]) => ({ key, value }));
  await d.insert(appState).values(rows).onConflictDoUpdate({ target: appState.key, set: { value: sql`excluded.value` } });
}
