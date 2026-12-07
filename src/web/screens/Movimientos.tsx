import { useEffect, useMemo, useState } from "preact/hooks";
import { addMonths } from "../../shared/dates";
import { groupInstallments } from "../../shared/entry";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account, type Movement, type Summary } from "../api";
import { navigate } from "../router";
import { RealTag, RealToggle, useRealView } from "../real";
import { Loading, SkDays, SkTotals } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";
import { CardStatement } from "../components/CardStatement";
import { SpendHelp } from "../components/SpendHelp";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const KINDS = [["", "Todos"], ["gasto", "Gastos"], ["ingreso", "Ingresos"], ["transfer", "Entre cuentas"], ["ajuste", "Correcciones"]] as const;

// Kept at module level so coming back from editing a row returns to the same month and filters.
let state = { month: new Date().toISOString().slice(0, 7), kind: "", status: "", accountId: "", q: "" };

const signed = (m: Movement) => (m.kind === "gasto" ? -m.amountCents : m.kind === "ingreso" ? m.amountCents : m.kind === "ajuste" ? m.amountCents : 0);

function dayLabel(iso: string) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short" });
}

/** All movements, or one account's when opened from Cuentas (/cuentas/:id); that view keeps its own filters. */
export function Movimientos({ accountId }: { accountId?: string }) {
  const [f, setF] = useState(() => {
    if (accountId) return { ...state, kind: "", status: "", q: "", accountId };
    // Opened from an Inicio card (/movimientos?kind=ingreso&month=…): start from exactly that filter.
    const q = new URLSearchParams(location.search);
    const month = q.get("month"), kind = q.get("kind");
    if (month || kind) state = { month: month ?? state.month, kind: kind ?? "", status: "", accountId: "", q: "" };
    return state;
  });
  const [rows, setRows] = useState<Movement[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const v = useRealView();
  const set = (patch: Partial<typeof f>) => setF((s) => (accountId ? { ...s, ...patch } : (state = { ...s, ...patch })));
  const account = accountId ? accounts.find((a) => String(a.id) === accountId) : undefined;
  const isCard = account?.kind === "tarjeta";

  useEffect(() => {
    api<Account[]>("/accounts").then(setAccounts, () => {});
  }, []);

  // The month's numbers come from the same summary as Inicio and Gastos (one definition), for all accounts or this one.
  const [sum, setSum] = useState<Summary["summary"] | null>(null);
  useEffect(() => {
    let live = true;
    setSum(null);
    const p = new URLSearchParams({ month: f.month });
    if (f.accountId) p.set("accountId", f.accountId);
    api<Summary>(`/summary?${p}`).then((r) => live && setSum(r.summary), () => {});
    return () => void (live = false);
  }, [f.month, f.accountId]);

  useEffect(() => {
    // Debounce the text search a little so each keystroke does not hit D1; drop answers to filters already left behind.
    let stale = false;
    const t = setTimeout(() => {
      const p = new URLSearchParams({ month: f.month });
      for (const k of ["kind", "status", "accountId", "q"] as const) if (f[k]) p.set(k, f[k]);
      api<Movement[]>(`/movements?${p}`).then(
        (r) => !stale && (setRows(r), setError("")),
        (e) => !stale && setError(errText(e)),
      );
    }, f.q ? 250 : 0);
    return () => ((stale = true), clearTimeout(t));
  }, [f]);

  const days = useMemo(() => {
    const by = new Map<string, Movement[]>();
    for (const m of rows ?? []) by.set(m.date, [...(by.get(m.date) ?? []), m]);
    return [...by.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [rows]);

  // Totals in ARS only; USD rows are listed but not mixed into the sums.
  const ars = (rows ?? []).filter((m) => m.currency === "ARS");
  const income = ars.filter((m) => m.kind === "ingreso").reduce((a, m) => a + m.amountCents, 0);
  const spent = ars.filter((m) => m.kind === "gasto").reduce((a, m) => a + (m.myShareCents ?? m.amountCents), 0);
  // With a status filter or a search the summary no longer describes the list: show what is listed instead.
  const listed = !!(f.status || f.q);

  const [y, mo] = f.month.split("-").map(Number) as [number, number];
  const shift = (n: number) => set({ month: addMonths(`${f.month}-01`, n).slice(0, 7) });

  return (
    <main class="screen">
      <div class="top">
        <div>
          {accountId && <a href="/cuentas" class="eyebrow">← Cuentas</a>}
          <h1>{accountId ? account?.name ?? "Cuenta" : "Movimientos"}</h1>
        </div>
        <div style={{ display: "flex", alignItems: "center" }}>
          <button class="icon-btn" aria-label="Mes anterior" onClick={() => shift(-1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6" /></svg>
          </button>
          <span class="month-label" aria-live="polite">
            {MONTHS[mo - 1]} {y}
          </span>
          <button class="icon-btn" aria-label="Mes siguiente" onClick={() => shift(1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </div>
      </div>

      {isCard && <CardStatement card={account!} accounts={accounts} onPaid={() => setF((s) => ({ ...s }))} />}

      <label class="sr-only" for="buscar">Buscar</label>
      <input id="buscar" class="input" style={{ marginTop: 12, height: 44 }} placeholder="Buscar concepto o nota" value={f.q} onInput={(e) => set({ q: e.currentTarget.value })} />

      <div class="chips" role="group" aria-label="Tipo">
        {KINDS.map(([v, l]) => (
          <button key={v} class="chip" aria-pressed={f.kind === v} onClick={() => set({ kind: v })}>{l}</button>
        ))}
      </div>
      <div class="row" style={{ marginTop: 8 }}>
        <label>
          <span class="sr-only">Estado</span>
          <select class="input" value={f.status} onChange={(e) => set({ status: e.currentTarget.value })}>
            <option value="">Estado: todos</option>
            <option value="real">Solo hechos</option>
            <option value="previsto">Solo pendientes</option>
          </select>
        </label>
        {!accountId && <label>
          <span class="sr-only">Cuenta</span>
          <select class="input" value={f.accountId} onChange={(e) => set({ accountId: e.currentTarget.value })}>
            <option value="">Cuentas: todas</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>}
      </div>

      <RealToggle />
      {rows && listed ? (
        <div class="totals">
          {!isCard && <div><span class="muted">Ingresos listados <RealTag month={f.month} /></span><strong class="pos">{formatMoney(v.c(income, f.month))}</strong></div>}
          <div><span class="muted">Gastos listados (tu parte) <RealTag month={f.month} /></span><strong class="neg">{formatMoney(v.c(spent, f.month))}</strong></div>
        </div>
      ) : rows && sum ? (
        <>
          <div class="totals">
            <div><span class="muted">{isCard ? "Consumiste en la tarjeta" : "Consumiste"} <RealTag month={f.month} /></span><strong class="neg">{formatMoney(v.c(sum.consumisteCents, f.month))}</strong></div>
            <div><span class="muted">Pagás <RealTag month={f.month} /></span><strong class="neg">{formatMoney(v.c(sum.gastosMyShareCents, f.month))}</strong></div>
            {!isCard && <div><span class="muted">Ingresos <RealTag month={f.month} /></span><strong class="pos">{formatMoney(v.c(sum.ingresosCents, f.month))}</strong></div>}
          </div>
          <SpendHelp />
        </>
      ) : !error && (
        <Loading>
          <SkTotals n={2} />
          {!rows && <SkDays days={2} rows={3} />}
        </Loading>
      )}

      {error && <LoadError msg={error} />}
      {rows && rows.length === 0 && <p class="muted" style={{ marginTop: 24, textAlign: "center" }}>No hay movimientos en este mes.</p>}

      {days.map(([day, items]) => (
        <section class="day" key={day}>
          <h2>{dayLabel(day)}</h2>
          <ul class="list">
            {groupInstallments(items).map((it) => {
              if (it.kind === "single") return <MovementRow key={it.row.id} m={it.row} inAccount={!!accountId} />;
              const first = it.rows[0]!;
              const expanded = open.has(it.seriesId);
              return (
                <li key={`s${it.seriesId}`}>
                  <button class="item" aria-expanded={expanded} aria-controls={`cuotas-${it.seriesId}`} onClick={() => toggle(it.seriesId)}>
                    <span class="grow">
                      <span class="title">{first.conceptName ?? "—"}</span>
                      <span class="sub">{accountId ? "" : `${first.accountName} · `}{first.seriesTotal} cuotas{first.note ? ` · ${first.note}` : ""}</span>
                    </span>
                    <span class="money">
                      <span class="neg" style={{ display: "block" }}>{formatMoney(-it.amountCents, first.currency)}</span>
                      {it.myShareCents !== it.amountCents && <span class="badge">tu parte {formatMoney(it.myShareCents, first.currency)}</span>}
                      <span class="badge">{expanded ? "ocultar ▴" : "ver cuotas ▾"}</span>
                    </span>
                  </button>
                  {expanded && (
                    <ul class="list sublist" id={`cuotas-${it.seriesId}`}>
                      {it.rows.map((m) => (
                        <li key={m.id}>
                          <button class="item" onClick={() => navigate(`/cargar/${m.id}`, m)}>
                            <span class="grow">
                              <span class="title">Cuota {m.seriesIndex}/{m.seriesTotal}</span>
                              <span class="sub">vence {dayLabel(m.cashDate)}</span>
                            </span>
                            <span class="money">
                              <span class="neg" style={{ display: "block" }}>{formatMoney(-m.amountCents, m.currency)}</span>
                              {m.status === "previsto" && <span class="badge gray">por pagar</span>}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </main>
  );
}

function MovementRow({ m, inAccount }: { m: Movement; inAccount: boolean }) {
  const title = m.kind === "transfer" ? `${m.accountName} → ${m.toAccountName}` : m.conceptName ?? (m.kind === "ajuste" ? "Ajuste" : "—");
  const v = signed(m);
  const sub = [m.kind === "transfer" ? "Entre cuentas" : inAccount ? "" : m.accountName, m.note].filter(Boolean).join(" · ");
  return (
    <li>
      <button class="item" onClick={() => navigate(`/cargar/${m.id}`, m)}>
        <span class="grow">
          <span class="title">{title}</span>
          {/* Inside an account's own detail its name would repeat on every row. */}
          {sub && <span class="sub">{sub}</span>}
        </span>
        <span class="money">
          <span class={v > 0 ? "pos" : v < 0 ? "neg" : ""} style={{ display: "block" }}>
            {v > 0 ? "+ " : ""}{formatMoney(m.kind === "transfer" ? m.amountCents : v, m.currency)}
          </span>
          {m.kind === "gasto" && m.myShareCents !== null && m.myShareCents !== m.amountCents && <span class="badge">tu parte {formatMoney(m.myShareCents, m.currency)}</span>}
          {m.status === "previsto" && <span class="badge gray">{m.kind === "ingreso" ? "por cobrar" : "por pagar"}</span>}
          {m.seriesKind === "cuotas" ? <span class="badge">cuota {m.seriesIndex}/{m.seriesTotal}</span>
            : m.seriesKind === "repeticion" && <span class="badge">{m.seriesTotal ? `mes ${m.seriesIndex}/${m.seriesTotal}` : "mensual"}</span>}
        </span>
      </button>
    </li>
  );
}
