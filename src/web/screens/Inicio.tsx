// Inicio: KPI carousel, today's patrimonio, the month summary by group and the 12-month projection (nominal, per month).
import { useEffect, useRef, useState } from "preact/hooks";
import { addMonth } from "../../shared/dates";
import { formatMoney } from "../../shared/money";
import { api, errText, type Projection, type Runway, type Summary } from "../api";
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
import { dismissed, FirstSteps } from "../components/FirstSteps";
import { showFirstSteps } from "../../shared/onboarding";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const short = (m: string) => MONTHS[Number(m.slice(5)) - 1]!;
const long = (m: string) => MONTHS_LONG[Number(m.slice(5)) - 1]!;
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
interface Kpi { title: string; cents: number; footer: string; to: string; signed?: boolean; big?: { value: string; unit: string; text: string } }

function kpis(s: Summary, r: Runway | null, c: (cents: number, month: string) => number, real: boolean): Kpi[] {
  const k = s.kpis, m = s.month;
  const tag = real ? " · en pesos de hoy" : "";
  const vsPrev = k.gastoChangeBp === null ? "sin mes anterior" : `${pct(k.gastoChangeBp)} vs ${short(addMonth(m, -1))}`;
  const vsCpi = k.cpi ? ` · IPC ${pct(k.cpi.pctBp).replace("+", "")}${k.cpi.kind === "rem" ? " (esperado)" : ""}` : "";
  const runway: Kpi[] = r
    ? [{
        title: runsOutLabel(r).replace("alcanza ", "alcanza\n"), cents: 0, footer: `Sin cobrar: ${coverageText(r)}`, to: "/cobertura",
        big: r.runsOutMonth
          ? { value: short(r.runsOutMonth), unit: r.runsOutMonth.slice(0, 4), text: runsOutText(r) }
          : { value: `+${r.months.length}`, unit: "meses", text: runsOutText(r) },
      }]
    : [];
  return [
    { title: "Disponible\nhoy", cents: k.disponibleCents, footer: "En bancos y billeteras", to: "/cuentas" },
    { title: `Pagás en\n${long(m)}`, cents: c(k.gastoCents, m), footer: `Tu parte · ${vsPrev}${vsCpi}${tag}`, to: `/gastos?month=${m}` },
    { title: `Ingresos de\n${long(m)}`, cents: c(k.ingresosCents, m), footer: "Sin reintegros; el sueldo cuenta el mes que paga" + tag, to: `/movimientos?kind=ingreso&month=${m}` },
    { title: `Resultado de\n${long(m)}`, cents: c(k.finDeMes.cents, m), signed: true, footer: (k.finDeMes.kind === "real" ? "Lo que entró menos lo que salió" : "Proyectado, con lo previsto") + (k.adjusted ? " · ajustado por inflación" : "") + tag, to: `/proyeccion?month=${m}` },
    ...runway,
    { title: "Invertido", cents: k.invertidoCents, footer: "Al precio de hoy, con el efectivo del broker", to: "/inversiones" },
    { title: "Prestado", cents: k.prestadoCents, footer: "A terceros", to: "/cuentas?bucket=prestado" },
  ];
}

export function Inicio({ userId }: { userId: number }) {
  const [month, setMonth] = useState<string | null>(lastMonth);
  const [skipped, setSkipped] = useState(() => dismissed(userId));
  const [data, setData] = useState<Summary | null>(null);
  const [proj, setProj] = useState<Projection | null>(null);
  const [runway, setRunway] = useState<Runway | null>(null);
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

  const list = data ? kpis(data, runway, v.c, v.on) : [];
  // A brand-new user gets the first steps instead of a carousel of zeros.
  if (data && showFirstSteps(data.started, skipped)) {
    return (
      <main class="screen">
        <div class="top"><h1>Inicio</h1></div>
        <FirstSteps userId={userId} onSkip={() => setSkipped(true)} />
      </main>
    );
  }

  return (
    <main class="screen home">
      <h1 class="sr-only">Inicio</h1>
      <RealChip />
      {error && <LoadError msg={error} />}

      {!data && !error && (
        <Loading>
          {reduced ? (
            <ul class="kpis">{[0, 1, 2, 3].map((i) => <li key={i}><span class="sub"><Sk w="60%" /></span><strong><Sk w="75%" /></strong><span class="sub"><Sk w="45%" /></span></li>)}</ul>
          ) : (
            <div class="hero"><div class="sk sk-box hero-sk" /></div>
          )}
          <section class="card"><h2><Sk w="45%" /></h2><strong class="figure"><Sk w="60%" /></strong><SkBars n={3} /></section>
          <section class="card"><h2><Sk w="55%" /></h2><SkTotals n={4} /></section>
        </Loading>
      )}
      {data && (reduced ? <KpiList items={list} /> : <Carousel items={list} />)}
      {data && <Patrimonio s={data} />}
      {data && <MonthSummary s={data} onMonth={setMonth} />}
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
    </main>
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
      <a href={front.to} class="hero-cta" aria-label={`Ver ${front.title.replace("\n", " ")}`}>Ver <span aria-hidden="true">→</span></a>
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

function Patrimonio({ s }: { s: Summary }) {
  const k = s.kpis;
  const total = k.disponibleCents + k.invertidoCents + k.prestadoCents;
  const real = k.consumoRealChangeBp;
  return (
    <section class="card">
      <h2>Tu patrimonio hoy</h2>
      <strong class={`figure ${total < 0 ? "neg" : ""}`}>{formatMoney(total, "ARS", true)}</strong>
      <ul class="bars" style={{ marginTop: 8 }}>
        {([["Disponible hoy", k.disponibleCents], ["Invertido", k.invertidoCents], ["Prestado", k.prestadoCents]] as const).map(([name, cents]) => (
          <li key={name}>
            <span class="title">{name}</span>
            <span class={`money ${cents < 0 ? "neg" : ""}`}>{formatMoney(cents, "ARS", true)}</span>
          </li>
        ))}
      </ul>
      {real !== null && (
        <p class="muted" style={{ marginBottom: 0 }}>
          {capital(long(s.month))} vs. {long(addMonth(s.month, -1))}, ajustado por inflación:{" "}
          <strong>consumiste {(Math.abs(real) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}% {real > 0 ? "más" : "menos"}</strong>.
        </p>
      )}
    </section>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function MonthSummary({ s, onMonth }: { s: Summary; onMonth: (m: string) => void }) {
  const { c } = useRealView();
  const m = s.month;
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
      <SpendHelp />
      {(t.reintegrosCents > 0 || t.gastosCashCents !== t.gastosMyShareCents) && (
        <p class="muted" style={{ margin: "4px 0 0" }}>
          {t.reintegrosCents > 0 && <>Reintegros: {formatMoney(t.reintegrosCents, "ARS", true)}. </>}
          {t.gastosCashCents !== t.gastosMyShareCents && <>Sale en total, con la parte de otros: {formatMoney(t.gastosCashCents, "ARS", true)}.</>}
        </p>
      )}
      {t.groups.length > 0 && <h3 style={{ margin: "18px 0 0", fontSize: "var(--fs-body)" }}>En qué consumiste</h3>}
      {block("Esenciales", essential)}
      {block("No esenciales", other)}
      {t.groups.length === 0 && <p class="muted">Sin gastos este mes.</p>}
    </section>
  );
}
