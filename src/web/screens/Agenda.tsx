// Agenda: Vencimientos (what is overdue or coming, with the running Saldo) and Semana a semana (Entra / Sale /
// Saldo in four blocks). Pending items are confirmed or skipped from a sheet; a card statement is one line.
import { useEffect, useState } from "preact/hooks";
import { Sheet } from "../components/Sheet";
import { MonthNav } from "../components/MonthNav";
import { StatementSheet, rowTitle } from "../components/StatementSheet";
import { addDays, addMonth, monthRange } from "../../shared/dates";
import { currentMonth, outWithin } from "../../shared/agenda";
import { flash, navigate, usePath } from "../router";
import { formatMoney, parseMoney } from "../../shared/money";
import { InflTag } from "./Proyeccion";
import { onAmountInput } from "../amountInput";
import { api, errText, unskip, type Account, type AgendaRow, type Due, type History, type Line, type Movement, type SkipRef, type Weeks } from "../api";
import "./agenda.css";
import { Loading, Sk, SkDays, SkTotals } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const monthName = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
/** Balances and sums go in whole pesos; single rows keep their cents. */
const wholeMoney = (c: number) => formatMoney(c, "ARS", true);
const lastDay = (ym: string) => shortDate(monthRange(ym).to);
const centsText = (c: number) => formatMoney(c).replace(/^[−\s]*\$\s/, "");
const monthWord = (ym: string) => MONTH_NAMES[Number(ym.slice(5, 7)) - 1]!.toLowerCase();
const weekdayDay = (iso: string) => `${new Date(`${iso}T12:00:00`).toLocaleDateString("es-AR", { weekday: "long" })} ${Number(iso.slice(8))}`;
/** No month: the sticky month header is right above. */
const dayLabel = (iso: string, today: string) => {
  const day = weekdayDay(iso);
  if (iso === today) return `Hoy, ${day}`;
  return iso === addDays(today, 1) ? `Mañana, ${day}` : day[0]!.toUpperCase() + day.slice(1);
};
/** What confirming a pending line is called, on its row and in the sheet. */
const action = (line: Line) => {
  const kind = line.rows[0]!.kind;
  if (line.type === "statement" || kind === "gasto") return "Pagar";
  return kind === "ingreso" ? "Cobrar" : "Confirmar";
};
const DONE_LABEL = { Pagar: "Marcar pagado", Cobrar: "Marcar cobrado", Confirmar: "Confirmar" };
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
  const skipped = (ref: SkipRef | null) => (done(), flash("Omitido", ref ? () => unskip(ref) : undefined));
  // Deshacer from the Omitidos list.
  const undo = (k: SkipRef) =>
    unskip(k).then(
      () => setVersion((v) => v + 1),
      (e) => flash(errText(e)),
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
    </main>
  );
}

type Names = Map<number, string>;
type OnOpen = (line: Line, today: string) => void;


function Badges({ line }: { line: Line }) {
  const r = line.rows[0]!;
  // Future items need no badge: being in the agenda already means "por pagar / por cobrar".
  return (
    <>
      {line.overdue && <span class="badge red">Vencido</span>}
      {line.early && <span class="badge pos">Pagado ✓ (adelantado)</span>}
      {line.type === "statement" ? (
        line.paid && <span class="badge pos">Pagado ✓</span>
      ) : (
        <>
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
    : `${line.overdue ? `Venció ${shortDate(line.cashDate)} · ` : ""}${r.kind === "transfer" ? "Entre cuentas" : names.get(r.accountId) ?? ""}${r.note ? ` · ${r.note}` : ""}${r.origAmountCents ? ` · ${formatMoney(r.origAmountCents, "USD")}` : ""}`;
  const v = line.effectCents;
  const body = (
    <>
      <span class="grow">
        <span class="title">{title}</span>
        <span class="sub">{sub}</span>
      </span>
      <span class="money">
        <span class={line.overdue ? "neg" : v > 0 ? "pos" : statement ? (line.pending ? "debt" : "") : r.virtual ? "est" : ""} style={{ display: "block" }}>
          {/* A paid statement no longer affects the balance (effect 0): show its total, not the first purchase. */}
          {line.type === "movement" && r.virtual && <span aria-label="estimado">≈ </span>}
          {v > 0 ? "+ " : ""}{formatMoney(v === 0 ? (statement ? line.totalCents ?? r.amountCents : r.amountCents) : v)}
        </span>
        <Badges line={line} />
        {line.pending && <span class="ag-act">{action(line)}</span>}
      </span>
    </>
  );
  // Statements always open (to see what is inside); single movements while there is something to confirm, and paid-ahead
  // ones open the movement editor (change status or date, or delete).
  if (line.early && r.id !== null) {
    const m: Movement = { ...r, id: r.id, accountName: names.get(r.accountId) ?? "", toAccountName: r.toAccountId !== null ? names.get(r.toAccountId) ?? null : null, source: "manual" };
    return <button class="item" onClick={() => navigate(`/cargar/${r.id}`, m)} aria-label={`${title}, pagado por adelantado, editar`}>{body}</button>;
  }
  return statement || line.pending ? (
    <button class="item" onClick={() => onOpen(line, today)} aria-label={`${title}, ${!line.pending ? "ver detalle" : statement ? "pagar o ver detalle" : `${action(line).toLowerCase()} u omitir`}`}>{body}</button>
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
        <SkTotals n={2} />
        <MonthSk />
      </Loading>
    );
  const t = due.today;
  const month = currentMonth(curHist, due.days, cur!, due.openingCents + due.pendienteCents);
  const lastShown = due.until.slice(0, 7);
  const firstShown = desde && desde < t.slice(0, 7) ? desde : t.slice(0, 7);
  const expanded = (desde && desde < t.slice(0, 7)) || (hasta && hasta > addMonth(t.slice(0, 7), 1));
  const upcoming = month.days.filter((d) => d.date >= t);
  const earlier = month.days.filter((d) => d.date < t);
  const monthDay = (d: (typeof month.days)[number]) => (
    <section class={`day${d.done ? " done" : ""}${d.date === t ? " today" : ""}`} key={d.date}>
      <div class="day-head">
        <h3>{d.done && <span aria-hidden="true">✓ </span>}{dayLabel(d.date, t)}</h3>
        <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>
          Saldo {wholeMoney(d.balanceCents)}
          {d.date === due.firstNegative && <span class="badge red">negativo</span>}
        </span>
      </div>
      <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
    </section>
  );
  return (
    <>
      <div class="totals ag-top">
        <div><span class="muted">Disponible hoy</span><strong class={due.openingCents < 0 ? "neg" : undefined}>{wholeMoney(due.openingCents)}</strong></div>
        <div>
          <span class="muted">{"Sale en los próximos 7\u00a0días"}</span>
          <strong>{wholeMoney(outWithin(due, t))}</strong>
          {due.overdue.length > 0 && due.pendienteCents < 0 && <span class="sub neg">más {wholeMoney(-due.pendienteCents)} vencido</span>}
        </div>
      </div>
      {due.firstNegative && (
        <p class="error" role="status" style={{ marginTop: 10 }}>
          {due.firstNegative === "vencidos"
            ? "Con lo vencido ya quedás en negativo."
            : due.firstNegative === t
              ? "Hoy quedás en negativo."
              : due.firstNegative === addDays(t, 1)
                ? "Mañana quedás en negativo."
                : `El ${weekdayDay(due.firstNegative)} de ${monthWord(due.firstNegative)} quedás en negativo.`}
        </p>
      )}

      {due.overdue.length > 0 && (
        <section class="day overdue" aria-labelledby="vencidos">
          <div class="day-head">
            <h2 id="vencidos">Vencido</h2>
            <span class="money neg">{wholeMoney(due.pendienteCents)}</span>
          </div>
          <p class="muted" style={{ margin: "0 0 6px" }}>Todavía no están en tu saldo. Marcá cada uno como pagado o cobrado, u omitilo.</p>
          <Lines lines={due.overdue} today={t} names={names} onOpen={onOpen} />
        </section>
      )}

      <section class="ag-month" aria-labelledby={`m-${cur}`}>
        <header class="ag-month-head">
          <h2 id={`m-${cur}`}>{monthName(cur!)}</h2>
          <p class="ag-month-sum">
            <span>Entra <b class="pos">{wholeMoney(month.inCents)}</b></span>
            <span>Sale <b>{wholeMoney(month.outCents)}</b></span>
            <span>Saldo al {lastDay(cur!)} <b class={month.endCents < 0 ? "neg" : undefined}>{wholeMoney(month.endCents)}</b></span>
          </p>
        </header>
        {upcoming.length === 0 && <p class="muted" style={{ marginTop: 12 }}>No queda nada por vencer en {monthWord(cur!)}.</p>}
        {upcoming.map(monthDay)}
      </section>

      {byMonth(due.days.filter((d) => !d.date.startsWith(cur!))).map((m) => (
        <section class="ag-month" key={m.ym} aria-labelledby={`m-${m.ym}`}>
          <header class="ag-month-head">
            <h2 id={`m-${m.ym}`}>{monthName(m.ym)}</h2>
            <p class="ag-month-sum">
              <span>Entra <b class="pos">{wholeMoney(m.inCents)}</b></span>
              <span>Sale <b>{wholeMoney(m.outCents)}</b></span>
              <span>Saldo al {lastDay(m.ym)} <b class={m.endCents < 0 ? "neg" : undefined}>{wholeMoney(m.endCents)}</b></span>
            </p>
          </header>
          {m.days.map((d) => (
            <section class="day" key={d.date}>
              <div class="day-head">
                <h3>{dayLabel(d.date, t)}</h3>
                <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>
                  Saldo {wholeMoney(d.balanceCents)}
                  {d.date === due.firstNegative && <span class="badge red">negativo</span>}
                </span>
              </div>
              <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
            </section>
          ))}
        </section>
      ))}
      {due.days.length === 0 && due.overdue.length === 0 && upcoming.length > 0 && <p class="muted" style={{ marginTop: 24, textAlign: "center" }}>Nada vence hasta el {shortDate(due.until)}.</p>}
      {hasta && hasta > lastShown && <Loading><MonthSk /></Loading>}
      <div class="ag-range">
        <button class="btn secondary" onClick={() => setRange(desde, addMonth(lastShown, 1))}>Ver {monthWord(addMonth(lastShown, 1))} ›</button>
      </div>

      {earlier.length > 0 && (
        <details class="card">
          <summary><h2>Ya pasó en {monthWord(cur!)} ({earlier.length} {earlier.length === 1 ? "día" : "días"})</h2></summary>
          {earlier.map(monthDay)}
        </details>
      )}
      {past.filter((h) => h.month !== cur).reverse().map((h) => (
        <section class="ag-month ag-past" key={h.month} aria-labelledby={`p-${h.month}`}>
          <header class="ag-month-head">
            <h2 id={`p-${h.month}`}>{monthName(h.month)}</h2>
            <p class="ag-month-sum">
              <span>Entró <b class="pos">{wholeMoney(h.inCents)}</b></span>
              <span>Salió <b>{wholeMoney(h.outCents)}</b></span>
              <span>Saldo al {lastDay(h.month)} <b class={h.endCents < 0 ? "neg" : undefined}>{wholeMoney(h.endCents)}</b></span>
            </p>
          </header>
          {h.days.length === 0 && <p class="muted" style={{ marginTop: 12 }}>Sin movimientos.</p>}
          {h.days.map((d) => (
            <section class="day" key={d.date}>
              <div class="day-head">
                <h3>{dayLabel(d.date, t)}</h3>
                <span class={`sub ${d.balanceCents < 0 ? "neg" : ""}`}>Saldo {wholeMoney(d.balanceCents)}</span>
              </div>
              <Lines lines={d.lines} today={t} names={names} onOpen={onOpen} />
            </section>
          ))}
        </section>
      ))}
      {desde && desde < (past[0]?.month ?? cur!) && <Loading><MonthSk /></Loading>}
      <div class="ag-range">
        <button class="btn secondary" onClick={() => setRange(addMonth(firstShown, -1), hasta)}>‹ Ver {monthWord(addMonth(firstShown, -1))}</button>
        {/* this button sits at the end of the page: going back to today also means going back up */}
        {expanded && <button class="link" onClick={() => (setRange(null, null), scrollTo(0, 0))}>Volver a hoy</button>}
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
  return (
    <>
      <MonthNav month={cur} onChange={setMonth} />
      <p class="muted ag-week-open">{w && <>Arrancás el mes con <strong style={{ whiteSpace: "nowrap" }}>{wholeMoney(w.openingCents)}</strong></>}</p>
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
            <div><span class="sub">Entra</span><strong class="pos">{wholeMoney(b.inCents)}</strong></div>
            <div><span class="sub">Sale</span><strong>{wholeMoney(b.outCents)}</strong></div>
            <div><span class="sub">Saldo al {shortDate(b.to)}</span><strong class={b.endCents < 0 ? "neg" : undefined}>{wholeMoney(b.endCents)}</strong></div>
          </div>
          {b.pendingCents !== 0 && <p class="muted" style={{ margin: "8px 0 0" }}>Incluye lo vencido, contado hoy: <span class="neg">{wholeMoney(b.pendingCents)}</span></p>}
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
  const [date, setDate] = useState(r.date > today ? today : r.date);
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
      ...(date !== r.date && { date }), // a future row confirmed today goes with today's date
      ...(Number(accountId) !== r.accountId && { accountId: Number(accountId) }),
    };
    void run(() => api("/agenda/confirm", { method: "POST", body }).then(onDone));
  }
  function skip() {
    // The server deletes a stored row for good unless it belongs to a monthly series.
    const question = r.id !== null && r.seriesKind !== "repeticion"
      ? "¿Omitir? Este pendiente no se repite: se borra y no se puede deshacer."
      : r.skipFinal
        ? "¿Omitir? Queda como que no pasó y los meses siguientes siguen igual, pero no se puede deshacer."
        : "¿Omitir? Queda como que no pasó: no se cuenta como pendiente ni en la proyección.";
    if (!window.confirm(question)) return;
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
          <input class="input" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => onAmountInput(e, amount, setAmount)} />
        </label>
        <label class="field">
          <span>Fecha</span>
          <input class="input" type="date" required value={date} max={today} onInput={(e) => setDate(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Cuenta</span>
          <select class="input" value={accountId} onChange={(e) => setAccountId(e.currentTarget.value)}>
            {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="row" style={{ marginTop: 20 }}>
          <button type="button" class="btn danger" disabled={busy} onClick={skip}>Omitir</button>
          <button class="btn" style={{ padding: "0 8px", whiteSpace: "nowrap" }} disabled={busy}>{DONE_LABEL[action(line)]}</button>
        </div>
        <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={onClose}>Cancelar</button>
      </form>
    </Sheet>
  );
}
