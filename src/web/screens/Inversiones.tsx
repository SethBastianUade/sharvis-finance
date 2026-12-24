// Inversiones: positions in the invertido accounts, valued in pesos (USD at the MEP), and the form to add or edit one.
import { useEffect, useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { arsCents, formatPrice, formatQuantity, parsePrice, parseQuantity, priceInput, priceUnits } from "../../shared/investments";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account, type Currency, type Investments, type InvPosition, type PositionType } from "../api";
import { Sheet } from "../components/Sheet";
import { Loading, Sk, SkFigure, SkList } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";
import { Explain } from "../components/SpendHelp";

const TYPES: [PositionType, string, string][] = [["cedear", "CEDEAR", "CEDEARs"], ["accion", "Acción", "Acciones"], ["letra", "Letra", "Letras del Tesoro"], ["bono", "Bono", "Bonos"], ["cripto", "Cripto", "Cripto"], ["otro", "Otro", "Otros"]];
const pct = (bp: number | null) => (bp === null ? "—" : `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`);
const when = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" });
/** Letras and bonos are counted in VN and quoted per 100 VN. */
const vn = (type: PositionType) => priceUnits(type) === 100;
const per = (p: { type: PositionType }) => (vn(p.type) ? " c/100 VN" : "");
const signClass = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "pos" : "neg");

export function Inversiones() {
  const [inv, setInv] = useState<Investments | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<InvPosition | "new" | null>(null);
  const load = () => api<Investments>("/investments").then((r) => (setInv(r), setError("")), (e) => setError(errText(e)));
  useEffect(() => void load(), []);

  async function refresh() {
    setBusy(true);
    try {
      setInv(await api<Investments>("/investments/refresh", { method: "POST" }));
      setError("");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/cuentas" class="eyebrow">← Cuentas</a>
          <h1>Inversiones</h1>
        </div>
      </div>
      {error && <LoadError msg={error} />}
      {!inv && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}>
            <SkFigure />
            <p class="muted" style={{ margin: "6px 0 0" }}><Sk w="55%" /></p>
            <div class="day-head" style={{ alignItems: "center" }}><span class="muted"><Sk w={150} /></span><span class="link"><Sk w={110} /></span></div>
            <div class="sk sk-box" style={{ marginTop: 10, height: 52 }} />
          </section>
          <section class="card"><div class="day-head"><h2><Sk w={110} /></h2><span class="money"><Sk w={90} /></span></div><SkList n={3} /></section>
        </Loading>
      )}
      {inv && (
        <>
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">Total invertido</span>
            <strong class="figure">{formatMoney(inv.totalCents, "ARS", true)}</strong>
            <p class="muted" style={{ margin: "6px 0 0" }}>
              {inv.totalUsdCents !== null && inv.mep ? (
                <>≈ <span class="num">{formatMoney(inv.totalUsdCents, "USD", true)}</span> al MEP <span class="num">{formatPrice(inv.mep.priceE6)}</span></>
              ) : "Sin cotización del dólar MEP todavía"}
            </p>
            <div class="day-head" style={{ alignItems: "center" }}>
              <span class="muted">{inv.checkedAt ? `Precios al ${when(inv.checkedAt)}` : "Precios sin actualizar"}</span>
              <button class="link" style={{ paddingRight: 0 }} onClick={refresh} disabled={busy}>{busy ? "Actualizando…" : "Actualizar precios"}</button>
            </div>
            {inv.error && <p class="error">No se pudo actualizar todo ({inv.error}). Quedan los últimos precios, con su fecha.</p>}
            <button class="btn block" style={{ marginTop: 10 }} onClick={() => setOpen("new")}>Agregar inversión</button>
          </section>

          {inv.positions.length === 0 && (
            <p class="muted" style={{ marginTop: 22 }}>Todavía no cargaste inversiones: CEDEARs, acciones, letras, bonos o cripto.</p>
          )}

          {TYPES.map(([type, , label]) => {
            const list = inv.positions.filter((p) => p.type === type);
            if (!list.length) return null;
            const total = list.reduce((n, p) => n + (p.valueCents ?? p.bookedCents ?? 0), 0);
            return (
              <section class="card" key={type}>
                <div class="day-head">
                  <h2>{label}</h2>
                  <span class="money">{formatMoney(total, "ARS", true)}</span>
                </div>
                <ul class="list">{list.map((p) => <PositionRow key={p.id} p={p} onOpen={() => setOpen(p)} checkedDay={inv.checkedAt?.slice(0, 10)} />)}</ul>
              </section>
            );
          })}

          {inv.accounts.length > 0 && (
            <section class="card">
              <h2>Efectivo en las cuentas</h2>
              <p class="muted" style={{ margin: "-4px 0 8px" }}>Lo que quedó sin invertir.</p>
              <ul class="list">
                {inv.accounts.map((a) => (
                  <li key={a.id} class="item" style={{ cursor: "default" }}>
                    {/* A dollar account's totalCents is only its positions, in pesos: never added to its dollar cash. */}
                    <span class="grow"><span class="title">{a.name}</span><span class="sub">{a.currency === "USD" ? "inversiones" : "total"} <span class="num">{formatMoney(a.totalCents, "ARS", true)}</span></span></span>
                    <span class={`money ${a.cashCents < 0 ? "neg" : ""}`}>{formatMoney(a.cashCents, a.currency, true)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Explain title="¿De dónde salen los precios?">Fuentes: {inv.sources}. Se actualizan todos los días y con "Actualizar precios". El efectivo de cada cuenta es lo que entró menos lo que pagaste por las inversiones cargadas "desde una cuenta".</Explain>
        </>
      )}
      {open && inv && (
        <PositionSheet
          value={open === "new" ? undefined : open}
          inv={inv}
          onClose={() => setOpen(null)}
          onDone={() => (setOpen(null), load())}
        />
      )}
    </main>
  );
}

/** The row repeats the price date only when it is older than the screen's "Precios al …" day. */
function PositionRow({ p, onOpen, checkedDay }: { p: InvPosition; onOpen: () => void; checkedDay?: string }) {
  return (
    <li>
      <button class="item" onClick={onOpen}>
        <span class="grow">
          <span class="title">
            {p.ticker}
            {p.priceFrom === "manual" && <span class="badge">manual</span>}
            {p.priceFrom === null && <span class="badge red">sin precio</span>}
          </span>
          <span class="sub"><span class="num">{formatQuantity(p.quantityE8)}</span>{vn(p.type) ? " VN" : ""} · {p.accountName}</span>
          <span class="sub">
            {p.priceE6 !== null && <><span class="num">{formatPrice(p.priceE6, p.currency)}</span>{per(p)}{p.priceAsOf && p.priceAsOf.slice(0, 10) !== checkedDay ? ` · ${when(p.priceAsOf)}` : ""}</>}
            {p.refBp !== null && <> · <span class={`num ${signClass(p.refBp)}`}>{pct(p.refBp)}</span> desde ref.</>}
          </span>
        </span>
        <span style={{ textAlign: "right" }}>
          <span class="money" style={{ display: "block" }}>{p.valueCents === null ? "—" : formatMoney(p.valueCents, "ARS", true)}</span>
          {p.resultCents !== null && (
            <span class="change num"><span class={signClass(p.resultCents)}>{p.resultCents > 0 ? "+ " : ""}{formatMoney(p.resultCents, "ARS", true)} · {pct(p.resultBp)}</span></span>
          )}
        </span>
      </button>
    </li>
  );
}

function PositionSheet({ value, inv, onClose, onDone }: { value?: InvPosition; inv: Investments; onClose: () => void; onDone: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => void api<Account[]>("/accounts").then(setAccounts, () => {}), []);
  const invertido = accounts.filter((a) => a.bucket === "invertido" && a.active);
  const disponible = accounts.filter((a) => a.bucket === "disponible" && a.active && a.currency === "ARS");

  const [type, setType] = useState<PositionType>(value?.type ?? "cedear");
  const [otherCurrency, setOtherCurrency] = useState<Currency>(value?.currency ?? "ARS");
  const currency: Currency = type === "cripto" ? "USD" : type === "otro" ? otherCurrency : "ARS";
  const [ticker, setTicker] = useState(value?.ticker ?? "");
  const [accountId, setAccountId] = useState(value ? String(value.accountId) : "");
  const [newName, setNewName] = useState("");
  const [qty, setQty] = useState(value ? formatQuantity(value.quantityE8).replace(/\./g, "") : "");
  const [avg, setAvg] = useState(priceInput(value?.avgPriceE6 ?? null));
  const [mode, setMode] = useState<"auto" | "manual">(value?.priceMode ?? "auto");
  const [manual, setManual] = useState(priceInput(value?.manualPriceE6 ?? null));
  const [ref, setRef] = useState(priceInput(value?.refPriceE6 ?? null));
  const [refDate, setRefDate] = useState(value?.refDate ?? todayAR());
  const [funding, setFunding] = useState<"account" | "none">("account");
  const [from, setFrom] = useState("");
  const [date, setDate] = useState(todayAR());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Defaults once the accounts arrive: the first invertido account (or a new one), the first ARS disponible account.
  const acct = accountId || (invertido[0] ? String(invertido[0].id) : "new");
  const fromAcct = from || String(disponible[0]?.id ?? "");
  const fund = disponible.length ? funding : "none";
  const q = parseQuantity(qty), avgE6 = parsePrice(avg);
  const cost = q !== null && avgE6 !== null ? arsCents(q, avgE6, type, currency, inv.mep?.priceE6 ?? null) : null;
  const unit = vn(type) ? " (por 100 VN)" : currency === "USD" ? " (US$)" : "";

  async function submit(e: Event) {
    e.preventDefault();
    if (!ticker.trim()) return setError("Escribí el ticker");
    if (q === null) return setError("Revisá la cantidad");
    if (avgE6 === null) return setError("Revisá el precio promedio (hasta 6 decimales)");
    const manualE6 = manual.trim() ? parsePrice(manual) : null;
    if (manual.trim() && !manualE6) return setError("Revisá el precio actual (hasta 6 decimales)");
    if (mode === "manual" && !manualE6) return setError("Con precio manual, cargá el precio actual");
    const refE6 = ref.trim() ? parsePrice(ref) : null;
    if (ref.trim() && !refE6) return setError("Revisá el precio de referencia (hasta 6 decimales)");
    setBusy(true);
    setError("");
    try {
      const common = { ticker: ticker.trim(), quantityE8: q, avgPriceE6: avgE6, priceMode: mode, manualPriceE6: manualE6, refPriceE6: refE6, refDate: refE6 ? refDate : null };
      if (value) await api(`/investments/${value.id}`, { method: "PATCH", body: common });
      else {
        let id = Number(acct);
        if (acct === "new") {
          if (!newName.trim()) throw new Error("Poné un nombre a la cuenta nueva");
          id = (await api<{ id: number }>("/accounts", { method: "POST", body: { name: newName.trim(), kind: type === "cripto" ? "billetera" : "broker", bucket: "invertido" } })).id;
          setAccountId(String(id)); // a retry after a later error reuses it
        }
        await api("/investments", {
          method: "POST",
          body: { ...common, accountId: id, type, currency, funding: fund === "account" ? { mode: "account", fromAccountId: Number(fromAcct), date } : { mode: "none" } },
        });
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error && !("status" in err) ? err.message : errText(err));
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`/investments/${value!.id}`, { method: "DELETE" });
      onDone();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <Sheet title={value ? `${value.ticker}` : "Agregar inversión"} onClose={onClose}>
      <form onSubmit={submit} style={{ overflowY: "auto" }}>
        {!value && (
          <div class="seg fit" role="group" aria-label="Tipo">
            {TYPES.map(([k, l]) => <button type="button" key={k} aria-pressed={type === k} onClick={() => setType(k)}>{l}</button>)}
          </div>
        )}
        <div class="row">
          <label class="field">
            <span>Ticker</span>
            <input class="input" value={ticker} required maxLength={30} autocapitalize="characters" autocomplete="off" placeholder={type === "cripto" ? "BTC" : type === "letra" ? "S29E7" : type === "bono" ? "AE38" : type === "accion" ? "GGAL" : "AAPL"} onInput={(e) => setTicker(e.currentTarget.value.toUpperCase())} />
          </label>
          <label class="field">
            <span>{vn(type) ? "Cantidad (VN)" : "Cantidad"}</span>
            <input class="input" inputMode="decimal" autocomplete="off" required value={qty} placeholder={type === "cripto" ? "0,0005" : "10"} onInput={(e) => setQty(e.currentTarget.value)} />
          </label>
        </div>
        {type === "otro" && !value && (
          <label class="field">
            <span>Moneda</span>
            <select class="input" value={otherCurrency} onChange={(e) => setOtherCurrency(e.currentTarget.value as Currency)}>
              <option value="ARS">Pesos</option>
              <option value="USD">Dólares (se pasa a pesos al MEP)</option>
            </select>
          </label>
        )}
        {!value && (
          <label class="field">
            <span>Cuenta (broker o billetera)</span>
            <select class="input" value={acct} onChange={(e) => setAccountId(e.currentTarget.value)}>
              {invertido.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="new">+ Cuenta nueva…</option>
            </select>
          </label>
        )}
        {!value && acct === "new" && (
          <label class="field">
            <span>Nombre de la cuenta nueva</span>
            <input class="input" value={newName} maxLength={60} placeholder={type === "cripto" ? "Billetera cripto" : "Broker"} onInput={(e) => setNewName(e.currentTarget.value)} />
          </label>
        )}
        <label class="field">
          <span>Precio promedio de compra{unit}</span>
          <input class="input" inputMode="decimal" autocomplete="off" required value={avg} onInput={(e) => setAvg(e.currentTarget.value)} />
        </label>

        <span class="field" style={{ marginBottom: 0 }}><span id="pm-l">Precio actual</span></span>
        <div class="seg" role="group" aria-labelledby="pm-l" style={{ marginTop: 8 }}>
          <button type="button" aria-pressed={mode === "auto"} onClick={() => setMode("auto")}>Automático</button>
          <button type="button" aria-pressed={mode === "manual"} onClick={() => setMode("manual")}>Manual</button>
        </div>
        {mode === "auto" && type === "otro" && <p class="muted" style={{ margin: "8px 0 0" }}>"Otro" no tiene precio automático: se usa el manual.</p>}
        {mode === "auto" && value?.priceFrom === "auto" && value.priceE6 !== null && (
          <p class="muted" style={{ margin: "8px 0 0" }}>Hoy: <span class="num">{formatPrice(value.priceE6, value.currency)}</span>{per(value)}{value.priceAsOf ? ` (${when(value.priceAsOf)})` : ""}</p>
        )}
        {(mode === "manual" || type === "otro" || value?.priceFrom === null) && (
          <label class="field">
            <span>{mode === "manual" ? `Precio actual${unit}` : `Precio si no hay automático${unit}`}</span>
            <input class="input" inputMode="decimal" autocomplete="off" required={mode === "manual"} value={manual} onInput={(e) => setManual(e.currentTarget.value)} />
          </label>
        )}

        <div class="row">
          <label class="field">
            <span>Precio de referencia</span>
            <input class="input" inputMode="decimal" autocomplete="off" placeholder="opcional" value={ref} onInput={(e) => setRef(e.currentTarget.value)} />
          </label>
          <label class="field">
            <span>Del día</span>
            <input class="input" type="date" value={refDate} onInput={(e) => setRefDate(e.currentTarget.value)} />
          </label>
        </div>
        {value?.refDate && value.refPriceE6 !== null && <p class="muted" style={{ margin: "6px 0 0" }}>Rinde {pct(value.refBp)} desde el {shortDate(value.refDate)}.</p>}

        {!value && (
          <>
            <span class="field" style={{ marginBottom: 0 }}><span id="fund-l">¿Cómo la pagaste?</span></span>
            <div class="seg" role="group" aria-labelledby="fund-l" style={{ marginTop: 8 }}>
              <button type="button" aria-pressed={fund === "account"} disabled={!disponible.length} onClick={() => setFunding("account")}>Sale de una cuenta</button>
              <button type="button" aria-pressed={fund === "none"} onClick={() => setFunding("none")}>Ya la tenía</button>
            </div>
            {fund === "account" ? (
              <>
                <div class="row">
                  <label class="field">
                    <span>Sale de</span>
                    <select class="input" value={fromAcct} onChange={(e) => setFrom(e.currentTarget.value)}>
                      {disponible.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </label>
                  <label class="field">
                    <span>Fecha</span>
                    <input class="input" type="date" required value={date} onInput={(e) => setDate(e.currentTarget.value)} />
                  </label>
                </div>
                <p class="muted" style={{ margin: "8px 0 0" }}>
                  {cost !== null ? <>Se registra una transferencia de <span class="num">{formatMoney(cost)}</span> (cantidad × precio{currency === "USD" ? ", al MEP de hoy" : ""}) a la cuenta de la inversión.</> : "Se registra una transferencia por cantidad × precio a la cuenta de la inversión."}
                </p>
              </>
            ) : (
              <p class="muted" style={{ margin: "8px 0 0" }}>No se mueve plata: solo se suma al total invertido.</p>
            )}
          </>
        )}
        {value && value.bookedCents !== null && (
          <p class="muted" style={{ margin: "12px 0 0" }}>Si cambiás cantidad o precio promedio, la diferencia sale del efectivo de {value.accountName} (o vuelve a él, si vendiste).</p>
        )}

        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy}>{busy ? "Guardando…" : value ? "Guardar" : "Agregar"}</button>
        {value && (confirmDelete ? (
          <div class="row" style={{ marginTop: 10 }}>
            <button type="button" class="btn danger" disabled={busy} onClick={remove}>Sí, borrar</button>
            <button type="button" class="btn secondary" onClick={() => setConfirmDelete(false)}>No</button>
          </div>
        ) : (
          <button type="button" class="btn danger block" style={{ marginTop: 10 }} onClick={() => setConfirmDelete(true)}>Borrar inversión</button>
        ))}
        {value && confirmDelete && value.bookedCents !== null && (
          <p class="muted">Lo que pagaste vuelve al efectivo de {value.accountName}; la transferencia queda en Movimientos.</p>
        )}
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}
