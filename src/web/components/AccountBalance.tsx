// Top of an account's detail: what is in it today, with "Corregir saldo" and "Mover plata".
import { useEffect, useState } from "preact/hooks";
import { formatMoney, parseMoney } from "../../shared/money";
import { onAmountInput } from "../amountInput";
import { api, errText, type Balances } from "../api";
import { flash } from "../router";
import { LoadError } from "./LoadError";
import { MoveSheet } from "./MoveSheet";
import { Sheet } from "./Sheet";
import { Loading, SkFigure } from "./Skeleton";

type Acct = Balances["accounts"][number];

// Non-breaking spaces: a narrow toast must not split "$" from its number.
const signed = (cents: number, currency: Acct["currency"]) => `${cents > 0 ? "+ " : ""}${formatMoney(cents, currency)}`.replace(/ /g, "\u00a0");

/** Renders nothing for a card (it has its statement instead) and for an inactive account (not in /balances). */
export function AccountBalance({ id, version, onChanged }: { id: number; version: number; onChanged: () => void }) {
  const [b, setB] = useState<Balances | null>(null);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<"fix" | "move" | null>(null);
  useEffect(() => void api<Balances>("/balances").then((r) => (setB(r), setError("")), (e) => setError(errText(e))), [version]);
  const done = () => (setSheet(null), onChanged());

  if (error) return <LoadError msg={error} />;
  if (!b) {
    return (
      <Loading>
        <section style={{ marginTop: 18 }}>
          <SkFigure />
          <div class="row" style={{ marginTop: 12 }}><div class="sk sk-box" style={{ height: 44 }} /><div class="sk sk-box" style={{ height: 44 }} /></div>
        </section>
      </Loading>
    );
  }
  const a = b.accounts.find((x) => x.id === id);
  if (!a || a.kind === "tarjeta") return null;
  const invested = a.bucket === "invertido";
  // The same total Cuentas shows: cash plus positions, in pesos, when there are positions.
  const [cents, currency] = a.investedCents ? [a.investedCents, "ARS" as const] : [a.balanceCents, a.currency];
  const cash = invested ? a.cashCents ?? a.balanceCents : a.balanceCents;
  const movable = b.accounts.filter((x) => x.kind !== "tarjeta");
  const canMove = movable.some((x) => x.id !== id && x.currency === a.currency);
  return (
    <section style={{ marginTop: 18 }}>
      <span class="eyebrow">Saldo hoy</span>
      <strong class={`figure ${cents < 0 ? "neg" : ""}`}>{formatMoney(cents, currency, true)}</strong>
      {invested && (
        <>
          {/* a dollar account's figure is its positions in pesos: its dollars are not part of it */}
          {a.currency === "USD" && a.investedCents && cash > 0 ? (
            <span class="sub">Más <span class="num">{formatMoney(cash, a.currency, true).replace(/ /g, "\u00a0")}</span> sin invertir, que no suman al total</span>
          ) : (
            <span class="sub">Efectivo sin invertir <span class="num">{formatMoney(cash, a.currency, true)}</span></span>
          )}
          <a href="/inversiones" class="link" style={{ display: "inline-flex", alignItems: "center", paddingLeft: 0 }}>Ver inversiones →</a>
        </>
      )}
      <div class={canMove ? "row acct-actions" : "acct-actions"}>
        <button type="button" class="btn secondary" onClick={() => setSheet("fix")}>Corregir saldo</button>
        {canMove && <button type="button" class="btn secondary" onClick={() => setSheet("move")}>Mover plata</button>}
      </div>
      {sheet === "fix" && <CorrectSheet a={a} current={cash} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "move" && <MoveSheet accounts={movable} fromId={id} onClose={() => setSheet(null)} onDone={done} />}
    </section>
  );
}

/** The real balance is typed; the server works out the difference and books it as a correction. */
function CorrectSheet({ a, current, onClose, onDone }: { a: Acct; current: number; onClose: () => void; onDone: () => void }) {
  const invested = a.bucket === "invertido";
  const [amount, setAmount] = useState("");
  const [red, setRed] = useState(current < 0 && !invested && a.bucket !== "prestado");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const typed = parseMoney(amount);
  const target = typed === null ? null : red ? -typed : typed;

  async function submit(e: Event) {
    e.preventDefault();
    if (target === null) return setError("Revisá el monto");
    setBusy(true);
    setError("");
    try {
      const r = await api<{ id: number | null; diffCents: number }>(`/accounts/${a.id}/balance`, { method: "POST", body: { balanceCents: target } });
      if (r.id === null) flash("El saldo ya coincidía");
      else flash(`Saldo corregido · ${signed(r.diffCents, a.currency)}`, () => api(`/movements/${r.id}`, { method: "DELETE" }), true);
      onDone();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <Sheet title="Corregir saldo" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p class="muted" style={{ margin: 0 }}>La app dice <span class="num">{formatMoney(current, a.currency)}</span></p>
        <label class="field">
          <span>{invested ? `¿Cuánto efectivo sin invertir hay en ${a.name}?` : `¿Cuánta plata hay de verdad en ${a.name}?`}</span>
          <input class="input" autoFocus aria-describedby="fix-diff" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => onAmountInput(e, amount, setAmount)} />
        </label>
        {!invested && a.bucket !== "prestado" && (
          <label class="check">
            <input type="checkbox" checked={red} onChange={(e) => setRed(e.currentTarget.checked)} />
            Está en rojo (saldo negativo)
          </label>
        )}
        <p class="muted" style={{ margin: "8px 0 0", minHeight: "1.45em" }} id="fix-diff">
          {target === null ? "" : target === current ? "Ya coincide: no hace falta corregir." : `Se agrega una corrección de ${signed(target - current, a.currency)}`}
        </p>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}
