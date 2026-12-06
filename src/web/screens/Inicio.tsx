// Inicio: KPI carousel, today's patrimonio, the month summary by group and the 12-month projection (nominal, per month).
import { useEffect, useState } from "preact/hooks";
import { addMonth } from "../../shared/dates";
import { compactMoney, formatMoney } from "../../shared/money";
import { api, errText, type Projection, type Summary } from "../api";
import { navigate } from "../router";
import { WARP_CAROUSEL_CARDS, WarpCarousel, type WarpCard } from "../components/WarpCarousel";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const short = (m: string) => MONTHS[Number(m.slice(5)) - 1]!;
const long = (m: string) => MONTHS_LONG[Number(m.slice(5)) - 1]!;
const pct = (bp: number) => `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;

// Remembered across screens, like Movimientos' filters.
let lastMonth: string | null = null;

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

interface Kpi { title: string; cents: number; footer: string }

function kpis(s: Summary): Kpi[] {
  const k = s.kpis, m = s.month;
  const vsPrev = k.gastoChangeBp === null ? "sin mes anterior" : `${pct(k.gastoChangeBp)} vs ${short(addMonth(m, -1))}`;
  const vsCpi = k.cpi ? ` · IPC ${pct(k.cpi.pctBp).replace("+", "")}${k.cpi.kind === "rem" ? " (esperado)" : ""}` : "";
  return [
    { title: "Disponible\nhoy", cents: k.disponibleCents, footer: "En bancos y billeteras" },
    { title: `Gasto de\n${long(m)}`, cents: k.gastoCents, footer: `Mi parte · ${vsPrev}${vsCpi}` },
    { title: `Ingresos de\n${long(m)}`, cents: k.ingresosCents, footer: "Sin reintegros; el sueldo cuenta el mes que paga" },
    { title: `Te queda en\n${long(m)}`, cents: k.finDeMes.cents, footer: k.finDeMes.kind === "real" ? "Lo que entró menos lo que salió" : "Proyectado, con lo previsto" },
    { title: "Invertido", cents: k.invertidoCents, footer: "Brokers e inversiones" },
    { title: "Prestado", cents: k.prestadoCents, footer: "A terceros" },
  ];
}

export function Inicio({ onLogout }: { onLogout: () => void }) {
  const [month, setMonth] = useState<string | null>(lastMonth);
  const [data, setData] = useState<Summary | null>(null);
  const [proj, setProj] = useState<Projection | null>(null);
  const [error, setError] = useState("");
  const reduced = useReducedMotion();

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

  async function logout() {
    await api("/logout", { method: "POST" }).catch(() => {});
    onLogout();
    navigate("/");
  }

  const cur = data?.month ?? month;
  const shift = (n: number) => cur && setMonth(addMonth(cur, n));
  const list = data ? kpis(data) : [];

  return (
    <main class="screen">
      <div class="top">
        <h1>Inicio</h1>
        <div style={{ display: "flex", alignItems: "center" }}>
          <button class="icon-btn" aria-label="Mes anterior" onClick={() => shift(-1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6" /></svg>
          </button>
          <span class="month-label" aria-live="polite">
            {cur ? `${short(cur)} ${cur.slice(0, 4)}` : ""}
          </span>
          <button class="icon-btn" aria-label="Mes siguiente" onClick={() => shift(1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6" /></svg>
          </button>
          <button class="link" onClick={logout}>Salir</button>
        </div>
      </div>
      {error && <p class="error" role="alert">{error}</p>}

      {data && (reduced ? <KpiList items={list} /> : <Carousel items={list} />)}
      {data && <Patrimonio s={data} />}
      {data && <MonthSummary s={data} />}
      {proj && <ProjectionChart p={proj} />}
    </main>
  );
}

/**
 * The 21st.dev warp carousel as the screen's hero: no autoplay, our KPIs on its four mesh palettes. The stage is
 * 176% of the column wide and cropped to it, so the front card is large and the side cards (resting about 181 stage
 * units out) just peek in from the edges.
 */
function Carousel({ items }: { items: Kpi[] }) {
  const cards: WarpCard[] = items.map((k, i) => {
    const look = WARP_CAROUSEL_CARDS[i % WARP_CAROUSEL_CARDS.length]!;
    const { value, unit } = compactMoney(k.cents);
    return { ...look, title: k.title, value, unit, footer: k.footer, detail: "none", labels: undefined };
  });
  return (
    <div class="hero">
      <WarpCarousel
        cards={cards}
        autoplay={false}
        background="#03060f"
        font={'"Space Grotesk", ui-sans-serif, system-ui, sans-serif'}
        ariaLabel="Indicadores del mes. Deslizá o usá las flechas para ver más."
        style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: "176%", height: "100%", minHeight: 0, aspectRatio: "auto" }}
      />
    </div>
  );
}

/** Reduced motion: the same numbers as a plain grid. */
function KpiList({ items }: { items: Kpi[] }) {
  return (
    <ul class="kpis" aria-label="Indicadores del mes">
      {items.map((k) => (
        <li key={k.title}>
          <span class="sub">{k.title.replace("\n", " ")}</span>
          <strong class={k.cents < 0 ? "neg" : undefined}>{formatMoney(k.cents)}</strong>
          <span class="sub">{k.footer}</span>
        </li>
      ))}
    </ul>
  );
}

function Patrimonio({ s }: { s: Summary }) {
  const k = s.kpis;
  const total = k.disponibleCents + k.invertidoCents + k.prestadoCents;
  const real = k.gastoRealChangeBp;
  return (
    <section class="card">
      <h2>Tu patrimonio hoy</h2>
      <strong class={`figure ${total < 0 ? "neg" : ""}`}>{formatMoney(total)}</strong>
      <ul class="bars" style={{ marginTop: 8 }}>
        {([["Disponible", k.disponibleCents], ["Invertido", k.invertidoCents], ["Prestado", k.prestadoCents]] as const).map(([name, cents]) => (
          <li key={name}>
            <span class="title">{name}</span>
            <span class={`money ${cents < 0 ? "neg" : ""}`}>{formatMoney(cents)}</span>
          </li>
        ))}
      </ul>
      {real !== null && (
        <p class="muted" style={{ marginBottom: 0 }}>
          {capital(long(s.month))} vs. {long(addMonth(s.month, -1))}, ajustado por inflación:{" "}
          <strong class={real > 0 ? "neg" : "pos"}>gastaste {(Math.abs(real) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}% {real > 0 ? "más" : "menos"}</strong>.
        </p>
      )}
    </section>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function MonthSummary({ s }: { s: Summary }) {
  const t = s.summary;
  const essential = t.groups.filter((g) => g.essential);
  const other = t.groups.filter((g) => !g.essential);
  const max = Math.max(1, ...t.groups.map((g) => g.myShareCents));
  const block = (title: string, gs: typeof t.groups) =>
    gs.length > 0 && (
      <>
        <h3 class="sub" style={{ margin: "14px 0 4px", fontWeight: 600 }}>{title}</h3>
        <ul class="bars">
          {gs.map((g) => (
            <li key={g.groupId}>
              <span class="title">{g.name}</span>
              <span class="money">{formatMoney(g.myShareCents)}</span>
              <span class="bar" aria-hidden="true"><span style={{ width: `${(g.myShareCents / max) * 100}%` }} /></span>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <section class="card">
      <h2>Resumen de {long(s.month)}</h2>
      <div class="totals">
        <div><span class="sub">Ingresos</span><strong class="pos">{formatMoney(t.ingresosCents)}</strong></div>
        <div><span class="sub">Gastos (mi parte)</span><strong>{formatMoney(t.gastosMyShareCents)}</strong></div>
        <div><span class="sub">Reintegros</span><strong>{formatMoney(t.reintegrosCents)}</strong></div>
        <div><span class="sub">Resultado</span><strong class={t.netCents < 0 ? "neg" : "pos"}>{formatMoney(t.netCents)}</strong></div>
      </div>
      {t.gastosCashCents !== t.gastosMyShareCents && (
        <p class="muted" style={{ margin: "8px 0 0" }}>Pagado en total (incluye la parte de otros): {formatMoney(t.gastosCashCents)}</p>
      )}
      {block("Esenciales", essential)}
      {block("No esenciales", other)}
      {t.groups.length === 0 && <p class="muted">Sin gastos este mes.</p>}
    </section>
  );
}

/** 12 bars of each month's own net (what is left that month, not carried over); months below zero in coral. */
function ProjectionChart({ p }: { p: Projection }) {
  const W = 360, H = 160, top = 10, bottom = 22;
  const months = p.months ?? [];
  const vals = months.map((m) => m.netCents);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (H - top - bottom);
  const bw = W / Math.max(1, months.length);
  const firstNeg = months.find((m) => m.netCents < 0);
  return (
    <section class="card">
      <h2>Proyección a 12 meses</h2>
      <p class="muted" style={{ marginTop: 0 }}>
        Lo que te queda cada mes por separado: entra menos sale, con las tarjetas que vencen ese mes. En pesos de hoy, sin inflación.{" "}
        {firstNeg ? <strong class="neg">En {long(firstNeg.month)} {firstNeg.month.slice(0, 4)} sale más de lo que entra.</strong> : "Ningún mes da negativo."}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Gráfico de barras: lo que queda cada mes">
        <defs>
          <linearGradient id="barpos" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="#8cf6ff" />
            <stop offset="1" stop-color="#12b0e8" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
        {months.map((m, i) => {
          const v = m.netCents, y0 = y(0), y1 = y(v);
          return (
            <g key={m.month}>
              <rect x={i * bw + bw * 0.2} width={bw * 0.6} y={Math.min(y0, y1)} height={Math.max(1, Math.abs(y1 - y0))} rx="2" fill={v < 0 ? "var(--neg)" : "url(#barpos)"} />
              <text x={i * bw + bw / 2} y={H - 6} text-anchor="middle" font-size="10" style={{ fontFamily: "var(--font-num)" }} fill="var(--muted)">{short(m.month)}</text>
            </g>
          );
        })}
      </svg>
      <details>
        <summary class="sub">Ver los números</summary>
        <ul class="bars" style={{ marginTop: 8 }}>
          {months.map((m) => (
            <li key={m.month}>
              <span class="title">{short(m.month)} {m.month.slice(0, 4)}</span>
              <span class={`money ${m.netCents < 0 ? "neg" : ""}`}>{formatMoney(m.netCents)}</span>
              <span class="sub num" style={{ gridColumn: "1 / -1" }}>
                entra {formatMoney(m.ingresosCents)} · sale {formatMoney(m.egresosCents)}{m.cardDuesCents ? ` (tarjetas ${formatMoney(m.cardDuesCents)})` : ""}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
