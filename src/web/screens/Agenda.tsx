// Agenda: Vencimientos (what is overdue or coming, with the running Disponible) and Semana a semana (Entra / Sale /
// Queda in four blocks). Pending items are confirmed or skipped from a sheet; a card statement is one line.
import { useEffect, useState } from "preact/hooks";
import { Sheet } from "../components/Sheet";
import { addMonth, monthRange } from "../../shared/dates";
import { currentMonth } from "../../shared/agenda";
import { usePath } from "../router";
import { formatMoney, parseMoney } from "../../shared/money";
import { InflTag } from "./Proyeccion";
import { api, errText, unskip, type Account, type AgendaRow, type Due, type History, type Line, type SkipRef, type Weeks } from "../api";
import "./agenda.css";
import { Loading, Sk, SkDays, SkTotals } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const monthName = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const centsText = (c: number) => formatMoney(c).replace(/^[−\s]*\$\s/, "");
const dayLabel = (iso: string, today: string) =>
  iso === today ? "Hoy" : new Date(`${iso}T12:00:00`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short" });
const shortDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

// Remembered across screens, like the other tabs.
let state = { tab: "due" as "due" | "weeks", month: null as string | null };

export function Agenda() {
  const [tab, setTab] = useState(state.tab);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [open, setOpen] = useState<{ line: Line; today: string } | null>(null);
  const [version, setVersion] = useState(0); // bumped after a confirm or skip to reload the view
  useEffect(() => void api<Account[]>("/accounts").then(setAccounts, () => {}), []);
  const choose = (t: typeof tab) => setTab((state.tab = t));
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const onOpen = (line: Line, today: string) => setOpen({ line, today });
  const done = () => (setOpen(null), setVersion((v) => v + 1));
  // After Omitir: "Omitido", with Deshacer when the server says the month can come back.
  const [toast, setToast] = useState<{ text: string; undo: SkipRef | null } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);
  const skipped = (undo: SkipRef | null) => (done(), setToast({ text: "Omitido", undo }));
  const undo = (k: SkipRef) =>
    unskip(k).then(
      () => (setToast(null), setVersion((v) => v + 1)),
      (e) => setToast({ text: errText(e), undo: null }),
    );

  return (
    <main class="screen">
      <div class="top">
        <h1>Agenda</h1>
      </div>
      <div class="seg" role="group" aria-label="Vista" style={{ marginTop: 12 }}>
        <button aria-pressed={tab === "due"} onClick={() => choose("due")}>Vencimientos</button>
        <button aria-pressed={tab === "weeks"} onClick={() => choose("weeks")}>Semanas</button>
      </div>
      {tab === "due" ? <Vencimientos key={version} names={names} onOpen={onOpen} onUndo={undo} /> : <Semanas key={version} names={names} onOpen={onOpen} />}
      {open && open.line.type === "statement" && <StatementSheet {...open} accounts={accounts} names={names} onClose={() => setOpen(null)} onDone={done} />}
      {open && open.line.type === "movement" && <ConfirmSheet {...open} accounts={accounts} names={names} onClose={() => setOpen(null)} onDone={done} onSkipped={skipped} />}
      <div class="toast-wrap" role="status" aria-live="polite">
        {toast && (
          <div class="toast">
            <span class="grow">{toast.text}</span>
            {toast.undo && <button class="link" onClick={() => undo(toast.undo!)}>Deshacer</button>}
          </div>
        )}
      </div>
    </main>
  );
}

type Names = Map<number, string>;
type OnOpen = (line: Line, today: string) => void;

function rowTitle(r: AgendaRow, names: Names) {
  if (r.kind === "transfer") return `${names.get(r.accountId) ?? "?"} → ${names.get(r.toAccountId ?? 0) ?? "?"}`;
  return r.conceptName ?? (r.kind === "ajuste" ? "Ajuste" : "—");
}

function Badges({ line }: { line: Line }) {
  const r = line.rows[0]!;
  return (
    <>
      {line.overdue && <span class="badge red">vencido</span>}
      {line.type === "statement" ? (
        line.paid ? <span class="badge">pagado</span> : line.pending && !line.overdue && <span class="badge gray">pendiente</span>
      ) : (
        <>
          {!line.overdue && r.virtual && <span class="badge gray">estimado</span>}
          {!line.overdue && !r.virtual && r.status === "previsto" && <span class="badge gray">previsto</span>}
          {r.seriesKind === "cuotas" && <span class="badge">cuota {r.seriesIndex}/{r.seriesTotal}</span>}
          {r.nominalCents !== undefined && <InflTag missing={r.inflationMissing} />}
        </>
      )}
    </>
  );
}

function LineItem({ line, today, names, onOpen }: { line: Line; today: string; names: Names; onOpen: OnOpen }) {
  const r = line.rows[0]!;
  const statement = line.type === "statement";
  const title = statement ? names.get(line.accountId) ?? "Tarjeta" : rowTitle(r, names);
  const sub = statement
    ? `Resumen · vence ${shortDate(line.cashDate)} · ${line.rows.length} ${line.rows.length === 1 ? "movimiento" : "movimientos"}`
    : `${line.overdue ? `Venció ${shortDate(line.cashDate)} · ` : ""}${r.kind === "transfer" ? "Entre cuentas" : names.get(r.accountId) ?? ""}${r.note ? ` · ${r.note}` : ""}`;
  const v = line.effectCents;
  const body = (
    <>
      <span class="grow">
        <span class="title">{title}</span>
        <span class="sub">{sub}</span>
      </span>
      <span class="money">
        <span class={v > 0 ? "pos" : v < 0 ? "neg" : ""} style={{ display: "block" }}>
          {/* A paid statement no longer affects the balance (effect 0): show its total, not the first purchase. */}
          {v > 0 ? "+ " : ""}{formatMoney(v === 0 ? (statement ? line.totalCents ?? r.amountCents : r.amountCents) : v)}
        </span>
        <Badges line={line} />
      </span>
    </>
  );
  // Statements always open (to see what is inside); single movements only while there is something to confirm.
  return statement || line.pending ? (
    <button class="item" onClick={() => onOpen(line, today)} aria-label={`${title}, ${line.pending ? "confirmar u omitir" : "ver detalle"}`}>{body}</button>
  ) : (
    <div class="item" style={{ cursor: "default" }}>{body}</div>
  );
}

function Lines({ lines, today, names, onOpen }: { lines: Line[]; today: string; names: Names; onOpen: OnOpen }) {
  return (
    <ul class="list">
      {lines.map((l) => <li key={l.key}><LineItem line={l} today={today} names={names} onOpen={onOpen} /></li>)}
    </ul>
  );
}

const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Push a new query without scrolling: loading another month keeps the reader where they are; Back undoes it. */
const setRange = (desde: string | null, hasta: string | null) => {
  const q = new URLSearchParams();
  if (desde) q.set("desde", desde);
  if (hasta) q.set("hasta", hasta);
  history.pushState(null, "", `/agenda${q.toString() ? `?${q}` : ""}`);
  dispatchEvent(new PopStateEvent("popstate"));
};

/** A month section while it loads. */
const MonthSk = () => (
  <section class="ag-month">
    <header class="ag-month-head"><h2><Sk w="40%" /></h2><p class="ag-month-sum"><Sk w="85%" /></p></header>
    <SkDays days={2} rows={2} />
  </section>
);

function Vencimientos({ names, onOpen, onUndo }: { names: Names; onOpen: OnOpen; onUndo: (k: SkipRef) => void }) {
  const path = usePath();
  const query = new URLSearchParams(path.split("?")[1] ?? "");
  const param = (k: string) => (monthRe.test(query.get(k) ?? "") ? query.get(k)! : null);
  const [due, setDue] = useState<Due | null>(null);
  const [past, setPast] = useState<History[]>([]);
  const [error, setError] = useState("");
  const cur = due?.today.slice(0, 7) ?? null;
  // By default the whole current month (history through today plus what is coming) and the next one; "desde" adds
  // past months, "hasta" more months ahead.
  const desde = param("desde"), hasta = param("hasta");
  useEffect(() => {
    let live = true;
    api<Due>(`/agenda/due${hasta ? `?until=${monthRange(hasta).to}` : ""}`).then((r) => live && setDue(r), (e) => live && setError(errText(e)));
    return () => void (live = false);
  }, [hasta]);
  useEffect(() => {
    let live = true;
    if (!cur) return;
    const months: string[] = [];
    for (let m = desde && desde < cur ? desde : cur; m <= cur; m = addMonth(m, 1)) months.push(m);
    Promise.all(months.map((m) => api<History>(`/agenda/history?month=${m}`))).then((r) => live && setPast(r), (e) => live && setError(errText(e)));
    return () => void (live = false);
  }, [desde, cur]);
  if (error) return <LoadError msg={error} />;
  const curHist = past.find((h) => h.month === cur);
  if (!due || !curHist)
    return (
      <Loading>
        <div class="ag-range"><span class="btn secondary" style={{ display: "inline-flex", alignItems: "center" }}><Sk w={120} /></span></div>
        <SkTotals n={2} />
        <MonthSk />
      </Loading>
    );
  const t = due.today;
  const month = currentMonth(curHist, due.days, cur!, due.openingCents + due.pendienteCents);
  const lastShown = due.until.slice(0, 7);
  const firstShown = desde && desde < t.slice(0, 7) ? desde : t.slice(0, 7);
  const expanded = (desde && desde < t.slice(0, 7)) || (hasta && hasta > addMonth(t.slice(0, 7), 1));
  return (
    <>
      <div class="ag-range">
        <button class="btn secondary" onClick={() => setRange(addMonth(firstShown, -1), hasta)}>‹ Ver {monthName(addMonth(firstShown, -1)).toLowerCase()}</button>
        {expanded && <button class="link" onClick={() => setRange(null, null)}>Volver a hoy</button>}
      </div>
      {desde && desde < (past[0]?.month ?? cur!) && <Loading><MonthSk /></Loading>}
      {past.filter((h) => h.month !== cur).map((h) => (
        <section class="ag-month ag-past" key={h.month} aria-labelledby={`p-${h.month}`}>
          <header class="ag-month-head">
            <h2 id={`p-${h.month}`}>{monthName(h.month)}</h2>
            <p class="ag-month-sum">
              <span>Entró <b class="pos">{formatMoney(h.inCents)}</b></span>
              <span>Salió <b>{formatMoney(h.outCents)}</b></span>
              <span>Quedó al cierre <b class={h.endCents < 0 ? "neg" : undefined}>{formatMoney(h.endCents)}</b></span>
            </p>
          </header>
          {h.days.length === 0 && <p class="muted" style={{ marginTop: 12 }}>Sin movimientos.</p>}
          {h.days.map((d) => (
            <section class="day" key={d.date}>
              <div class="day-head">
                <h3>{dayLabel(d.date, t)}</h3>
                <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>Quedó {formatMoney(d.balanceCents)}</span>
              </div>
              <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
            </section>
          ))}
        </section>
      ))}

      <div class="totals">
        <div><span class="muted">Disponible hoy</span><strong class={due.openingCents < 0 ? "neg" : undefined}>{formatMoney(due.openingCents)}</strong></div>
        <div><span class="muted">Al {shortDate(due.until)}</span><strong class={due.endCents < 0 ? "neg" : undefined}>{formatMoney(due.endCents)}</strong></div>
      </div>
      {due.firstNegative && (
        <p class="error" role="status" style={{ marginTop: 10 }}>
          {due.firstNegative === "vencidos" ? "Con lo vencido sin confirmar ya quedás en negativo." : `El ${dayLabel(due.firstNegative, t).toLowerCase()} quedás en negativo.`}
        </p>
      )}

      {due.overdue.length > 0 && (
        <section class="day overdue" aria-labelledby="vencidos">
          <div class="day-head">
            <h2 id="vencidos">Vencidos sin confirmar</h2>
            <span class="neg">{formatMoney(due.pendienteCents)}</span>
          </div>
          <p class="muted" style={{ margin: "0 0 6px" }}>No están en tu saldo hasta que los confirmes; se cuentan como si pasaran hoy.</p>
          <Lines lines={due.overdue} today={t} names={names} onOpen={onOpen} />
        </section>
      )}

      <section class="ag-month" aria-labelledby={`m-${cur}`}>
        <header class="ag-month-head">
          <h2 id={`m-${cur}`}>{monthName(cur!)}</h2>
          <p class="ag-month-sum">
            <span>Entra <b class="pos">{formatMoney(month.inCents)}</b></span>
            <span>Sale <b>{formatMoney(month.outCents)}</b></span>
            <span>Queda al cierre <b class={month.endCents < 0 ? "neg" : undefined}>{formatMoney(month.endCents)}</b></span>
          </p>
        </header>
        {month.days.length === 0 && <p class="muted" style={{ marginTop: 12 }}>Sin movimientos este mes.</p>}
        {month.days.map((d) => (
          <section class={`day${d.done ? " done" : ""}${d.date === t ? " today" : ""}`} key={d.date}>
            <div class="day-head">
              <h3>{d.done && <span aria-hidden="true">✓ </span>}{dayLabel(d.date, t)}</h3>
              <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>
                {d.done ? "Quedó" : "Queda"} {formatMoney(d.balanceCents)}
                {d.date === due.firstNegative && <span class="badge red">negativo</span>}
              </span>
            </div>
            <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
          </section>
        ))}
      </section>

      {byMonth(due.days.filter((d) => !d.date.startsWith(cur!))).map((m) => (
        <section class="ag-month" key={m.ym} aria-labelledby={`m-${m.ym}`}>
          <header class="ag-month-head">
            <h2 id={`m-${m.ym}`}>{monthName(m.ym)}</h2>
            <p class="ag-month-sum">
              <span>Entra <b class="pos">{formatMoney(m.inCents)}</b></span>
              <span>Sale <b>{formatMoney(m.outCents)}</b></span>
              <span>Queda al cierre <b class={m.endCents < 0 ? "neg" : undefined}>{formatMoney(m.endCents)}</b></span>
            </p>
          </header>
          {m.days.map((d) => (
            <section class="day" key={d.date}>
              <div class="day-head">
                <h3>{dayLabel(d.date, t)}</h3>
                <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>
                  Queda {formatMoney(d.balanceCents)}
                  {d.date === due.firstNegative && <span class="badge red">negativo</span>}
                </span>
              </div>
              <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
            </section>
          ))}
        </section>
      ))}
      {due.days.length === 0 && due.overdue.length === 0 && month.days.length > 0 && <p class="muted" style={{ marginTop: 24, textAlign: "center" }}>Nada vence hasta el {shortDate(due.until)}.</p>}
      {hasta && hasta > lastShown && <Loading><MonthSk /></Loading>}
      <div class="ag-range">
        <button class="btn secondary" onClick={() => setRange(desde, addMonth(lastShown, 1))}>Ver {monthName(addMonth(lastShown, 1)).toLowerCase()} ›</button>
      </div>

      {due.skipped.length > 0 && (
        <details class="card">
          <summary>Omitidos ({due.skipped.length})</summary>
          <ul class="list">
            {due.skipped.map((k) => {
              const title = k.conceptName ?? k.note ?? "—";
              return (
                <li key={`${k.seriesId}:${k.seriesIndex}`} class="item" style={{ cursor: "default" }}>
                  <span class="grow">
                    <span class="title">{title}</span>
                    <span class="sub">{shortDate(k.cashDate)}{k.conceptName && k.note ? ` · ${k.note}` : ""}</span>
                  </span>
                  <span class="money">{formatMoney(k.kind === "ingreso" ? k.amountCents : -k.amountCents)}</span>
                  <button class="link" onClick={() => onUndo(k)} aria-label={`Deshacer omitir ${title} ${shortDate(k.cashDate)}`}>Deshacer</button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </>
  );
}

/** The days split by calendar month, with what enters and leaves in each and the balance on its last day. */
function byMonth(days: Due["days"]) {
  const months: { ym: string; days: Due["days"]; inCents: number; outCents: number; endCents: number }[] = [];
  for (const d of days) {
    const ym = d.date.slice(0, 7);
    let m = months[months.length - 1];
    if (m?.ym !== ym) months.push((m = { ym, days: [], inCents: 0, outCents: 0, endCents: 0 }));
    m.days.push(d);
    for (const l of d.lines) l.effectCents > 0 ? (m.inCents += l.effectCents) : (m.outCents -= l.effectCents);
    m.endCents = d.balanceCents;
  }
  return months;
}

function Semanas({ names, onOpen }: { names: Names; onOpen: OnOpen }) {
  const [month, setMonth] = useState(state.month);
  const [w, setW] = useState<Weeks | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true; // drop answers for a month already left behind
    api<Weeks>(`/agenda/weeks${month ? `?month=${month}` : ""}`).then(
      (r) => live && (setW(r), setError(""), (state.month = r.month)),
      (e) => live && setError(errText(e)),
    );
    return () => void (live = false);
  }, [month]);
  const cur = w?.month ?? month;
  const shift = (n: number) => cur && setMonth(addMonth(cur, n));
  return (
    <>
      <div class="ag-week-nav">
        <button class="icon-btn" aria-label="Mes anterior" onClick={() => shift(-1)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6" /></svg>
        </button>
        <h2 aria-live="polite">{cur ? monthName(cur) : ""}</h2>
        <button class="icon-btn" aria-label="Mes siguiente" onClick={() => shift(1)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      </div>
      <p class="muted ag-week-open">{w && <>Arrancás el mes con <strong style={{ whiteSpace: "nowrap" }}>{formatMoney(w.openingCents)}</strong></>}</p>
      {error && <LoadError msg={error} />}
      {!w && !error && (
        <Loading>
          {[0, 1, 2].map((i) => (
            <section class="card" key={i}>
              <h3 class="ag-wk"><Sk w="30%" /></h3>
              <div class="week">{[0, 1, 2].map((j) => <div key={j}><span class="sub"><Sk w={60} /></span><strong><Sk w={110} /></strong></div>)}</div>
            </section>
          ))}
        </Loading>
      )}
      {w?.blocks.map((b) => (
        <section class="card" key={b.from} aria-label={`Del ${shortDate(b.from)} al ${shortDate(b.to)}`}>
          <h3 class="ag-wk">{Number(b.from.slice(8))} al {shortDate(b.to)}</h3>
          <div class="week">
            <div><span class="sub">Entra</span><strong class="pos">{formatMoney(b.inCents)}</strong></div>
            <div><span class="sub">Sale</span><strong>{formatMoney(b.outCents)}</strong></div>
            <div><span class="sub">Queda</span><strong class={b.endCents < 0 ? "neg" : undefined}>{formatMoney(b.endCents)}</strong></div>
          </div>
          {b.pendingCents !== 0 && <p class="muted" style={{ margin: "8px 0 0" }}>Incluye vencidos sin confirmar, contados hoy: <span class="neg">{formatMoney(b.pendingCents)}</span></p>}
          {b.lines.length > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary class="sub">Ver movimientos ({b.lines.length})</summary>
              <Lines lines={b.lines} today={w.today} names={names} onOpen={onOpen} />
            </details>
          )}
        </section>
      ))}
    </>
  );
}

function ConfirmSheet({ line, today, accounts, names, onClose, onDone, onSkipped }: { line: Line; today: string; accounts: Account[]; names: Names; onClose: () => void; onDone: () => void; onSkipped: (undo: SkipRef | null) => void }) {
  const r = line.rows[0]!;
  const [amount, setAmount] = useState(centsText(Math.abs(r.amountCents)));
  const [date, setDate] = useState(r.date);
  const [accountId, setAccountId] = useState(String(r.accountId));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const card = accounts.find((a) => a.id === r.accountId)?.kind === "tarjeta";
  // Same choices as Cargar: transfers and ajustes never on a card; inactive accounts only if already chosen.
  const choices = accounts.filter((a) => (a.active || a.id === r.accountId) && (a.kind !== "tarjeta" || (r.kind !== "transfer" && r.kind !== "ajuste")));
  const target = r.id !== null ? { type: "row", id: r.id } : { type: "virtual", seriesId: r.seriesId, seriesIndex: r.seriesIndex };

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }
  function confirm(e: Event) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (cents === null || cents === 0) return setError("Revisá el monto");
    const signed = r.amountCents < 0 ? -cents : cents;
    const body = {
      ...target,
      ...(signed !== r.amountCents && { amountCents: signed }),
      ...(date !== r.date && { date }),
      ...(Number(accountId) !== r.accountId && { accountId: Number(accountId) }),
    };
    void run(() => api("/agenda/confirm", { method: "POST", body }).then(onDone));
  }
  function skip() {
    if (!window.confirm("¿Omitir? Queda como que no pasó: no se cuenta como pendiente ni en la proyección.")) return;
    void run(() => api<{ undo: SkipRef | null }>("/agenda/skip", { method: "POST", body: target }).then((r) => onSkipped(r.undo)));
  }

  return (
    <Sheet title={rowTitle(r, names)} onClose={onClose}>
      <p class="muted" style={{ marginTop: 0 }}>
        {line.overdue ? `Venció el ${shortDate(r.cashDate)}` : `Vence el ${shortDate(r.cashDate)}`}
        {r.virtual ? " · estimado de la serie mensual" : ""}
        {r.nominalCents !== undefined ? ` · ajustado por inflación (sin ajustar: ${formatMoney(Math.abs(r.nominalCents))})` : ""}
        {card ? ` · se paga con el resumen` : ""}
      </p>
      <form onSubmit={confirm}>
        <label class="field">
          <span>Monto real</span>
          <input class="input" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Fecha</span>
          <input class="input" type="date" required value={date} max={r.date > today ? undefined : today} onInput={(e) => setDate(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Cuenta</span>
          <select class="input" value={accountId} onChange={(e) => setAccountId(e.currentTarget.value)}>
            {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="row" style={{ marginTop: 12 }}>
          <button type="button" class="btn danger" disabled={busy} onClick={skip}>Omitir</button>
          <button class="btn" disabled={busy}>Confirmar</button>
        </div>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}

/** A card statement: what is in it, and paying it as a transfer from the account the money actually came out of. */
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
      <ul class="list" style={{ maxHeight: "34vh", overflowY: "auto" }}>
        {line.rows.map((r, i) => (
          <li key={r.id ?? `v${i}`} style={{ display: "flex", gap: 8, padding: "8px 0", alignItems: "baseline" }}>
            <span class="grow">
              <span class="title">{rowTitle(r, names)}</span>
              <span class="sub">
                compra {shortDate(r.date)}
                {r.seriesKind === "cuotas" && <span class="badge">cuota {r.seriesIndex}/{r.seriesTotal}</span>}
                {r.status !== "real" && <span class="badge gray">{r.virtual ? "estimado" : "previsto"}</span>}
              </span>
            </span>
            <span class="money">{formatMoney(r.kind === "ingreso" ? r.amountCents : -r.amountCents)}</span>
          </li>
        ))}
      </ul>
      <div class="totals" style={{ borderTop: 0 }}>
        <div><span class="sub">Total del resumen</span><strong>{formatMoney(line.totalCents ?? Math.abs(line.effectCents))}</strong></div>
        <div>
          <span class="sub">{paid ? "Pagado" : "Pendiente"}</span>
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
              <input class="input" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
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
