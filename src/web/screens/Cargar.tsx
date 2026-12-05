import { useEffect, useState } from "preact/hooks";
import { formatMoney, parseMoney } from "../../shared/money";
import { api, errText, type Account, type Concept, type Movement } from "../api";
import { navigate } from "../router";

type Kind = Movement["kind"];
const KINDS: [Kind, string][] = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["transfer", "Entre cuentas"], ["ajuste", "Ajuste"]];
const today = () => new Date().toLocaleDateString("sv"); // local YYYY-MM-DD
const centsText = (c: number) => formatMoney(c).replace(/^[−\s]*\$\s/, "");

export function Cargar({ editId }: { editId: number | null }) {
  // The list passes the row through history.state, which also survives a reload; there is no GET-by-id endpoint.
  const editing = editId !== null ? ((history.state as Movement | null) ?? null) : null;
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const e = editing;
  const [kind, setKind] = useState<Kind>(e?.kind ?? "gasto");
  const [amount, setAmount] = useState(e ? centsText(Math.abs(e.amountCents)) : "");
  const [negative, setNegative] = useState(!!e && e.amountCents < 0); // only for ajustes
  const [date, setDate] = useState(e?.date ?? today());
  const [accountId, setAccountId] = useState(e ? String(e.accountId) : "");
  const [toAccountId, setToAccountId] = useState(e?.toAccountId ? String(e.toAccountId) : "");
  const [conceptId, setConceptId] = useState(e?.conceptId ? String(e.conceptId) : "");
  const [status, setStatus] = useState<Movement["status"]>(e?.status ?? "real");
  const [note, setNote] = useState(e?.note ?? "");
  const partial = !!e && e.myShareCents !== null && e.myShareCents !== e.amountCents;
  const [shareOn, setShareOn] = useState(partial);
  const [shareMode, setShareMode] = useState<"pct" | "amount">(partial ? "amount" : "pct");
  const [shareText, setShareText] = useState(partial ? centsText(e!.myShareCents!) : "50");
  const [installments, setInstallments] = useState(1);
  const [repeat, setRepeat] = useState<"none" | "monthly" | "months">("none");
  const [months, setMonths] = useState(3);
  const [scope, setScope] = useState<"one" | "future">("one");

  useEffect(() => {
    api<Account[]>("/accounts").then(setAccounts, (x) => setError(errText(x)));
    api<Concept[]>("/concepts").then(setConcepts, (x) => setError(errText(x)));
  }, []);

  if (editId !== null && !editing) {
    return (
      <main class="screen">
        <h1>Editar movimiento</h1>
        <p class="muted">Abrí el movimiento desde la lista para editarlo.</p>
        <a href="/movimientos">Ir a Movimientos</a>
      </main>
    );
  }

  const active = accounts.filter((a) => a.active || String(a.id) === accountId || String(a.id) === toAccountId);
  const account = accounts.find((a) => String(a.id) === accountId);
  const isCard = account?.kind === "tarjeta";
  const conceptKinds = kind === "gasto" ? ["gasto"] : kind === "ingreso" ? ["ingreso", "reintegro"] : [];
  const conceptOpts = concepts.filter((c) => conceptKinds.includes(c.kind) && (c.active || String(c.id) === conceptId));
  const isSeries = !!e?.seriesId;

  function buildShare(cents: number) {
    if (kind !== "gasto") return undefined;
    if (!shareOn) return { mode: "pct" as const, value: 100 };
    if (shareMode === "pct") {
      const v = Number(shareText.replace(",", "."));
      return Number.isFinite(v) && v >= 0 && v <= 100 ? { mode: "pct" as const, value: v } : null;
    }
    const v = parseMoney(shareText);
    return v !== null && v <= cents ? { mode: "amount" as const, value: v } : null;
  }

  async function save(ev: Event) {
    ev.preventDefault();
    setError("");
    const cents = parseMoney(amount);
    if (!cents) return setError("Ingresá un importe válido (por ejemplo 18.500,50).");
    if (!accountId) return setError("Elegí una cuenta.");
    if (kind === "transfer" && (!toAccountId || toAccountId === accountId)) return setError("Elegí una cuenta destino distinta.");
    if ((kind === "gasto" || kind === "ingreso") && !conceptId) return setError("Elegí un concepto.");
    const share = buildShare(cents);
    if (share === null) return setError(shareMode === "pct" ? "El porcentaje va de 0 a 100." : "Tu parte no puede superar el total.");

    const body = {
      status,
      accountId: Number(accountId),
      toAccountId: kind === "transfer" ? Number(toAccountId) : undefined,
      conceptId: kind === "gasto" || kind === "ingreso" ? Number(conceptId) : undefined,
      amountCents: kind === "ajuste" && negative ? -cents : cents,
      share,
      note: note.trim() || undefined,
    };
    setBusy(true);
    try {
      if (e) {
        await api(`/movements/${e.id}?scope=${scope}`, { method: "PATCH", body: scope === "one" ? { ...body, date } : body });
      } else {
        await api("/movements", {
          method: "POST",
          body: {
            ...body,
            kind,
            date,
            installments: kind === "gasto" && isCard && installments > 1 ? installments : undefined,
            repeat: repeat === "none" ? undefined : { mode: repeat, months: repeat === "months" ? months : undefined },
          },
        });
      }
      navigate("/movimientos");
    } catch (x) {
      setError(errText(x));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!e) return;
    const what = scope === "future" ? "este movimiento y los siguientes de la serie" : "este movimiento";
    if (!confirm(`¿Borrar ${what}? No se puede deshacer.`)) return;
    setBusy(true);
    try {
      await api(`/movements/${e.id}?scope=${scope}`, { method: "DELETE" });
      navigate("/movimientos");
    } catch (x) {
      setError(errText(x));
      setBusy(false);
    }
  }

  const amountCls = kind === "gasto" ? "neg" : kind === "ingreso" ? "pos" : "";

  return (
    <main class="screen">
      <div class="top">
        <button class="icon-btn" aria-label="Cerrar" onClick={() => history.back()}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <h1 style={{ fontSize: 19 }}>{e ? "Editar movimiento" : "Nuevo movimiento"}</h1>
        <span style={{ width: 44 }} />
      </div>

      <form onSubmit={save}>
        <div class="seg" role="group" aria-label="Tipo" style={{ marginTop: 8 }}>
          {KINDS.map(([k, l]) => (
            <button type="button" key={k} aria-pressed={kind === k} disabled={!!e && kind !== k} onClick={() => (setKind(k), setConceptId(""))}>{l}</button>
          ))}
        </div>

        <div class="amount">
          <label for="importe" class="muted">Importe{account ? ` (${account.currency})` : ""}</label>
          <div class="amount-row">
            <span class="cur">{account?.currency === "USD" ? "US$" : "$"}</span>
            <span class="amount-fit">
              <span aria-hidden="true">{amount || "0"}</span>
              <input id="importe" size={1} class={amountCls} inputMode="decimal" placeholder="0" autocomplete="off" value={amount} onInput={(x) => setAmount(x.currentTarget.value)} />
            </span>
          </div>
          {kind === "ajuste" && (
            <label class="check" style={{ justifyContent: "center" }}>
              <input type="checkbox" checked={negative} onChange={(x) => setNegative(x.currentTarget.checked)} /> Resta saldo
            </label>
          )}
        </div>

        {isSeries && (
          <div class="field">
            <span id="scope-l">Aplicar cambios a</span>
            <div class="seg" role="group" aria-labelledby="scope-l">
              <button type="button" aria-pressed={scope === "one"} onClick={() => setScope("one")}>Solo este</button>
              <button type="button" aria-pressed={scope === "future"} onClick={() => setScope("future")}>Este y los siguientes</button>
            </div>
          </div>
        )}

        <div class="row">
          <label class="field">
            <span>{kind === "transfer" ? "Desde" : "Cuenta"}</span>
            <select class="input" value={accountId} onChange={(x) => setAccountId(x.currentTarget.value)} required>
              <option value="" disabled>Elegí…</option>
              {active.filter((a) => kind === "gasto" || kind === "ingreso" || a.kind !== "tarjeta").map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </label>
          {kind === "transfer" ? (
            <label class="field">
              <span>Hacia</span>
              <select class="input" value={toAccountId} onChange={(x) => setToAccountId(x.currentTarget.value)} required>
                <option value="" disabled>Elegí…</option>
                {active.filter((a) => a.kind !== "tarjeta" && String(a.id) !== accountId).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <label class="field">
              <span>Fecha</span>
              <input class="input" type="date" value={date} required disabled={scope === "future"} onInput={(x) => setDate(x.currentTarget.value)} />
            </label>
          )}
        </div>
        {kind === "transfer" && (
          <label class="field">
            <span>Fecha</span>
            <input class="input" type="date" value={date} required disabled={scope === "future"} onInput={(x) => setDate(x.currentTarget.value)} />
          </label>
        )}
        {scope === "future" && <p class="muted">La fecha solo se cambia de a un movimiento.</p>}

        {conceptKinds.length > 0 && (
          <label class="field">
            <span>Concepto</span>
            <select class="input" value={conceptId} onChange={(x) => setConceptId(x.currentTarget.value)} required>
              <option value="" disabled>Elegí…</option>
              {conceptOpts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.kind === "reintegro" ? " (reintegro)" : ""}</option>
              ))}
            </select>
            {conceptOpts.length === 0 && concepts.length > 0 && <span class="muted">No hay conceptos de este tipo. Crealos en Ajustes.</span>}
          </label>
        )}

        {kind === "gasto" && (
          <div class="field">
            <label class="check">
              <input type="checkbox" checked={shareOn} onChange={(x) => setShareOn(x.currentTarget.checked)} /> Compartido: cuenta solo mi parte
            </label>
            {shareOn && (
              <div class="row">
                <div class="seg" role="group" aria-label="Mi parte en">
                  <button type="button" aria-pressed={shareMode === "pct"} onClick={() => (setShareMode("pct"), setShareText("50"))}>%</button>
                  <button type="button" aria-pressed={shareMode === "amount"} onClick={() => (setShareMode("amount"), setShareText(""))}>Monto</button>
                </div>
                <label>
                  <span class="sr-only">Mi parte</span>
                  <input class="input" inputMode="decimal" value={shareText} placeholder={shareMode === "pct" ? "50" : "0"} onInput={(x) => setShareText(x.currentTarget.value)} />
                </label>
              </div>
            )}
          </div>
        )}

        {!e && kind === "gasto" && isCard && (
          <label class="field">
            <span>Cuotas</span>
            <select class="input" value={installments} onChange={(x) => setInstallments(Number(x.currentTarget.value))}>
              {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n === 1 ? "1 pago" : `${n} cuotas`}</option>
              ))}
            </select>
          </label>
        )}

        {!e && !(isCard && installments > 1) && (
          <div class="field">
            <span id="rep-l">Repetir</span>
            <div class="seg" role="group" aria-labelledby="rep-l">
              <button type="button" aria-pressed={repeat === "none"} onClick={() => setRepeat("none")}>No</button>
              <button type="button" aria-pressed={repeat === "monthly"} onClick={() => setRepeat("monthly")}>Todos los meses</button>
              <button type="button" aria-pressed={repeat === "months"} onClick={() => setRepeat("months")}>Durante…</button>
            </div>
            {repeat === "months" && (
              <label class="check">
                <input class="input" style={{ width: 90 }} type="number" min={2} max={120} value={months} onInput={(x) => setMonths(Math.max(2, Number(x.currentTarget.value) || 2))} /> meses
              </label>
            )}
          </div>
        )}

        <div class="field">
          <span id="st-l">Estado</span>
          <div class="seg" role="group" aria-labelledby="st-l">
            <button type="button" aria-pressed={status === "real"} onClick={() => setStatus("real")}>Real</button>
            <button type="button" aria-pressed={status === "previsto"} onClick={() => setStatus("previsto")}>Previsto</button>
          </div>
        </div>

        <label class="field">
          <span>Nota</span>
          <textarea class="input" maxLength={500} value={note} onInput={(x) => setNote(x.currentTarget.value)} />
        </label>

        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
        {e && <button type="button" class="btn danger block" style={{ marginTop: 10 }} disabled={busy} onClick={remove}>Borrar</button>}
      </form>
    </main>
  );
}
