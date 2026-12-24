// A card's current statement (and the next one) at the top of its detail, with "Pagar resumen" using Agenda's sheet.
import { useEffect, useState } from "preact/hooks";
import { cardStatements, currentAndNext, type StatementStatus } from "../../shared/agenda";
import { addMonth, monthRange, todayAR } from "../../shared/dates";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account, type Due, type Line, type Statement } from "../api";
import { Loading, Sk } from "./Skeleton";
import { LoadError } from "./LoadError";
import { StatementSheet } from "./StatementSheet";
import { Sheet } from "./Sheet";
import { shortDate, StatementRow } from "./StatementRow";

function statusText(status: StatementStatus, closing: string | null, due: string) {
  if (status === "pagado") return `Pagado ✓ · vence ${shortDate(due)}`;
  if (status === "abierto") return closing ? `Abierto · cierra ${shortDate(closing)} · vence ${shortDate(due)}` : `Abierto · vence ${shortDate(due)}`;
  if (status === "vencido") return `Vencido · venció ${shortDate(due)}`;
  return `Cerrado · vence ${shortDate(due)}`;
}

export function CardStatement({ card, accounts, onPaid }: { card: Account; accounts: Account[]; onPaid: () => void }) {
  const [data, setData] = useState<{ due: Due; dates: Statement[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Line | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    // Through the end of month + 2, so the statement after the next one due is in the list too.
    const now = todayAR().slice(0, 7);
    Promise.all([
      api<Due>(`/agenda/due?until=${monthRange(addMonth(now, 2)).to}`),
      api<Statement[]>(`/accounts/${card.id}/statements?from=${addMonth(now, -1)}&count=4`),
    ]).then(([due, dates]) => (setData({ due, dates }), setError("")), (e) => setError(errText(e)));
  }, [card.id, version]);

  if (error) return <LoadError msg={error} />;
  if (!data) {
    return (
      <Loading>
        <section class="card">
          <div class="day-head"><h2><Sk w={140} /></h2><span class="money"><Sk w={90} /></span></div>
          <p class="muted" style={{ margin: "4px 0 0" }}><Sk w="70%" /></p>
          <span class="btn block" style={{ visibility: "hidden" }}>Pagar resumen</span>
        </section>
      </Loading>
    );
  }

  const { due, dates } = data;
  const lines = [...due.overdue, ...due.days.flatMap((d) => d.lines)];
  const list = cardStatements(lines, card.id, due.today, new Map(dates.map((s) => [s.dueDate, s.closingDate])));
  const [cur, next] = currentAndNext(list, due.today);
  if (!cur) return null;
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const total = (l: Line) => l.totalCents ?? Math.abs(l.effectCents);
  const payable = cur.status === "cerrado" || cur.status === "vencido";
  const owed = cur.line.outstandingCents ?? total(cur.line);
  const openStatement = dates.find((s) => s.closingDate >= due.today);
  async function saveDates(month: string, init: { method: string; body?: object }) {
    setSaveError("");
    try {
      await api(`/accounts/${card.id}/statements/${month}`, init);
      setEditing(false);
      setVersion((v) => v + 1);
      onPaid();
    } catch (e) {
      setSaveError(errText(e));
    }
  }
  return (
    <section class="card">
      <div class="day-head">
        <h2>Resumen actual</h2>
        <span class={cur.status === "pagado" ? "money" : "money debt"}>{formatMoney(total(cur.line), card.currency)}</span>
      </div>
      <p style={{ margin: "4px 0 0" }}>
        <span class={cur.status === "vencido" ? "neg" : cur.status === "pagado" ? "pos" : "muted"}>{statusText(cur.status, cur.closing, cur.line.cashDate)}</span>
        {payable && owed !== total(cur.line) && <span class="muted"> · falta {formatMoney(owed, card.currency)}</span>}
      </p>
      <button class={payable ? "btn block" : "btn secondary block"} onClick={() => setOpen(cur.line)}>{payable ? "Pagar resumen" : "Ver compras"}</button>
      {next && (
        <ul class="list" style={{ marginTop: 8 }}>
          <li>
            <button class="item" onClick={() => setOpen(next.line)}>
              <span class="grow">
                <span class="title">Próximo resumen</span>
                <span class="sub">{statusText(next.status, next.closing, next.line.cashDate)}</span>
              </span>
              <span class={next.status === "pagado" ? "money" : "money debt"}>{formatMoney(total(next.line), card.currency)}</span>
            </button>
          </li>
        </ul>
      )}
      {openStatement && (
        <button class="link" onClick={() => (setSaveError(""), setEditing(true))}>Cambiar el cierre del {shortDate(openStatement.closingDate)}</button>
      )}
      {editing && openStatement && (
        <Sheet title="Fechas del resumen abierto" onClose={() => setEditing(false)}>
          <StatementRow
            row={openStatement}
            dueOffsetDays={card.dueOffsetDays!}
            onSave={(body) => saveDates(openStatement.month, { method: "PUT", body })}
            onReset={() => saveDates(openStatement.month, { method: "DELETE" })}
          />
          {saveError && <p class="error" role="alert">{saveError}</p>}
          <p class="muted">Vale solo para este resumen. Los anteriores no cambian.</p>
          <p class="muted">Para la regla de los siguientes, andá a <a href="/ajustes">Ajustes</a>.</p>
          <button type="button" class="link" onClick={() => setEditing(false)}>Cancelar</button>
        </Sheet>
      )}
      {open && (
        <StatementSheet
          line={open}
          today={due.today}
          accounts={accounts}
          names={names}
          onClose={() => setOpen(null)}
          onDone={() => (setOpen(null), setVersion((v) => v + 1), onPaid())}
        />
      )}
    </section>
  );
}
