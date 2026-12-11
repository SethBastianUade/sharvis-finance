// "Nuevo movimiento" on an Invertido account: a buy of an instrument. It creates the position, or adds to the one
// already there, via POST /investments (same rules as Inversiones: paid from the broker's cash or moved in from a
// Disponible account, never counted twice).
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { arsCents, formatPrice, parsePrice, parseQuantity, priceUnits, type PositionType } from "../../shared/investments";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account } from "../api";
import { enterKey } from "../keyboard";
import { SaveBar } from "./SaveBar";
import { Sheet } from "./Sheet";
import { Loading, Sk } from "./Skeleton";

const TYPES: [PositionType, string][] = [["cedear", "CEDEAR"], ["accion", "Acción"], ["bono", "Bono"], ["letra", "Letra"], ["cripto", "Cripto"], ["otro", "Otro"]];
type Field = "ticker" | "cantidad" | "precio" | "origen";

export function InvestmentBuy({ account, accounts, header, onDone }: { account: Account; accounts: Account[]; header: ComponentChildren; onDone: (text: string) => void }) {
  const [type, setType] = useState<PositionType>("cedear");
  const [ticker, setTicker] = useState("");
  const [list, setList] = useState<string[] | null>(null); // null = loading
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [from, setFrom] = useState("cash"); // "cash" = the broker's own cash, else a Disponible account id
  const [date, setDate] = useState(todayAR());
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true; // a late answer for a type already left behind
    setList(null);
    if (type === "otro") return setList([]);
    api<{ tickers: string[] }>(`/investments/instruments?type=${type}`).then((r) => live && setList(r.tickers), () => live && setList([]));
    return () => void (live = false);
  }, [type]);

  const disponible = accounts.filter((a) => a.bucket === "disponible" && a.active && a.currency === "ARS");
  const currency = type === "cripto" ? "USD" : "ARS";
  const q = parseQuantity(qty), p = parsePrice(price);
  const total = q && p && currency === "ARS" ? arsCents(q, p, type, "ARS", null) : null;
  const searchable = !!list?.length;
  const per = priceUnits(type) === 100 ? " por 100 VN" : "";

  const errs: Partial<Record<Field, string>> = {};
  if (tried) {
    if (!/^[A-Za-z0-9.\-]{1,30}$/.test(ticker)) errs.ticker = type === "otro" ? "Escribí el nombre (letras, números, punto o guion)." : "Elegí o escribí el instrumento.";
    if (!q) errs.cantidad = "Ingresá la cantidad, por ejemplo 10 o 0,0005.";
    if (!p) errs.precio = "Ingresá el precio (hasta 6 decimales).";
    if (account.currency !== "ARS") errs.origen = "Para registrar la compra, la cuenta tiene que ser en pesos.";
  }
  const errOf = (f: Field) => errs[f] && <p class="error" id={`${f}-err`}>{errs[f]}</p>;
  const invalid = (f: Field) => (errs[f] ? { "aria-invalid": true, "aria-describedby": `${f}-err` } : {});

  async function save(ev: Event) {
    ev.preventDefault();
    setTried(true);
    setError("");
    if (!/^[A-Za-z0-9.\-]{1,30}$/.test(ticker) || !q || !p || account.currency !== "ARS") return;
    (document.activeElement as HTMLElement | null)?.blur(); // close the keyboard
    setBusy(true);
    try {
      const r = await api<{ merged: boolean }>("/investments", {
        method: "POST",
        body: {
          accountId: account.id, type, ticker, quantityE8: q, avgPriceE6: p,
          // "Otro" has no price source: its buy price is its current price until edited in Inversiones.
          ...(type === "otro" ? { priceMode: "manual", manualPriceE6: p } : {}),
          funding: from === "cash" ? { mode: "cash" } : { mode: "account", fromAccountId: Number(from), date },
        },
      });
      onDone(r.merged ? `Sumado a ${ticker}` : "Guardado");
    } catch (x) {
      setError(errText(x));
      setBusy(false);
    }
  }

  const shown = (list ?? []).filter((t) => t.includes(query.trim().toUpperCase())).slice(0, 80);

  return (
    <form onSubmit={save} noValidate>
      {header}

      <div class="field">
        <span id="inv-type-l">Tipo</span>
        <div class="chips wrap" role="group" aria-labelledby="inv-type-l">
          {TYPES.map(([k, l]) => (
            <button type="button" class="chip" key={k} aria-pressed={type === k} onClick={() => type !== k && (setType(k), setTicker(""))}>{l}</button>
          ))}
        </div>
      </div>

      <div class="field">
        <span id="ticker-l">{type === "otro" ? "Nombre" : "Instrumento"}</span>
        {list === null ? (
          <Loading><div class="input" style={{ display: "flex", alignItems: "center" }}><Sk w="40%" /></div></Loading>
        ) : searchable ? (
          <button type="button" id="ticker" class="input pick-btn" aria-labelledby="ticker-l" onClick={() => (setQuery(""), setPicking(true))} {...invalid("ticker")}>
            {ticker || <span class="muted">Buscar…</span>}
          </button>
        ) : (
          <input id="ticker" class="input" aria-labelledby="ticker-l" maxLength={30} autocapitalize="characters" autocomplete="off" value={ticker}
            placeholder={type === "otro" ? "FCI-MM" : "Escribilo"} onInput={(x) => setTicker(x.currentTarget.value.toUpperCase())} {...enterKey("cantidad")} {...invalid("ticker")} />
        )}
        {errOf("ticker")}
      </div>

      <div class="row">
        <label class="field">
          <span>{per ? "Cantidad (VN)" : "Cantidad"}</span>
          <input id="cantidad" class="input" inputMode="decimal" autocomplete="off" value={qty} placeholder={type === "cripto" ? "0,0005" : "10"} onInput={(x) => setQty(x.currentTarget.value)} {...enterKey("precio")} {...invalid("cantidad")} />
          {errOf("cantidad")}
        </label>
        <label class="field">
          <span>Precio{per}{currency === "USD" ? " (US$)" : ""}</span>
          <input id="precio" class="input" inputMode="decimal" autocomplete="off" value={price} placeholder="0" onInput={(x) => setPrice(x.currentTarget.value)} {...enterKey()} {...invalid("precio")} />
          {errOf("precio")}
        </label>
      </div>
      {q && p ? (
        <p class="muted hint" aria-live="polite">
          {total !== null ? `Total: ${formatMoney(total)}` : `Total: ${formatPrice(Math.round((q / 1e8) * p), "USD")} (en pesos al MEP de hoy)`}
        </p>
      ) : null}

      <div class="field">
        <span id="origen-l">Se paga con</span>
        <div class="chips wrap" role="group" aria-labelledby="origen-l">
          <button type="button" class="chip" aria-pressed={from === "cash"} onClick={() => setFrom("cash")}>Efectivo en {account.name}</button>
          {disponible.map((a) => (
            <button type="button" class="chip" key={a.id} aria-pressed={from === String(a.id)} onClick={() => setFrom(String(a.id))}>{a.name}</button>
          ))}
        </div>
        <span class="muted hint">
          {from === "cash" ? `Se descuenta de la plata que ya tenías en ${account.name}.` : `Se registra la transferencia a ${account.name} y la compra.`}
        </span>
        {errOf("origen")}
      </div>

      {from !== "cash" && (
        <label class="field">
          <span>Fecha de la transferencia</span>
          <input class="input" type="date" value={date} onInput={(x) => setDate(x.currentTarget.value)} />
        </label>
      )}

      <SaveBar error={error} busy={busy} label="Guardar compra" />

      {picking && (
        <Sheet title="Instrumento" onClose={() => setPicking(false)}>
          <label class="field">
            <span class="sr-only">Buscar instrumento</span>
            <input class="input" type="search" placeholder="Buscar ticker" autoFocus autocapitalize="characters" value={query} onInput={(x) => setQuery(x.currentTarget.value)} {...enterKey()} />
          </label>
          <ul class="pick">
            {shown.map((t) => (
              <li key={t}>
                <button type="button" aria-pressed={t === ticker} onClick={() => (setTicker(t), setPicking(false))}>{t}</button>
              </li>
            ))}
            {query.trim() && !shown.includes(query.trim().toUpperCase()) && /^[A-Za-z0-9.\-]{1,30}$/.test(query.trim()) && (
              <li>
                <button type="button" onClick={() => (setTicker(query.trim().toUpperCase()), setPicking(false))}>Usar «{query.trim().toUpperCase()}»</button>
              </li>
            )}
          </ul>
          <button type="button" class="btn secondary block" onClick={() => setPicking(false)}>Cerrar</button>
        </Sheet>
      )}
    </form>
  );
}
