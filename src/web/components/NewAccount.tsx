// Quick account and card creation for first steps and Cuentas: name plus today's balance in one go, without Ajustes.
import { useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { parseMoney } from "../../shared/money";
import { onAmountInput } from "../amountInput";
import { api, errText, type Account, type Currency } from "../api";
import { CLOSING_OPTIONS, closingLabel } from "../closing";
import { Sheet } from "./Sheet";

type Bucket = "disponible" | "invertido" | "prestado";
const KINDS: Record<Bucket, [string, string][]> = {
  disponible: [["banco", "Banco"], ["billetera", "Billetera virtual"], ["efectivo", "Efectivo"]],
  invertido: [["broker", "Broker o inversión"]],
  prestado: [["prestamos", "Plata prestada"]],
};

/** Today's balance as an ajuste, the same movement as "Ajustar el saldo" in Nuevo movimiento. */
const setBalance = (accountId: number, cents: number) =>
  api("/movements", { method: "POST", body: { kind: "ajuste", status: "real", date: todayAR(), accountId, amountCents: cents, note: "Saldo inicial" } });

/** A new account (or only the balance of `account`, for the template's Efectivo). */
export function NewAccountSheet({ bucket = "disponible", account, onClose, onDone }: {
  bucket?: Bucket; account?: { id: number; name: string }; onClose: () => void; onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState(KINDS[bucket][0]![0]);
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    const cents = amount.trim() ? parseMoney(amount) : 0;
    if (cents === null || cents < 0) return setError("Revisá el monto: por ejemplo 150.000 o 1500,50");
    if (!account && !name.trim()) return setError("Poné un nombre, por ejemplo Banco Nación o Mercado Pago");
    setBusy(true);
    setError("");
    let id = account?.id;
    try {
      id ??= (await api<Account>("/accounts", { method: "POST", body: { name: name.trim(), kind, bucket, currency } })).id;
      if (cents > 0) await setBalance(id, cents);
      onDone();
    } catch (err) {
      setBusy(false);
      // The account may exist already; a retry then only needs the balance.
      setError(id && !account ? `La cuenta se creó, pero no su saldo: ${errText(err)}. Cargalo con "Ajustar el saldo" en Nuevo movimiento.` : errText(err));
    }
  }

  return (
    <Sheet title={account ? `Saldo de ${account.name}` : "Agregar cuenta"} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {!account && (
          <>
            <label class="field">
              <span>Nombre</span>
              <input class="input" autoFocus value={name} maxLength={60} placeholder="Banco Nación, Mercado Pago…" onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <div class="row">
              <label class="field">
                <span>Tipo</span>
                <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value)}>
                  {KINDS[bucket].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <label class="field">
                <span>Moneda</span>
                <select class="input" value={currency} onChange={(e) => setCurrency(e.currentTarget.value as Currency)}>
                  <option value="ARS">Pesos</option>
                  <option value="USD">Dólares</option>
                </select>
              </label>
            </div>
          </>
        )}
        <label class="field">
          <span>¿Cuánta plata tenés hoy en esta cuenta?</span>
          <input class="input" autoFocus={!!account} inputMode="decimal" autocomplete="off" placeholder="0" value={amount} onInput={(e) => onAmountInput(e, amount, setAmount)} />
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy} style={{ marginTop: 16 }}>{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}

/** A credit card: closes on a weekday rule (last Thursday by default) and is due some days later, paid from one account. */
export function NewCardSheet({ payers, onClose, onDone }: { payers: { id: number; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [closing, setClosing] = useState("4:30");
  const [days, setDays] = useState("8");
  const [payer, setPayer] = useState(String(payers[0]?.id ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const { closingDay, closingWeekday } = CLOSING_OPTIONS.find((o) => o.value === closing)!;
  const hint = closingLabel(closingDay, closingWeekday);

  async function submit(e: Event) {
    e.preventDefault();
    const due = Number(days);
    if (!name.trim()) return setError("Poné un nombre, por ejemplo Visa o Amex");
    if (!Number.isInteger(due) || due < 1 || due > 31) return setError("Los días hasta el vencimiento van de 1 a 31");
    setBusy(true);
    setError("");
    try {
      await api("/accounts", {
        method: "POST",
        body: { name: name.trim(), kind: "tarjeta", currency: "ARS", bucket: null, closingDay, closingWeekday, dueOffsetDays: due, paysFromAccountId: payer ? Number(payer) : null },
      });
      onDone();
    } catch (err) {
      setBusy(false);
      setError(errText(err));
    }
  }

  return (
    <Sheet title="Agregar tarjeta" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label class="field">
          <span>Nombre</span>
          <input class="input" autoFocus value={name} maxLength={60} placeholder="Visa, Amex…" onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Cierra el</span>
          <select class="input" value={closing} onChange={(e) => setClosing(e.currentTarget.value)}>
            {CLOSING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label class="field">
          <span>Vence a los</span>
          <input class="input" type="number" inputMode="numeric" min={1} max={31} value={days} onInput={(e) => setDays(e.currentTarget.value)} aria-describedby="due-hint" />
        </label>
        <p class="muted hint" id="due-hint" style={{ margin: "6px 0 0" }}>{hint[0]!.toUpperCase() + hint.slice(1)} y vence a los días que pongas (suele ser 8).</p>
        {payers.length > 0 && (
          <label class="field">
            <span>Se paga desde</span>
            <select class="input" value={payer} onChange={(e) => setPayer(e.currentTarget.value)}>
              {payers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy} style={{ marginTop: 16 }}>{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}
