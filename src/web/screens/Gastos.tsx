// Gastos del mes: what you consumed (by purchase date) against last month and inflation, split by group, plus what you
// pay this month; a group opens its own movements.
import { useEffect, useState } from "preact/hooks";
import { addMonth } from "../../shared/dates";
import { formatMoney } from "../../shared/money";
import { api, errText, type GroupTotal, type Movement, type Summary } from "../api";
import { navigate } from "../router";
import { RealChip, RealTag, useRealView } from "../real";
import { MonthNav } from "../components/MonthNav";
import { Loading, Sk, SkFigure, SkList, SkTotals } from "../components/Skeleton";
import { Explain, SpendHelp } from "../components/SpendHelp";
import { LoadError } from "../components/LoadError";

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const long = (m: string) => MONTHS_LONG[Number(m.slice(5, 7)) - 1]!;
const pct = (bp: number) => `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
/** A figure's variation against the month before `month`. */
const change = (bp: number | null, month: string) => (bp === null ? "sin mes anterior" : `${pct(bp)} vs. ${long(addMonth(month, -1))}`);
export const share = (part: number, total: number) => `${total > 0 ? Math.round((part / total) * 100) : 0}%`;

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
  const k = s?.kpis;
  // Converted totals ("pesos de hoy"); percentages stay nominal vs nominal, which is what they compare.
  // The month in progress is compared up to the same day.
  const td = k?.toDate;
  const toDateLine = (verb: string, cents: number, bp: number | null) =>
    td && `Al ${Number(td.day.slice(8))} ${verb} ${formatMoney(v.c(cents, s!.month), "ARS", true).replace(/ /g, "\u00a0")} · ${
      bp === null ? `sin gastos al ${Number(td.prevDay.slice(8))} de ${long(td.prevDay)}` : `${pct(bp)} vs. el ${Number(td.prevDay.slice(8))} de ${long(td.prevDay)}`}`;
  const t = s && {
    ...s.summary,
    gastosMyShareCents: v.c(s.summary.gastosMyShareCents, s.month), gastosCashCents: v.c(s.summary.gastosCashCents, s.month),
    consumisteCents: v.c(s.summary.consumisteCents, s.month),
    groups: s.summary.groups.map((g) => ({ ...g, myShareCents: v.c(g.myShareCents, s.month), cashCents: v.c(g.cashCents, s.month) })),
  };

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/" class="eyebrow">← Inicio</a>
          <h1>Gastos</h1>
        </div>
      </div>
      <MonthNav month={cur} onChange={setMonth} />
      <RealChip />
      {error && <LoadError msg={error} />}

      {!s && !error && (
        <Loading>
          <section style={{ marginTop: 18 }}><SkFigure /><SkTotals n={2} /></section>
          <section class="card"><div class="day-head"><h2><Sk w={110} /></h2><span class="money"><Sk w={90} /></span></div><SkList n={3} /></section>
        </Loading>
      )}
      {s && k && t && (
        <>
          <section style={{ marginTop: 18 }}>
            <span class="eyebrow">Consumiste en {long(s.month)} <RealTag month={s.month} /></span>
            <strong class="figure">{formatMoney(t.consumisteCents, "ARS", true)}</strong>
            <span class="change">{td ? toDateLine("llevás", td.consumisteCents, k.consumoChangeBp) : change(k.consumoChangeBp, s.month)}</span>
            <div class="totals">
              <div>
                <span class="sub">Pagás en {long(s.month)}</span>
                <strong>{formatMoney(t.gastosMyShareCents, "ARS", true)}</strong>
                <span class="change">{td ? toDateLine("pagaste", td.gastoCents, k.gastoChangeBp) : change(k.gastoChangeBp, s.month)}</span>
              </div>
            </div>
            <SpendHelp />
            {k.consumoRealChangeBp !== null && (
              <Explain title="Descontando la inflación">
                Con la inflación del mes{k.cpi ? ` (${pct(k.cpi.pctBp).replace("+", "")}${k.cpi.kind === "rem" ? ", esperada" : ""})` : ""} consumiste{" "}
                <strong>{(Math.abs(k.consumoRealChangeBp) / 100).toLocaleString("es-AR", { maximumFractionDigits: 1 })}% {k.consumoRealChangeBp > 0 ? "más" : "menos"}</strong>{" "}
                que {td ? `al ${Number(td.prevDay.slice(8))} de ${long(td.prevDay)}` : "el mes anterior"}.
              </Explain>
            )}
          </section>

          <Block title="Esenciales" groups={t.groups.filter((g) => g.essential)} total={t.consumisteCents} month={s.month} open={open} setOpen={setOpen} />
          <Block title="No esenciales" groups={t.groups.filter((g) => !g.essential)} total={t.consumisteCents} month={s.month} open={open} setOpen={setOpen} />
          {t.groups.length === 0 && <p class="muted" style={{ marginTop: 24 }}>Sin gastos este mes.</p>}

          <p style={{ marginTop: 18 }}>
            <a href={`/movimientos?kind=gasto&month=${s.month}`} class="link" style={{ display: "inline-flex", alignItems: "center", paddingLeft: 0 }}>Todos los gastos de {long(s.month)} →</a>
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
        <span class="money">{formatMoney(sum, "ARS", true)} <span class="sub" style={{ display: "inline" }}>· {share(sum, total)}</span></span>
      </div>
      <ul class="list">
        {groups.map((g) => (
          <li key={g.groupId}>
            <button class="item bar-row" aria-expanded={open === g.groupId} onClick={() => setOpen(open === g.groupId ? null : g.groupId)}>
              <span class="grow">
                <span class="title">{g.name}</span>
              </span>
              <span class="money">
                {formatMoney(g.myShareCents, "ARS", true)} <span class="sub pct">{share(g.myShareCents, total)}</span>
              </span>
              <span class="bar" aria-hidden="true"><span style={{ width: share(g.myShareCents, total) }} /></span>
            </button>
            {open === g.groupId && <GroupRows groupId={g.groupId} month={month} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Same month rule as the groups: by purchase date ("Consumiste"). */
function GroupRows({ groupId, month }: { groupId: number; month: string }) {
  const [rows, setRows] = useState<Movement[] | null>(null);
  const v = useRealView();
  const [error, setError] = useState("");
  useEffect(() => void api<Movement[]>(`/movements?month=${month}&kind=gasto&groupId=${groupId}`).then(setRows, (e) => setError(errText(e))), [groupId, month]);
  if (error) return <LoadError msg={error} />;
  if (!rows) return <Loading><SkList n={2} variant="sublist" /></Loading>;
  if (rows.length === 0) return <p class="muted">Sin movimientos cargados (puede ser un gasto mensual todavía no confirmado).</p>;
  // Converted as differences of the running total, so rounding never makes the rows miss the group's total.
  let sum = 0;
  const shown = (m: Movement) => {
    const cents = m.myShareCents ?? m.amountCents;
    return m.currency === "ARS" ? -v.c(sum, month) + v.c((sum += cents), month) : cents;
  };
  return (
    <ul class="list sublist">
      {rows.map((m) => (
        <li key={m.id}>
          <button class="item" onClick={() => navigate(`/cargar/${m.id}`, m)}>
            <span class="grow">
              <span class="title">{m.conceptName ?? "—"}</span>
              <span class="sub">{m.accountName}{m.seriesKind === "cuotas" ? ` · cuota ${m.seriesIndex}/${m.seriesTotal}` : ""}{m.status === "previsto" ? " · previsto" : ""}</span>
            </span>
            <span class="money">{formatMoney(shown(m))}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
