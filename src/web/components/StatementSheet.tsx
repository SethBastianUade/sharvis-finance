// Paying a card statement: shared by Agenda and the card's detail in Cuentas.
import { useState } from "preact/hooks";
import { Sheet } from "./Sheet";
import { formatMoney, parseMoney } from "../../shared/money";
import { onAmountInput } from "../amountInput";
import { api, errText, type Account, type AgendaRow, type Line } from "../api";

type Names = Map<number, string>;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const centsText = (c: number) => formatMoney(c).replace(/^[−\s]*\$\s/, "");

export function rowTitle(r: AgendaRow, names: Names) {
  if (r.kind === "transfer") return `${names.get(r.accountId) ?? "?"} → ${names.get(r.toAccountId ?? 0) ?? "?"}`;
  return r.conceptName ?? (r.kind === "ajuste" ? "Ajuste" : "—");
}

export /** A card statement: what is in it, and paying it as a transfer from the account the money actually came out of. */
function StatementSheet({ line, today, accounts, names, onClose, onDone }: { line: Line; today: string; accounts: Account[]; names: Names; onClose: () => void; onDone: () => void }) {
  const card = accounts.find((a) => a.id === line.accountId);
  const sources = accounts.filter((a) => a.active && a.kind !== "tarjeta" && a.currency === (card?.currency ?? "ARS"));
  const outstanding = line.outstandingCents ?? Math.abs(line.pendingCents || line.effectCents);
  const paid = line.paid ?? !line.pending;
  const [from, setFrom] = useState(String(sources.find((a) => a.id === card?.paysFromAccountId)?.id ?? sources[0]?.id ?? ""));
  const [amount, setAmount] = useState(centsText(outstanding));
  const [date, setDate] = useState(today);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function pay(e: Event) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (cents === null || cents <= 0) return setError("Revisá el monto");
    setBusy(true);
    setError("");
    try {
      await api("/agenda/confirm", {
        method: "POST",
        body: { type: "statement", accountId: line.accountId, dueDate: line.cashDate, fromAccountId: Number(from), amountCents: cents, date },
      });
      onDone();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }
  return (
    <Sheet title={`${names.get(line.accountId) ?? "Tarjeta"} · vence ${shortDate(line.cashDate)}`} onClose={onClose}>
      {/* the fade says there is more; the bottom padding keeps the last row clear of it */}
      <ul class="list" style={{ maxHeight: "34vh", overflowY: "auto", paddingBottom: 20, maskImage: "linear-gradient(#000 calc(100% - 20px), transparent)", WebkitMaskImage: "linear-gradient(#000 calc(100% - 20px), transparent)" }}>
        {line.rows.map((r, i) => (
          <li key={r.id ?? `v${i}`} style={{ display: "flex", gap: 8, padding: "8px 0", alignItems: "baseline" }}>
            <span class="grow">
              <span class="title">{rowTitle(r, names)}</span>
              <span class="sub">
                compra {shortDate(r.date)}
                {r.origAmountCents && <span class="badge">{formatMoney(r.origAmountCents, "USD")}</span>}
                {r.seriesKind === "cuotas" && <span class="badge">cuota {r.seriesIndex}/{r.seriesTotal}</span>}
              </span>
            </span>
            <span class={r.virtual ? "money est" : "money"}>{r.virtual && <span aria-label="estimado">≈ </span>}{formatMoney(r.kind === "ingreso" ? r.amountCents : -r.amountCents)}</span>
          </li>
        ))}
      </ul>
      <div class="totals" style={{ borderTop: 0 }}>
        <div><span class="sub">Total del resumen</span><strong>{formatMoney(line.totalCents ?? Math.abs(line.effectCents))}</strong></div>
        <div>
          <span class="sub">{paid ? "Pagado" : "Por pagar"}</span>
          <strong class={paid ? "pos" : "debt"}>{paid ? "✓" : formatMoney(outstanding)}</strong>
        </div>
      </div>
      {!paid && (
        <form onSubmit={pay}>
          <label class="field">
            <span>Lo pagaste desde</span>
            <select class="input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
              {sources.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <div class="row">
            <label class="field">
              <span>Monto</span>
              <input class="input" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => onAmountInput(e, amount, setAmount)} />
            </label>
            <label class="field">
              <span>Fecha</span>
              <input class="input" type="date" required value={date} onInput={(e) => setDate(e.currentTarget.value)} />
            </label>
          </div>
          {error && <p class="error" role="alert">{error}</p>}
          <button class="btn block" disabled={busy || !from}>{busy ? "Guardando…" : "Marcar pagado"}</button>
        </form>
      )}
      <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cerrar</button>
    </Sheet>
  );
}
