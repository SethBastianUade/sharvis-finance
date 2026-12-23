// Cuentas: what is in each account right now, what the cards will take, and "Mover plata" between accounts.
import { useEffect, useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { formatMoney, parseMoney } from "../../shared/money";
import { onAmountInput } from "../amountInput";
import { api, errText, type Balances } from "../api";
import { Sheet } from "../components/Sheet";
import { navigate } from "../router";
import { Loading, Sk, SkExplain, SkFigure, SkList, SkTotals } from "../components/Skeleton";
import { Explain } from "../components/SpendHelp";
import { LoadError } from "../components/LoadError";
import { NewAccountSheet } from "../components/NewAccount";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const BUCKETS = [["disponible", "Disponible hoy"], ["invertido", "Invertido"], ["prestado", "Prestado"]] as const;
const KIND: Record<string, string> = { banco: "Banco", billetera: "Billetera", efectivo: "Efectivo", broker: "Broker", prestamos: "Préstamos" };

type Acct = Balances["accounts"][number];

export function Cuentas() {
  const [b, setB] = useState<Balances | null>(null);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState(false);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const added = () => (setAdding(false), setVersion((v) => v + 1));
  useEffect(() => void api<Balances>("/balances").then((r) => (setB(r), setError("")), (e) => setError(errText(e))), [version]);

  const accounts = (b?.accounts ?? []).filter((a) => a.kind !== "tarjeta");
  // From Inicio's Invertido / Prestado cards: only that bucket, with a way to create its first account.
  const only = BUCKETS.find(([key]) => key === new URLSearchParams(location.search).get("bucket"));
  if (only) {
    const [key, label] = only;
    const list = accounts.filter((a) => a.bucket === key);
    return (
      <main class="screen">
        <div class="top">
          <div>
            <a href="/cuentas" class="eyebrow">← Cuentas</a>
            <h1>{label}</h1>
          </div>
        </div>
        {error && <LoadError msg={error} />}
        {!b && !error && (
          <Loading>
            <section style={{ marginTop: 18 }}><SkFigure /><SkList n={2} variant="panel" style={{ marginTop: 16 }} /></section>
          </Loading>
        )}
        {b && (list.length > 0 ? (
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">{key === "disponible" ? label : `Total ${label.toLowerCase()}`}</span>
            <strong class="figure">{formatMoney(b.buckets[key], "ARS", true)}</strong>
            <ul class="list panel" style={{ marginTop: 16 }}>{list.map((a) => <AccountRow key={a.id} a={a} />)}</ul>
          </section>
        ) : (
          <section class="empty" style={{ marginTop: 24 }}>
            <p class="muted">{key === "invertido" ? "Todavía no cargaste cuentas de inversión (broker, plazo fijo, FCI)." : "Todavía no cargaste plata prestada a terceros."}</p>
            <button class="btn" onClick={() => setAdding(true)}>Agregar cuenta</button>
          </section>
        ))}
        {adding && <NewAccountSheet bucket={key} onClose={() => setAdding(false)} onDone={added} />}
      </main>
    );
  }
  return (
    <main class="screen">
      <div class="top">
        <h1>Cuentas</h1>
        <button class="btn secondary" style={{ height: 44 }} onClick={() => setMoving(true)} disabled={accounts.length < 2}>Mover plata</button>
      </div>
      {error && <LoadError msg={error} />}

      {!b && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}>
            <SkFigure />
            <SkTotals n={2} />
            <SkExplain />
          </section>
          <section class="card">
            <div class="day-head"><h2><Sk w={110} /></h2><span class="money"><Sk w={90} /></span></div>
            <SkList n={3} />
          </section>
        </Loading>
      )}
      {b && (
        <>
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">Disponible hoy</span>
            <strong class={`figure ${b.totalDisponibleCents < 0 ? "neg" : ""}`}>{formatMoney(b.totalDisponibleCents, "ARS", true)}</strong>
            <div class="totals">
              <div><span class="sub">Tarjetas a pagar</span><strong class="debt">{formatMoney(b.cardsPendingCents, "ARS", true)}</strong></div>
              <div><span class="sub">Te queda tras las tarjetas</span><strong class={b.availableAfterCardsCents < 0 ? "neg" : undefined}>{formatMoney(b.availableAfterCardsCents, "ARS", true)}</strong></div>
            </div>
            <Explain title="¿Cómo se pagan las tarjetas?">Con la plata del total: al pagar un resumen elegís de qué cuenta sale. "Te queda tras las tarjetas" es lo disponible hoy menos lo que debés de tarjetas.</Explain>
          </section>

          {/* A new user has only the template's Efectivo: offer adding accounts right here, not in Ajustes. */}
          {accounts.length <= 1 && b.cards.length === 0 && (
            <section class="card empty">
              <h2>Agregá tus cuentas</h2>
              <p class="muted" style={{ margin: 0 }}>Tu banco, tus billeteras y cuánta plata tenés hoy en cada una.</p>
              <button class="btn" onClick={() => setAdding(true)}>Agregar cuenta</button>
            </section>
          )}

          {BUCKETS.map(([key, label]) => {
            const list = accounts.filter((a) => a.bucket === key);
            if (list.length === 0) return null;
            return (
              <section class="card" key={key}>
                <div class="day-head">
                  {/* its total is the figure above, under the same name */}
                  <h2>{key === "disponible" ? "Bancos y billeteras" : label}</h2>
                  {key !== "disponible" && <span class="money">{formatMoney(b.buckets[key], "ARS", true)}</span>}
                </div>
                {key === "invertido" && <a href="/inversiones" class="link" style={{ display: "inline-flex", alignItems: "center", paddingLeft: 0 }}>Ver inversiones →</a>}
                <ul class="list">
                  {list.map((a) => <AccountRow key={a.id} a={a} />)}
                </ul>
              </section>
            );
          })}

          {b.cards.length > 0 && (
            <section class="card">
              <h2>Tarjetas</h2>
              <ul class="list">
                {b.cards.map((c) => (
                  <li key={c.id}>
                    <button class="item" onClick={() => navigate(`/cuentas/${c.id}`)}>
                      <span class="grow">
                        <span class="title">{c.name}</span>
                        <span class="sub">
                          {c.nextDueDate ? (
                            // The oldest unpaid statement: past its due date it is overdue, not "vence".
                            c.nextDueDate < todayAR()
                              ? <><span class="neg">vencido {shortDate(c.nextDueDate)}</span> · <span class="num">{formatMoney(c.nextDueCents)}</span></>
                              : <>vence {shortDate(c.nextDueDate)} · <span class="num">{formatMoney(c.nextDueCents)}</span></>
                          ) : "sin vencimientos"}
                        </span>
                      </span>
                      <span class={`money ${c.debtCents > 0 ? "debt" : ""}`}>{formatMoney(c.debtCents, "ARS", true)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <p style={{ marginTop: 18 }}><a href="/movimientos" class="link" style={{ paddingLeft: 0 }}>Todos los movimientos →</a></p>
        </>
      )}

      {adding && <NewAccountSheet onClose={() => setAdding(false)} onDone={added} />}
      {moving && b && <MoveSheet accounts={accounts} onClose={() => setMoving(false)} onDone={() => (setMoving(false), setVersion((v) => v + 1))} />}
    </main>
  );
}

function AccountRow({ a }: { a: Acct }) {
  // The kind only adds information when the name doesn't already say it ("Banco / Banco").
  const kind = KIND[a.kind] ?? a.kind;
  const sub = [kind.toLowerCase() === a.name.trim().toLowerCase() ? "" : kind, a.currency !== "USD" ? "" : !a.investedCents ? "dólares, no suma al total" : a.balanceCents ? `más ${formatMoney(a.balanceCents, "USD", true)}, que no suma al total` : ""].filter(Boolean).join(" · ");
  const [cents, currency] = a.investedCents ? [a.investedCents, "ARS" as const] : [a.balanceCents, a.currency];
  return (
    <li>
      <button class="item" onClick={() => navigate(`/cuentas/${a.id}`)}>
        <span class="grow">
          <span class="title">{a.name}</span>
          {sub && <span class="sub">{sub}</span>}
        </span>
        <span class={`money ${cents < 0 ? "neg" : ""}`}>{formatMoney(cents, currency, true)}</span>
      </button>
    </li>
  );
}

function MoveSheet({ accounts, onClose, onDone }: { accounts: Acct[]; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(String(accounts[0]?.id ?? ""));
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
