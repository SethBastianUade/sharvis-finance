// Inicio: KPI carousel, what comes next, the month summary by group, today's patrimonio and the 12-month projection
// (nominal, per month).
import { useEffect, useRef, useState } from "preact/hooks";
import { addDays, addMonth } from "../../shared/dates";
import { comingUp } from "../../shared/agenda";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account, type Balances, type Due, type Line, type Projection, type Runway, type Summary } from "../api";
import { rowTitle } from "../components/StatementSheet";
import { navigate } from "../router";
import { WARP_CAROUSEL_CARDS, WarpCarousel, type WarpCard } from "../components/WarpCarousel";
import { ProjectionChart } from "./Proyeccion";
import { Loading, Sk, SkBars, SkChart, SkTotals } from "../components/Skeleton";
import { coverageText, runsOutLabel, runsOutText } from "./Cobertura";
import { share } from "./Gastos";
import { convProjection, RealChip, RealTag, useRealView } from "../real";
import { MonthNav } from "../components/MonthNav";
import { SpendHelp } from "../components/SpendHelp";
import { LoadError } from "../components/LoadError";
import { Icon, Tile } from "../components/Icon";
import { movementIcon } from "../icons";
import { dismissed, FirstSteps } from "../components/FirstSteps";
import { showFirstSteps } from "../../shared/onboarding";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const short = (m: string) => MONTHS[Number(m.slice(5)) - 1]!;
const long = (m: string) => MONTHS_LONG[Number(m.slice(5, 7)) - 1]!;
const shortDate = (iso: string) => `${Number(iso.slice(8))} ${short(iso.slice(0, 7))}`;
/** Whole pesos with "$" glued to the number, so a wrapped footer never splits them. */
const glued = (cents: number) => formatMoney(cents, "ARS", true).replace(/ /g, "\u00a0");
const pct = (bp: number) => `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;

// Remembered across screens, like Movimientos' filters, so coming back lands on the same month and card.
let lastMonth: string | null = null;
let lastIdx = 0;

function useReducedMotion() {
  const q = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const [reduced, setReduced] = useState(!!q?.matches);
  useEffect(() => {
    if (!q) return;
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** `big`: a card that shows words (a date) instead of an amount. */
interface Kpi { title: string; cents: number; footer: string; to: string; cta: string; signed?: boolean; big?: { value: string; unit: string; text: string } }

function kpis(s: Summary, b: Balances | null, r: Runway | null, c: (cents: number, month: string) => number, real: boolean): Kpi[] {
  const k = s.kpis, m = s.month;
  const tag = real ? " · en pesos de hoy" : "";
  // Current month: up to today against the same day of last month, and nothing when there is no base.
  const vsPrev = k.toDate
    ? k.gastoChangeBp === null ? "" : ` · al ${Number(k.toDate.day.slice(8))}: ${pct(k.gastoChangeBp)} vs.\u00a0${short(addMonth(m, -1))}`
    : ` · ${k.gastoChangeBp === null ? "sin mes anterior" : `${pct(k.gastoChangeBp)} vs ${short(addMonth(m, -1))}`}`;
  const vsCpi = k.cpi ? ` · IPC ${pct(k.cpi.pctBp).replace("+", "")}${k.cpi.kind === "rem" ? " (esperado)" : ""}` : "";
  const runway: Kpi[] = r
    ? [{
        title: runsOutLabel(r).replace("alcanza ", "alcanza\n"), cents: 0, footer: `Sin cobrar: ${coverageText(r)}`, to: "/cobertura", cta: "Ver cobertura",
        big: r.runsOutMonth
          ? { value: short(r.runsOutMonth), unit: r.runsOutMonth.slice(0, 4), text: runsOutText(r) }
          : { value: `+${r.months.length}`, unit: "meses", text: runsOutText(r) },
      }]
    : [];
  // Without /balances the first card falls back to the summary's Disponible.
  const first: Kpi = b && b.cardsPendingCents !== 0
    ? { title: "Te queda tras\nlas tarjetas", cents: b.availableAfterCardsCents, footer: `Disponible ${glued(b.totalDisponibleCents)} −\u00a0tarjetas ${glued(b.cardsPendingCents)}`, to: "/cuentas", cta: "Ver cuentas" }
    : { title: "Disponible\nhoy", cents: b ? b.availableAfterCardsCents : k.disponibleCents, footer: "En bancos y billeteras", to: "/cuentas", cta: "Ver cuentas" };
  return [
    first,
    { title: `Pagás en\n${long(m)}`, cents: c(k.gastoCents, m), footer: `Tu parte${vsPrev}${vsCpi}${tag}`, to: `/gastos?month=${m}`, cta: "Ver gastos" },
    { title: `Ingresos de\n${long(m)}`, cents: c(k.ingresosCents, m), footer: "Sin reintegros; el sueldo cuenta el mes que paga" + tag, to: `/movimientos?kind=ingreso&month=${m}`, cta: "Ver ingresos" },
    { title: `Resultado de\n${long(m)}`, cents: c(k.finDeMes.cents, m), signed: true, footer: (k.finDeMes.kind === "real" ? "Lo que entró menos lo que salió" : "Proyectado, con lo previsto") + (k.adjusted ? " · ajustado por inflación" : "") + tag, to: `/proyeccion?month=${m}`, cta: "Ver proyección" },
    ...runway,
  ];
}

export function Inicio({ userId }: { userId: number }) {
  const [month, setMonth] = useState<string | null>(lastMonth);
  const [skipped, setSkipped] = useState(() => dismissed(userId));
  const [data, setData] = useState<Summary | null>(null);
  const [proj, setProj] = useState<Projection | null>(null);
  const [runway, setRunway] = useState<Runway | null>(null);
  const [balances, setBalances] = useState<Balances | null | undefined>(undefined); // null: the request failed
  const [due, setDue] = useState<Due | null>(null);
  const [names, setNames] = useState<Map<number, string> | null>(null);
  const [dueError, setDueError] = useState(""); // apart: changing month clears `error`, and /agenda/due is not refetched
  const [error, setError] = useState("");
  const reduced = useReducedMotion();
  const v = useRealView();

  useEffect(() => {
    let live = true; // ignore a slower response for a month the user already left
    setError("");
    api<Summary>(`/summary${month ? `?month=${month}` : ""}`).then(
      (s) => live && (setData(s), (lastMonth = s.month)),
      (e) => live && setError(errText(e)),
    );
    return () => void (live = false);
  }, [month]);
  useEffect(() => void api<Projection>("/projection?months=12").then(setProj, (e) => setError(errText(e))), []);
  useEffect(() => void api<Runway>("/runway").then(setRunway, () => {}), []); // optional card: Inicio works without it

  useEffect(() => void api<Balances>("/balances").then(setBalances, () => setBalances(null)), []);
  // Two calls, not Promise.all: each one has to hand its own background refresh to the screen.
  useEffect(() => void api<Due>("/agenda/due").then((d) => (setDue(d), setDueError("")), (e) => setDueError(errText(e))), []);
  useEffect(() => void api<Account[]>("/accounts").then((a) => setNames(new Map(a.map((x) => [x.id, x.name]))), () => setNames(new Map())), []);

  // Both are needed before the first card gets a title, so it never swaps one for the other on screen.
  const list = data && balances !== undefined ? kpis(data, balances, runway, v.c, v.on) : null;
  // A brand-new user gets the first steps instead of a carousel of zeros.
  if (data && showFirstSteps(data.started, skipped)) {
    return (
      <main class="screen">
        <div class="top"><h1>Inicio</h1></div>
        <FirstSteps userId={userId} onSkip={() => setSkipped(true)} />
        <SettingsLink />
      </main>
    );
  }

  return (
    <main class="screen home">
      <h1 class="sr-only">Inicio</h1>
      <RealChip />
      {(error || dueError) && <LoadError msg={error || dueError} />}

      {list ? (reduced ? <KpiList items={list} /> : <Carousel items={list} />) : !error && (
        <Loading>
          {reduced ? (
            <ul class="kpis">{[0, 1, 2, 3, 4].map((i) => <li key={i}><span class="sub"><Sk w="60%" /></span><strong><Sk w="75%" /></strong><span class="sub"><Sk w="45%" /></span></li>)}</ul>
          ) : (
            <>
              <div class="hero"><div class="sk sk-box hero-sk" /></div>
              <div class="hero-row"><Sk w={66} /><span class="hero-cta"><Sk w={90} /></span></div>
            </>
          )}
        </Loading>
      )}
      {due && names ? <ComingUp due={due} names={names} /> : !dueError && (
        <Loading>
          <section class="card">
            <div class="day-head"><h2><Sk w={120} /></h2></div>
            <ul class="list">{[0, 1, 2].map((i) => <li key={i} class="item"><span class="grow"><span class="title"><Sk w="55%" /></span><span class="sub"><Sk w="40%" /></span></span><Sk w={80} /></li>)}</ul>
          </section>
        </Loading>
      )}
      {data ? (
        <>
          <MonthSummary s={data} onMonth={setMonth} />
          <Patrimonio s={data} />
        </>
      ) : !error && (
        <Loading>
          <section class="card"><h2><Sk w="55%" /></h2><SkTotals n={4} /></section>
          <section class="card"><h2><Sk w="45%" /></h2><strong class="figure"><Sk w="60%" /></strong><SkBars n={3} /></section>
        </Loading>
      )}
      {!proj && !error && (
        <Loading>
          <section class="card"><div class="day-head"><h2><Sk w={190} /></h2></div><SkChart /></section>
        </Loading>
      )}
      {proj && (
        <section class="card">
          <div class="day-head">
            <h2>Proyección a 12 meses <RealTag months={proj.months.map((m) => m.month)} /></h2>
            <a href="/proyeccion" class="link" style={{ paddingRight: 0 }} aria-label="Ver detalle de la proyección">Ver →</a>
          </div>
          <ProjectionChart p={convProjection(proj, v.c)} real={v.on} />
        </section>
      )}
      <SettingsLink />
    </main>
  );
}

function SettingsLink() {
  return (
    <p style={{ marginTop: 18 }}>
      <a href="/ajustes" class="link" style={{ display: "inline-flex", alignItems: "center", gap: 6, paddingLeft: 0 }}><Icon name="gear" size={18} />Ajustes</a>
    </p>
  );
}

/** Same value, same reference: the WebGL carousel rebuilds its textures whenever `cards` changes identity. */
function useStable<T>(v: T): T {
  const r = useRef(v);
  if (JSON.stringify(r.current) !== JSON.stringify(v)) r.current = v;
  return r.current;
}

/**
 * The 21st.dev warp carousel as the screen's hero: no autoplay, our KPIs on its four mesh palettes. The stage is
 * 176% of the column wide and cropped to it, so the front card is large and the side cards (resting about 181 stage
 * units out) peek in from the edges. `view` tells the shader about the crop, so the outer band is compressed and the
 * original side flare still plays at the screen edges during a turn.
 */
function Carousel({ items }: { items: Kpi[] }) {
  const [idx, setIdx] = useState(lastIdx % items.length);
  const front = items[idx]!;
  // Three blue looks cycle; the coral one (index 3) is kept for what you pay, the only "money out" card.
  let blue = 0;
  const cards = useStable<WarpCard[]>(items.map((k) => {
    const look = WARP_CAROUSEL_CARDS[k.to.startsWith("/gastos") ? 3 : blue++ % 3]!;
    const { value, unit } = k.big ?? { value: formatMoney(k.cents, "ARS", true), unit: "" };
    return { ...look, title: k.title, value, unit, footer: k.footer, detail: "none" as const, labels: undefined };
  }));
  return (
    <>
      <div class="hero">
      <WarpCarousel
        cards={cards}
        defaultIndex={idx}
        onIndexChange={(i) => ((lastIdx = i), setIdx(i))}
        onActivate={(i) => navigate(items[i]!.to)}
        autoplay={false}
        view={1 / 1.76}
        background="#04060b"
        font={'"Geist Variable", ui-sans-serif, system-ui, sans-serif'}
        ariaLabel="Indicadores del mes. Deslizá o usá las flechas para ver más; tocá la tarjeta del frente o Enter para abrirla."
        style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: "176%", height: "100%", minHeight: 0, aspectRatio: "auto" }}
      />
      </div>
      <div class="hero-row">
        <span class="dots" aria-hidden="true">{items.map((k, i) => <span key={k.to} class={i === idx ? "on" : undefined} />)}</span>
        <a href={front.to} class="hero-cta">{front.cta} <span aria-hidden="true">→</span></a>
      </div>
    </>
  );
}

/** Reduced motion: the same numbers as a plain grid. */
function KpiList({ items }: { items: Kpi[] }) {
  return (
    <ul class="kpis" aria-label="Indicadores del mes">
      {items.map((k) => (
        <li key={k.title}>
          <a href={k.to} class="kpi-link">
            <span class="sub">{k.title.replace("\n", " ")}{"\u00a0"}<span aria-hidden="true">→</span></span>
            <strong class={k.cents < 0 ? "neg" : k.signed && k.cents > 0 ? "pos" : undefined}>{k.signed && k.cents > 0 ? "+ " : ""}{k.big ? k.big.text : formatMoney(k.cents, "ARS", true)}</strong>
            <span class="sub">{k.footer}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function ComingUp({ due, names }: { due: Due; names: Map<number, string> }) {
  const { overdue, next } = comingUp(due);
  const hidden = overdue.length - 3;
  return (
    <section class="card">
      <div class="day-head">
        <h2>Lo que viene</h2>
        <a href="/agenda" class="link" style={{ paddingRight: 0 }}>Ver agenda <span aria-hidden="true">→</span></a>
      </div>
      {overdue.length + next.length === 0 ? (
        <p class="muted" style={{ margin: 0 }}>No tenés pagos pendientes hasta el {shortDate(due.until)}.</p>
      ) : (
        <ul class="list">
          {overdue.slice(0, 3).map((l) => <li key={l.key}><ComingRow line={l} today={due.today} names={names} /></li>)}
          {hidden > 0 && <li><a href="/agenda" class="item">y {hidden} {hidden === 1 ? "vencido" : "vencidos"} más</a></li>}
          {next.map((l) => <li key={l.key}><ComingRow line={l} today={due.today} names={names} /></li>)}
        </ul>
      )}
    </section>
  );
}

function ComingRow({ line, today, names }: { line: Line; today: string; names: Map<number, string> }) {
  const r = line.rows[0]!;
  const statement = line.type === "statement";
  const when = line.overdue ? `Venció ${shortDate(line.cashDate)}`
    : line.cashDate === today ? "hoy" : line.cashDate === addDays(today, 1) ? "mañana" : shortDate(line.cashDate);
  const where = statement ? "Resumen" : r.kind === "transfer" ? "Entre cuentas" : names.get(r.accountId);
  const v = line.effectCents;
  return (
    <a href="/agenda" class="item">
      <Tile name={statement ? "card" : movementIcon(r)} />
      <span class="grow">
        <span class="title">{statement ? names.get(line.accountId) ?? "Tarjeta" : rowTitle(r, names)}</span>
        <span class="sub">{when}{where ? ` · ${where}` : ""}</span>
      </span>
      <span class={`money ${line.overdue ? "neg" : v > 0 ? "pos" : statement ? "debt" : r.virtual ? "est" : ""}`}>
        {!statement && r.virtual && <span aria-label="estimado">≈ </span>}
        {v > 0 ? "+ " : ""}{formatMoney(v || r.amountCents)}
      </span>
    </a>
  );
}

function Patrimonio({ s }: { s: Summary }) {
  const k = s.kpis;
  const total = k.disponibleCents + k.invertidoCents + k.prestadoCents;
  return (
    <section class="card">
      <h2>Tu patrimonio hoy</h2>
      <strong class={`figure ${total < 0 ? "neg" : ""}`}>{formatMoney(total, "ARS", true)}</strong>
      <ul class="bars" style={{ marginTop: 8 }}>
        {([["Disponible hoy", k.disponibleCents, "/cuentas"], ["Invertido", k.invertidoCents, "/inversiones"], ["Prestado", k.prestadoCents, "/cuentas?bucket=prestado"]] as const).map(([name, cents, to]) => (
          <li key={name}>
            <a href={to} class="item bar-row">
              <span class="title">{name} <span aria-hidden="true">→</span></span>
              <span class={`money ${cents < 0 ? "neg" : ""}`}>{formatMoney(cents, "ARS", true)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function MonthSummary({ s, onMonth }: { s: Summary; onMonth: (m: string) => void }) {
  const { c } = useRealView();
  const m = s.month;
  const real = s.kpis.consumoRealChangeBp;
  const td = s.kpis.toDate;
  const t = {
    ...s.summary,
    ingresosCents: c(s.summary.ingresosCents, m), gastosMyShareCents: c(s.summary.gastosMyShareCents, m), reintegrosCents: c(s.summary.reintegrosCents, m),
    consumisteCents: c(s.summary.consumisteCents, m),
    netCents: c(s.summary.netCents, m), gastosCashCents: c(s.summary.gastosCashCents, m),
    groups: s.summary.groups.map((g) => ({ ...g, myShareCents: c(g.myShareCents, m), cashCents: c(g.cashCents, m) })),
  };
  // Same figure as the "Resultado de <mes>" card, which counts overdue pending items in the current month.
  // shortcut: the API projects at most 36 months; past that only the month's own net is right.
  const result = m > addMonth(s.today.slice(0, 7), 35) ? t.netCents : c(s.kpis.finDeMes.cents, m);
  const essential = t.groups.filter((g) => g.essential);
  const other = t.groups.filter((g) => !g.essential);
  const block = (title: string, gs: typeof t.groups) =>
    gs.length > 0 && (
      <>
        <h3 class="sub" style={{ margin: "14px 0 4px", fontWeight: 600 }}>{title}</h3>
        <ul class="bars">
          {gs.map((g) => (
            <li key={g.groupId}>
              <span class="title">{g.name}</span>
              <span class="money">{formatMoney(g.myShareCents, "ARS", true)} <span class="sub pct">{share(g.myShareCents, t.consumisteCents)}</span></span>
              <span class="bar" aria-hidden="true"><span style={{ width: share(g.myShareCents, t.consumisteCents) }} /></span>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <section class="card">
      <h2 style={{ marginBottom: 0 }}>Resumen del mes <RealTag month={m} /></h2>
      <MonthNav month={m} onChange={onMonth} />
      <div class="totals">
        <div><span class="sub">Consumiste</span><strong>{formatMoney(t.consumisteCents, "ARS", true)}</strong></div>
        <div><span class="sub">Pagás</span><strong>{formatMoney(t.gastosMyShareCents, "ARS", true)}</strong></div>
        <div><span class="sub">Ingresos</span><strong class="pos">{formatMoney(t.ingresosCents, "ARS", true)}</strong></div>
        <div><span class="sub">Resultado</span><strong class={result < 0 ? "neg" : result > 0 ? "pos" : undefined}>{result > 0 ? "+ " : ""}{formatMoney(result, "ARS", true)}</strong></div>
      </div>
      {result !== t.netCents && <p class="muted" style={{ margin: "4px 0 0" }}>Incluye lo vencido de meses anteriores.</p>}
      {real !== null && (
        <p class="muted" style={{ margin: "8px 0 0" }}>
          {td ? `Al ${Number(td.day.slice(8))} de ${long(m)}, descontando la inflación:` : `${capital(long(m))} vs. ${long(addMonth(m, -1))}, ajustado por inflación:`}{" "}
          <strong>consumiste {(Math.abs(real) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}% {real > 0 ? "más" : "menos"}</strong>
          {td && ` que al ${Number(td.prevDay.slice(8))} de ${long(td.prevDay)}`}.
        </p>
      )}
      <SpendHelp />
      {(t.reintegrosCents > 0 || t.gastosCashCents !== t.gastosMyShareCents) && (
        <p class="muted" style={{ margin: "4px 0 0" }}>
          {t.reintegrosCents > 0 && <>Reintegros: {formatMoney(t.reintegrosCents, "ARS", true)}. </>}
          {t.gastosCashCents !== t.gastosMyShareCents && <>Sale en total, con la parte de otros: <span style={{ whiteSpace: "nowrap" }}>{formatMoney(t.gastosCashCents, "ARS", true)}</span>.</>}
        </p>
      )}
      {t.groups.length > 0 && <h3 style={{ margin: "18px 0 0", fontSize: "var(--fs-body)" }}>En qué consumiste</h3>}
      {block("Esenciales", essential)}
      {block("No esenciales", other)}
      {t.groups.length === 0 && <p class="muted">Sin gastos este mes.</p>}
    </section>
  );
}
