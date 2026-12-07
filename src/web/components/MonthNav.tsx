// The one month selector: ‹ Diciembre 2026 ›, with "Hoy" to jump back when another month is shown.
import { addMonth, todayAR } from "../../shared/dates";

const NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
export const monthTitle = (ym: string) => `${NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

const Arrow = ({ d }: { d: string }) => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d={d} /></svg>
);

/** `month` is YYYY-MM, or null while the screen does not know it yet (the arrows wait). */
export function MonthNav({ month, onChange }: { month: string | null; onChange: (m: string) => void }) {
  const now = todayAR().slice(0, 7);
  return (
    <div class="month-nav" role="group" aria-label="Mes">
      <button type="button" class="icon-btn" aria-label="Mes anterior" disabled={!month} onClick={() => month && onChange(addMonth(month, -1))}>
        <Arrow d="m15 6-6 6 6 6" />
      </button>
      <span class="month-label" aria-live="polite">{month ? monthTitle(month) : ""}</span>
      <button type="button" class="icon-btn" aria-label="Mes siguiente" disabled={!month} onClick={() => month && onChange(addMonth(month, 1))}>
        <Arrow d="m9 6 6 6-6 6" />
      </button>
      {/* Always laid out (hidden on the current month) so the label never shifts when it appears. */}
      <button type="button" class="month-today" aria-label="Volver al mes actual" hidden={!month || month === now} onClick={() => onChange(now)}>Hoy</button>
    </div>
  );
}
