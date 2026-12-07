// "Nominal | Pesos de hoy": converted on the client with the shared inflation table (GET /inflation), so every screen
// uses the same toTodayPesos rule. The choice is saved per user (PUT /settings amountsView) and shared by all screens.
import { useEffect, useState } from "preact/hooks";
import { todayAR } from "../shared/dates";
import { toTodayPesos, type InflationRow } from "../shared/inflation";
import { api, type InflationState, type Projection } from "./api";

let real: boolean | null = null;
let rows: InflationRow[] = [];
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function load() {
  loading ??= Promise.all([api<{ amountsView: "nominal" | "real" }>("/settings"), api<InflationState>("/inflation")]).then(
    ([s, i]) => ((real = s.amountsView === "real"), (rows = i.rows), emit()),
    () => void (loading = null), // retried on the next mount
  );
}

async function save(next: boolean) {
  const before = real;
  real = next;
  emit();
  await api("/settings", { method: "PUT", body: { amountsView: next ? "real" : "nominal" } }).catch(() => ((real = before), emit()));
}

export function useRealView() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    load();
    return () => void subs.delete(f);
  }, []);
  const on = !!real;
  const current = todayAR().slice(0, 7);
  /** Cents of `month` as shown: unchanged in Nominal, in today's pesos otherwise. */
  const c = (cents: number, month: string) => (on ? toTodayPesos(cents, month, current, rows).cents : cents);
  /** Some month between `month` and today had no inflation figure (counted as 0%). */
  const missing = (month: string) => on && toTodayPesos(0, month, current, rows).missing;
  return { on, c, missing };
}

/** A projection with every month's amounts converted (bars, list and totals stay consistent). */
export function convProjection(p: Projection, c: (cents: number, month: string) => number): Projection {
  return {
    ...p,
    months: p.months.map((m) => ({
      ...m,
      ingresosCents: c(m.ingresosCents, m.month),
      egresosCents: c(m.egresosCents, m.month),
      cardDuesCents: c(m.cardDuesCents, m.month),
      netCents: c(m.netCents, m.month),
      inflationDeltaCents: c(m.inflationDeltaCents, m.month),
    })),
  };
}

export const REAL_HELP = "«Pesos de hoy» solo cambia cómo ves los montos (los lleva a pesos de este mes con el IPC); «Ajustar por inflación» cambia los montos nominales proyectados de los recurrentes.";

/** The preference itself, in Ajustes → Inflación: one choice for every screen. */
export function RealToggle() {
  const v = useRealView();
  return (
    <div class="field" style={{ marginTop: 0 }}>
      <span id="real-l">Mostrar montos en</span>
      <div class="seg" role="group" aria-labelledby="real-l">
        <button type="button" aria-pressed={real === false} disabled={real === null} onClick={() => save(false)}>Nominal</button>
        <button type="button" aria-pressed={v.on} disabled={real === null} onClick={() => save(true)}>Pesos de hoy</button>
      </div>
    </div>
  );
}

/** Discreet reminder on screens with converted amounts, linking to the setting; nothing in Nominal. */
export function RealChip() {
  const v = useRealView();
  if (!v.on) return null;
  return <a class="real-chip" href="/ajustes?seccion=inflacion">En pesos de hoy · cambiar</a>;
}

/** Tag next to a converted total; nothing in Nominal. */
export function RealTag({ month, months }: { month?: string; months?: string[] }) {
  const v = useRealView();
  if (!v.on) return null;
  const miss = [...(months ?? []), ...(month ? [month] : [])].some(v.missing);
  return <span class="badge infl">en pesos de hoy{miss ? " · sin dato" : ""}</span>;
}
