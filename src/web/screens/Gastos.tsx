// Gastos del mes: "mi parte" against last month and inflation, split by group; a group opens its own movements.
import { useEffect, useState } from "preact/hooks";
import { addMonth } from "../../shared/dates";
import { formatMoney } from "../../shared/money";
import { api, errText, type GroupTotal, type Movement, type Summary } from "../api";
import { navigate } from "../router";
import { RealTag, RealToggle, useRealView } from "../real";
import { Loading, Sk, SkFigure, SkList, SkTotals } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const short = (m: string) => MONTHS[Number(m.slice(5)) - 1]!;
const long = (m: string) => MONTHS_LONG[Number(m.slice(5)) - 1]!;
const pct = (bp: number) => `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
const share = (part: number, total: number) => `${total > 0 ? Math.round((part / total) * 100) : 0}%`;

export function Gastos() {
  const [month, setMonth] = useState(new URLSearchParams(location.search).get("month"));
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const v = useRealView();

  useEffect(() => {
    let live = true;
    setOpen(null);
    api<Summary>(`/summary${month ? `?month=${month}` : ""}`).then(
      (r) => live && (setS(r), setError(""), history.replaceState(history.state, "", `/gastos?month=${r.month}`)),
      (e) => live && setError(errText(e)),
    );
    return () => void (live = false);
  }, [month]);

  const cur = s?.month ?? month;
  const shift = (n: number) => cur && setMonth(addMonth(cur, n));
  const k = s?.kpis;
  // Converted totals ("pesos de hoy"); percentages stay nominal vs nominal, which is what they compare.
  const t = s && {
    ...s.summary,
    gastosMyShareCents: v.c(s.summary.gastosMyShareCents, s.month), gastosCashCents: v.c(s.summary.gastosCashCents, s.month),
    groups: s.summary.groups.map((g) => ({ ...g, myShareCents: v.c(g.myShareCents, s.month), cashCents: v.c(g.cashCents, s.month) })),
  };

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/" class="eyebrow">← Inicio</a>
          <h1>Gastos</h1>
        </div>
        <div style={{ display: "flex", alignItems: "center" }}>
          <button class="icon-btn" aria-label="Mes anterior" onClick={() => shift(-1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6" /></svg>
          </button>
          <span class="month-label" aria-live="polite">{cur ? `${short(cur)} ${cur.slice(0, 4)}` : ""}</span>
          <button class="icon-btn" aria-label="Mes siguiente" onClick={() => shift(1)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </div>
      </div>
      {error && <LoadError msg={error} />}
      <RealToggle />

      {!s && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}><SkFigure /><SkTotals n={2} /></section>
          <section class="card"><div class="day-head"><h2><Sk w={110} /></h2><span class="money"><Sk w={90} /></span></div><SkList n={3} /></section>
        </Loading>
      )}
      {s && k && t && (
        <>
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">Mi parte en {long(s.month)} <RealTag month={s.month} /></span>
            <strong class="figure">{formatMoney(v.c(k.gastoCents, s.month))}</strong>
            <div class="totals">
              <div>
                <span class="sub">Vs. {long(addMonth(s.month, -1))}</span>
                <strong class={k.gastoChangeBp !== null && k.gastoChangeBp > 0 ? "neg" : "pos"}>{k.gastoChangeBp === null ? "—" : pct(k.gastoChangeBp)}</strong>
              </div>
              <div>
                <span class="sub">Inflación del mes{k.cpi?.kind === "rem" ? " (esperada)" : ""}</span>
                <strong>{k.cpi ? pct(k.cpi.pctBp).replace("+", "") : "—"}</strong>
              </div>
            </div>
            {k.gastoRealChangeBp !== null && (
              <p class="muted" style={{ margin: "8px 0 0" }}>
                Ajustado por inflación gastaste{" "}
                <strong class={k.gastoRealChangeBp > 0 ? "neg" : "pos"}>{(Math.abs(k.gastoRealChangeBp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}% {k.gastoRealChangeBp > 0 ? "más" : "menos"}</strong>{" "}
                que el mes anterior.
              </p>
            )}
            {t.gastosCashCents !== t.gastosMyShareCents && (
              <p class="muted" style={{ margin: "8px 0 0" }}>Pagado en total (incluye la parte de otros): <span class="num">{formatMoney(t.gastosCashCents)}</span></p>
            )}
          </section>

          <Block title="Esenciales" groups={t.groups.filter((g) => g.essential)} total={t.gastosMyShareCents} month={s.month} open={open} setOpen={setOpen} />
          <Block title="No esenciales" groups={t.groups.filter((g) => !g.essential)} total={t.gastosMyShareCents} month={s.month} open={open} setOpen={setOpen} />
          {t.groups.length === 0 && <p class="muted" style={{ marginTop: 24 }}>Sin gastos este mes.</p>}

          <p style={{ marginTop: 18 }}>
            <a href={`/movimientos?kind=gasto&month=${s.month}`} class="link" style={{ paddingLeft: 0 }}>Todos los gastos de {long(s.month)} →</a>
          </p>
        </>
      )}
    </main>
  );
}

function Block({ title, groups, total, month, open, setOpen }: {
  title: string; groups: GroupTotal[]; total: number; month: string; open: number | null; setOpen: (id: number | null) => void;
}) {
  if (groups.length === 0) return null;
  const sum = groups.reduce((a, g) => a + g.myShareCents, 0);
  return (
    <section class="card">
      <div class="day-head">
        <h2>{title}</h2>
        <span class="money">{formatMoney(sum)} <span class="sub" style={{ display: "inline" }}>· {share(sum, total)}</span></span>
      </div>
      <ul class="list">
        {groups.map((g) => (
          <li key={g.groupId}>
            <button class="item" aria-expanded={open === g.groupId} onClick={() => setOpen(open === g.groupId ? null : g.groupId)}>
              <span class="grow">
                <span class="title">{g.name}</span>
                <span class="bar" aria-hidden="true" style={{ display: "block", marginTop: 6 }}><span style={{ width: share(g.myShareCents, total) }} /></span>
              </span>
              <span class="money">
                <span style={{ display: "block" }}>{formatMoney(g.myShareCents)}</span>
                <span class="sub">{share(g.myShareCents, total)}</span>
              </span>
            </button>
            {open === g.groupId && <GroupRows groupId={g.groupId} month={month} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Same month rule as the summary: by cash date, so card purchases show in the month they are paid. */
function GroupRows({ groupId, month }: { groupId: number; month: string }) {
  const [rows, setRows] = useState<Movement[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void api<Movement[]>(`/movements?month=${month}&kind=gasto&groupId=${groupId}&by=cash`).then(setRows, (e) => setError(errText(e))), [groupId, month]);
  if (error) return <LoadError msg={error} />;
  if (!rows) return <Loading><SkList n={2} style={{ borderTop: 0 }} /></Loading>;
  if (rows.length === 0) return <p class="muted">Sin movimientos cargados (puede ser un gasto mensual todavía no confirmado).</p>;
  return (
    <ul class="list sublist">
      {rows.map((m) => (
        <li key={m.id}>
          <button class="item" onClick={() => navigate(`/cargar/${m.id}`, m)}>
            <span class="grow">
              <span class="title">{m.conceptName ?? "—"}</span>
              <span class="sub">{m.accountName}{m.seriesKind === "cuotas" ? ` · cuota ${m.seriesIndex}/${m.seriesTotal}` : ""}{m.status === "previsto" ? " · previsto" : ""}</span>
            </span>
            <span class="money">{formatMoney(m.myShareCents ?? m.amountCents)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
