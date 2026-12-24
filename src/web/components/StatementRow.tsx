// One card statement's closing and due dates, editable to match the real one (Ajustes and the card detail).
import { useState } from "preact/hooks";
import { addDays, isIsoDate, todayAR } from "../../shared/dates";
import type { Statement } from "../api";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
export const shortDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

export function StatementRow({ row, dueOffsetDays, onSave, onReset }: {
  row: Statement; dueOffsetDays: number; onSave: (b: { closingDate: string; dueDate: string }) => void; onReset: () => void;
}) {
  const [closingDate, setClosing] = useState(row.closingDate);
  const [dueDate, setDue] = useState(row.dueDate);
  const dirty = closingDate !== row.closingDate || dueDate !== row.dueDate;
  // The due date follows the closing one, and stays editable.
  const changeClosing = (v: string) => {
    setClosing(v);
    if (isIsoDate(v)) setDue(addDays(v, dueOffsetDays));
  };
  return (
    <div style={{ marginTop: 10 }}>
      <span class="title">{monthLabel(row.month)}{row.overridden && <span class="badge" style={{ marginLeft: 6 }}>fechas fijas</span>}</span>
      <div class="row">
        <label class="field"><span>Cierre</span><input class="input" type="date" required value={closingDate} onInput={(e) => changeClosing(e.currentTarget.value)} /></label>
        <label class="field"><span>Vence</span><input class="input" type="date" required value={dueDate} onInput={(e) => setDue(e.currentTarget.value)} /></label>
      </div>
      {dirty ? (
        <button type="button" class="btn" style={{ marginTop: 6 }} onClick={() => onSave({ closingDate, dueDate })}>Guardar</button>
      ) : (
        // A closed statement is never moved back to a rule that may be newer than it.
        row.overridden && row.closingDate >= todayAR() && <button type="button" class="btn secondary" style={{ marginTop: 6 }} onClick={onReset}>Volver a la regla</button>
      )}
    </div>
  );
}
