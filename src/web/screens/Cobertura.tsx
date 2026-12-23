// Cobertura: "te alcanza" with planned income (scenario A, month by month) and without any income (scenario B).
import { useEffect, useState } from "preact/hooks";
import { formatMoney } from "../../shared/money";
import { api, errText, type Runway } from "../api";
import { Loading, Sk, SkExplain, SkFigure } from "../components/Skeleton";
import { Explain } from "../components/SpendHelp";
import { LoadError } from "../components/LoadError";

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const long = (m: string) => `${MONTHS_LONG[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const day = (d: string) => `${Number(d.slice(8))} de ${long(d)}`;
const oneDec = (n: number) => n.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** The label that goes with runsOutText: "hasta" a month, "para" a number of months. */
export const runsOutLabel = (r: Runway) => (r.runsOutMonth ? "Te alcanza hasta" : "Te alcanza para");
/** Scenario A as words: the month the money runs out, or that it lasts the whole horizon. */
export const runsOutText = (r: Runway) => (r.runsOutMonth ? long(r.runsOutMonth) : `más de ${r.months.length} meses`);
/** Scenario B as words. */
export const coverageText = (r: Runway) => (r.coverageMonths === null ? "sin límite" : `${oneDec(r.coverageMonths)} meses`);

export function Cobertura() {
  const [r, setR] = useState<Runway | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void api<Runway>("/runway").then(setR, (e) => setError(errText(e))), []);

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/" class="eyebrow">← Inicio</a>
          <h1>Cobertura</h1>
        </div>
      </div>
      {error && <LoadError msg={error} />}
      {!r && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}>
            <SkFigure />
            <p class="muted" style={{ margin: "4px 0 0" }}><Sk w="85%" /></p>
            <SkExplain />
          </section>
          <section class="card"><h2><Sk w="45%" /></h2><strong class="figure"><Sk w="40%" /></strong><p class="muted" style={{ margin: "8px 0 0" }}><Sk w="100%" /> <Sk w="50%" /></p></section>
        </Loading>
      )}
      {r && (
        <>
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">{runsOutLabel(r)}</span>
            <strong class={`figure ${r.runsOutMonth ? "neg" : ""}`}>{runsOutText(r)}</strong>
            <p class="muted" style={{ margin: "4px 0 0" }}>Con lo que cobrás y tu gasto esencial.</p>
            <Explain>
              Arranca de tu Disponible hoy (<span class="num">{formatMoney(r.disponibleCents, "ARS", true)}</span>), suma cada mes los ingresos previstos
              {r.inflationAdjust === "ingresos" || r.inflationAdjust === "ambos" ? " (ajustados por inflación, según Ajustes)" : ""} y resta tu nivel de gasto
              esencial y las cuotas de tarjeta ya comprometidas de compras no esenciales. Las cuotas de esenciales ya están dentro del nivel. Se cuenta por mes:
              el mes actual pesa entero.
            </Explain>
          </section>

          <section class="card">
            <h2>Si dejaras de cobrar</h2>
            <strong class="figure">{coverageText(r)}</strong>
            <p class="muted" style={{ margin: "8px 0 0" }}>
              {r.coverageMonths === null
                ? "No tenés gastos esenciales en los últimos meses cerrados, así que tu Disponible hoy no se consume."
                : <>Te cubre hasta el <strong>{day(r.coverageDate!)}</strong>, sin ingresos ni cuotas.</>}
            </p>
          </section>

          <section class="card">
            <h2>Nivel esencial</h2>
            <strong class="figure">{formatMoney(r.levelCents, "ARS", true)}<span class="sub" style={{ display: "inline" }}> / mes</span></strong>
            <Explain title="¿De dónde sale?">
              Promedio de lo pagado en grupos esenciales en {r.closedMonths.map(long).join(", ")}, por fecha de pago (las compras con tarjeta cuentan en su grupo, el mes
              en que vence el resumen) y por el total pagado.
            </Explain>
          </section>

          <section class="card">
            <h2>Mes a mes, con lo que cobrás</h2>
            <ul class="list">
              {r.months.map((m) => (
                <li key={m.month}>
                  <div class="item" style={{ cursor: "default" }}>
                    <span class="grow">
                      <span class="title">{long(m.month)}</span>
                      <span class="sub">
                        <span class="num" style={{ whiteSpace: "nowrap" }}>+{formatMoney(m.ingresosCents, "ARS", true)}</span> · <span class="num" style={{ whiteSpace: "nowrap" }}>−{formatMoney(m.essentialCents + m.cuotasCents, "ARS", true)}</span>
                        {m.cuotasCents > 0 ? " con cuotas" : ""}
                      </span>
                    </span>
                    <span class={`money ${m.balanceCents < 0 ? "neg" : ""}`}>{formatMoney(m.balanceCents, "ARS", true)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
