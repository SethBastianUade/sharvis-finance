// Proyección: each of the next 12 months on its own (what is left that month, not carried over), with the numbers behind it.
import { useEffect, useState } from "preact/hooks";
import { formatMoney } from "../../shared/money";
import { api, errText, type Projection, type Runway } from "../api";
import { coverageText, runsOutText } from "./Cobertura";
import { convProjection, RealTag, RealToggle, useRealView } from "../real";
import { Loading, Sk, SkChart, SkList } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const short = (m: string) => MONTHS[Number(m.slice(5)) - 1]!;
const long = (m: string) => MONTHS_LONG[Number(m.slice(5)) - 1]!;

const ADJUSTED = { gastos: "Los gastos recurrentes", ingresos: "Los ingresos recurrentes", ambos: "Los gastos e ingresos recurrentes" } as const;

/** Small tag next to a number that inflation changed; "sin dato" when a month in between had no figure. */
export const InflTag = ({ missing }: { missing?: boolean }) => <span class="badge infl">{missing ? "ajustado · sin dato" : "ajustado por inflación"}</span>;

/** 12 bars of each month's own net; months below zero in coral. Tapping a bar picks that month when onPick is given. */
export function ProjectionChart({ p, picked, onPick, real }: { p: Projection; picked?: string | null; onPick?: (month: string) => void; real?: boolean }) {
  const W = 360, H = 164, top = 10, bottom = 26;
  const months = p.months ?? [];
  const vals = months.map((m) => m.netCents);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (H - top - bottom);
  const bw = W / Math.max(1, months.length);
  const firstNeg = months.find((m) => m.netCents < 0);
  return (
    <>
      <p class="muted" style={{ marginTop: 0 }}>
        Lo que te queda cada mes por separado: entra menos sale, con las tarjetas que vencen ese mes.{" "}
        {p.inflationAdjust && p.inflationAdjust !== "none" ? `${ADJUSTED[p.inflationAdjust]} ajustados por inflación.` : "Sin ajustar los recurrentes por inflación."}{" "}
        {real ? "En pesos de hoy." : "En pesos nominales."}{" "}
        {firstNeg ? <strong class="neg">En {long(firstNeg.month)} {firstNeg.month.slice(0, 4)} sale más de lo que entra.</strong> : "Ningún mes da negativo."}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Gráfico de barras: lo que queda cada mes">
        <defs>
          <linearGradient id="barpos" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="#a9bde6" />
            <stop offset="1" stop-color="#2c4a9e" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
        {months.map((m, i) => {
          const v = m.netCents, y0 = y(0), y1 = y(v);
          const dim = picked && picked !== m.month;
          return (
            <g key={m.month} onClick={onPick && (() => onPick(m.month))} style={onPick ? { cursor: "pointer" } : undefined} opacity={dim ? 0.4 : 1}>
              <rect x={i * bw} width={bw} y={top} height={H - top} fill="transparent" />
              <rect x={i * bw + bw * 0.2} width={bw * 0.6} y={Math.min(y0, y1)} height={Math.max(1, Math.abs(y1 - y0))} rx="2" fill={v < 0 ? "var(--neg)" : "url(#barpos)"} />
              <text x={i * bw + bw / 2} y={H - 7} text-anchor="middle" font-size="13" style={{ fontFamily: "var(--font-num)" }} fill="var(--muted)">{short(m.month)}</text>
            </g>
          );
        })}
      </svg>
    </>
  );
}

export function Proyeccion() {
  const v = useRealView();
  const [raw, setP] = useState<Projection | null>(null);
  const p = raw && convProjection(raw, v.c);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(new URLSearchParams(location.search).get("month"));
  const [r, setR] = useState<Runway | null>(null);
  useEffect(() => void api<Projection>("/projection?months=12").then(setP, (e) => setError(errText(e))), []);
  useEffect(() => void api<Runway>("/runway").then(setR, () => {}), []);

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/" class="eyebrow">← Inicio</a>
          <h1>Proyección</h1>
        </div>
      </div>
      <RealToggle />
      {error && <LoadError msg={error} />}
      {!p && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}><SkChart /><p class="muted" style={{ margin: "8px 0 0" }}><Sk w="100%" /> <Sk w="60%" /></p></section>
          <SkList n={6} style={{ marginTop: 18 }} />
        </Loading>
      )}
      {p && (
        <>
          <section style={{ marginTop: 18 }}>
            <RealTag months={p.months.map((m) => m.month)} />
            <ProjectionChart p={p} real={v.on} picked={open} onPick={(m) => setOpen((o) => (o === m ? null : m))} />
            {r && (
              <p class="muted" style={{ margin: "8px 0 0" }}>
                Con lo que cobrás y tus gastos esenciales te alcanza hasta <strong>{runsOutText(r)}</strong>; sin cobrar, {coverageText(r)}.{" "}
                <a href="/cobertura" class="link" style={{ padding: 0 }}>Cobertura →</a>
              </p>
            )}
          </section>
          <ul class="list" style={{ marginTop: 18 }}>
            {p.months.map((m) => {
              const isOpen = open === m.month;
              return (
                <li key={m.month}>
                  <button class="item" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : m.month)}>
                    <span class="grow">
                      <span class="title">{long(m.month)} {m.month.slice(0, 4)}</span>
                      {m.inflationDeltaCents !== 0 && <InflTag missing={m.inflationMissing} />}
                    </span>
                    <span class={`money ${m.netCents < 0 ? "neg" : ""}`} style={{ fontSize: "var(--fs-stat)" }}>{formatMoney(m.netCents)}</span>
                  </button>
                  {isOpen && (
                    <div class="totals" style={{ marginTop: 0, marginBottom: 12 }}>
                      <div><span class="sub">Entra</span><strong class="pos">{formatMoney(m.ingresosCents)}</strong></div>
                      <div><span class="sub">Sale</span><strong>{formatMoney(m.egresosCents)}</strong></div>
                      <div><span class="sub">De eso, tarjetas</span><strong class="debt">{formatMoney(m.cardDuesCents)}</strong></div>
                      <div><span class="sub">Te queda</span><strong class={m.netCents < 0 ? "neg" : "pos"}>{formatMoney(m.netCents)}</strong></div>
                      {m.inflationDeltaCents !== 0 && (
                        <div><span class="sub">Sin ajustar</span><strong>{formatMoney(m.netCents - m.inflationDeltaCents)}</strong></div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </main>
  );
}
