// "Mover plata": a transfer between the user's own accounts, from Cuentas or from one account's detail.
import { useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { formatMoney, parseMoney } from "../../shared/money";
import { onAmountInput } from "../amountInput";
import { api, errText, type Balances } from "../api";
import { Sheet } from "./Sheet";

export function MoveSheet({ accounts, fromId, onClose, onDone }: { accounts: Balances["accounts"]; fromId?: number; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(String(fromId ?? accounts[0]?.id ?? ""));
  const fromAcct = accounts.find((a) => String(a.id) === from);
  // A movement has one amount, so money only moves between accounts in the same currency.
  const targets = accounts.filter((a) => String(a.id) !== from && a.currency === fromAcct?.currency);
  const [to, setTo] = useState(String(targets[0]?.id ?? ""));
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayAR());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toValid = targets.some((a) => String(a.id) === to) ? to : String(targets[0]?.id ?? "");

  async function submit(e: Event) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (cents === null || cents <= 0) return setError("Revisá el monto");
    if (!toValid) return setError("Elegí la cuenta destino");
    setBusy(true);
    setError("");
    try {
      await api("/movements", {
        method: "POST",
        body: { kind: "transfer", status: "real", date, accountId: Number(from), toAccountId: Number(toValid), amountCents: cents, ...(note.trim() && { note: note.trim() }) },
      });
      onDone();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <Sheet title="Mover plata" onClose={onClose}>
      <form onSubmit={submit}>
        <label class="field">
          <span>Desde</span>
          <select class="input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {formatMoney(a.balanceCents, a.currency)}</option>)}
          </select>
        </label>
        <label class="field">
          <span>Hacia</span>
          <select class="input" value={toValid} onChange={(e) => setTo(e.currentTarget.value)}>
            {targets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <div class="row">
          <label class="field">
            <span>Monto</span>
            <input class="input" inputMode="decimal" autocomplete="off" placeholder="0" required value={amount} onInput={(e) => onAmountInput(e, amount, setAmount)} />
          </label>
          <label class="field">
            <span>Fecha</span>
            <input class="input" type="date" required value={date} onInput={(e) => setDate(e.currentTarget.value)} />
          </label>
        </div>
        <label class="field">
          <span>Nota (opcional)</span>
          <input class="input" value={note} maxLength={200} onInput={(e) => setNote(e.currentTarget.value)} />
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy}>{busy ? "Moviendo…" : "Mover"}</button>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}
