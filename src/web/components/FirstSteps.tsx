// Inicio for a brand-new user: "Empezá en 3 pasos" instead of a carousel of zeros. Each step is ticked from the data.
import { useEffect, useState } from "preact/hooks";
import { formatMoney } from "../../shared/money";
import { firstSteps } from "../../shared/onboarding";
import { api, errText, type Balances } from "../api";
import { LoadError } from "./LoadError";
import { NewAccountSheet, NewCardSheet } from "./NewAccount";
import { Loading, Sk, SkList } from "./Skeleton";

/** localStorage flags, per user so two people on one phone don't share them. */
export const skipKey = (userId: number, what: "inicio" | "tarjeta") => `sharvis:${userId}:pasos:${what}`;
const read = (k: string) => {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
};
const write = (k: string) => {
  try {
    localStorage.setItem(k, "1");
  } catch {
    // private mode: the choice only lasts this visit
  }
};
export const dismissed = (userId: number) => read(skipKey(userId, "inicio"));

export function FirstSteps({ userId, onSkip }: { userId: number; onSkip: () => void }) {
  const [b, setB] = useState<Balances | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [sheet, setSheet] = useState<null | "account" | "card" | { id: number; name: string }>(null);
  const [cardSkipped, setCardSkipped] = useState(() => read(skipKey(userId, "tarjeta")));
  useEffect(() => void api<Balances>("/balances").then((r) => (setB(r), setError("")), (e) => setError(errText(e))), [version]);

  const done = () => (setSheet(null), setVersion((v) => v + 1));
  if (error) return <LoadError msg={error} />;
  if (!b) {
    return (
      <Loading>
        <section class="card"><h2><Sk w="55%" /></h2><SkList n={3} /></section>
      </Loading>
    );
  }
  const steps = firstSteps({ started: false, accounts: b.accounts, cards: b.cards }, cardSkipped);
  // The bank pays the card by default, so it goes first.
  const payers = b.accounts.filter((a) => a.bucket === "disponible").sort((x, y) => Number(y.kind === "banco") - Number(x.kind === "banco"));

  return (
    <section class="card first-steps" aria-labelledby="first-steps-title">
      <h2 id="first-steps-title">Empezá en 3 pasos</h2>
      <p class="muted" style={{ margin: "4px 0 0" }}>Con tus cuentas y su saldo de hoy, Sharvis te muestra cuánto tenés y cuánto te queda.</p>
      <ol class="steps">
        <li class={steps.accounts ? "done" : ""}>
          <Mark done={steps.accounts} n={1} />
          <div class="grow">
            <h3>Agregá tus cuentas</h3>
            <p class="muted">Banco, billetera o efectivo, con la plata que tenés hoy.</p>
            <ul class="list">
              {b.accounts.map((a) => (
                <li key={a.id} class="step-acct">
                  <span class="title">{a.name}</span>
                  {a.balanceCents !== 0
                    ? <span class="money">{formatMoney(a.balanceCents, a.currency, true)}</span>
                    : <button type="button" class="link" onClick={() => setSheet({ id: a.id, name: a.name })}>Cargar saldo</button>}
                </li>
              ))}
            </ul>
            <button type="button" class={`btn ${steps.accounts ? "secondary" : ""}`} onClick={() => setSheet("account")}>Agregar cuenta</button>
          </div>
        </li>
        <li class={steps.card ? "done" : ""}>
          <Mark done={steps.card} n={2} />
          <div class="grow">
            <h3>¿Tenés tarjeta de crédito?</h3>
            {b.cards.length > 0 ? (
              <p class="muted">{b.cards.map((c) => c.name).join(", ")}. Sus compras se pagan cuando vence el resumen.</p>
            ) : cardSkipped ? (
              <p class="muted">Sin tarjeta. Si sacás una, agregala desde Ajustes.</p>
            ) : (
              <>
                <p class="muted">Sus compras se pagan cuando vence el resumen, no el día que comprás.</p>
                <div class="step-actions">
                  <button type="button" class="btn" onClick={() => setSheet("card")}>Agregar tarjeta</button>
                  <button type="button" class="link" onClick={() => (write(skipKey(userId, "tarjeta")), setCardSkipped(true))}>No tengo</button>
                </div>
              </>
            )}
          </div>
        </li>
        <li>
          <Mark done={false} n={3} />
          <div class="grow">
            <h3>Cargá tu primer movimiento</h3>
            <p class="muted">Un gasto de hoy o tu sueldo. Después de eso ves tu resumen del mes.</p>
            <a href="/cargar" class={`btn ${steps.accounts && steps.card ? "" : "secondary"}`}>Nuevo movimiento</a>
          </div>
        </li>
      </ol>
      <button type="button" class="link" style={{ paddingLeft: 0 }} onClick={() => (write(skipKey(userId, "inicio")), onSkip())}>Saltar por ahora</button>

      {sheet === "account" && <NewAccountSheet onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "card" && <NewCardSheet payers={payers} onClose={() => setSheet(null)} onDone={done} />}
      {sheet && typeof sheet === "object" && <NewAccountSheet account={sheet} onClose={() => setSheet(null)} onDone={done} />}
    </section>
  );
}

function Mark({ done, n }: { done: boolean; n: number }) {
  return (
    <span class="step-mark" aria-label={done ? `Paso ${n}, listo` : `Paso ${n}`}>
      {done ? <span aria-hidden="true">✓</span> : <span aria-hidden="true">{n}</span>}
    </span>
  );
}
