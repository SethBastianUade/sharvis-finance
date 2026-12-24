import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { todayAR } from "../../shared/dates";
import { groupInstallments } from "../../shared/entry";
import { formatMoney } from "../../shared/money";
import { api, errText, type Account, type Currency, type Movement, type Summary } from "../api";
import { navigate } from "../router";
import { RealChip, RealTag, useRealView } from "../real";
import { MonthNav } from "../components/MonthNav";
import { Loading, Sk, SkDays, SkExplain } from "../components/Skeleton";
import { LoadError } from "../components/LoadError";
import { CardStatement } from "../components/CardStatement";
import { SpendHelp } from "../components/SpendHelp";
import { AccountBalance } from "../components/AccountBalance";
import { Sheet } from "../components/Sheet";
import { Icon, Tile } from "../components/Icon";
import { movementIcon } from "../icons";
import { enterKey } from "../keyboard";

const KINDS = [["", "Todos"], ["gasto", "Gastos"], ["ingreso", "Ingresos"], ["transfer", "Entre cuentas"], ["ajuste", "Correcciones"]] as const;
const STATUSES = [["", "Todos"], ["real", "Hechos"], ["previsto", "Pendientes"]] as const;
/** Search results shown; one more is asked for, to know there are others. */
const MAX = 200;

type Row = Movement & { statementDueDate?: string | null };
type Filters = { month: string; kind: string; status: string; accountId: string; q: string };

/** The filters live in the URL, so back, reload and links all land on the same list. */
function readUrl(accountId?: string): Filters {
  const p = new URLSearchParams(location.search);
  return {
    month: p.get("month") ?? todayAR().slice(0, 7),
    kind: p.get("kind") ?? "",
    status: p.get("status") ?? "",
    accountId: accountId ?? p.get("accountId") ?? "",
    q: p.get("q") ?? "",
  };
}

function writeUrl(f: Filters, accountId?: string) {
  const p = new URLSearchParams();
  if (f.month !== todayAR().slice(0, 7)) p.set("month", f.month);
  for (const k of ["kind", "status", "q"] as const) if (f[k]) p.set(k, f[k]);
  if (!accountId && f.accountId) p.set("accountId", f.accountId);
  const s = p.toString();
  history.replaceState(history.state, "", s ? `${location.pathname}?${s}` : location.pathname);
}

const at = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-AR", o);
/** "Sábado 19"; in search results also the month, and the year when it is another one. */
function dayTitle(iso: string, full: boolean) {
  const w = at(iso, { weekday: "long" });
  let t = `${w[0]!.toUpperCase()}${w.slice(1)} ${Number(iso.slice(8))}`;
  if (full) t += ` de ${at(iso, { month: "long" })}${iso.slice(0, 4) === todayAR().slice(0, 4) ? "" : ` de ${iso.slice(0, 4)}`}`;
  return t;
}
const shortDay = (iso: string) => at(iso, { day: "numeric", month: "short" });

// A cuotas purchase stays grouped on its purchase day even while some are unpaid.
const isPending = (m: Row) => m.status === "previsto" && m.seriesKind !== "cuotas";
const share = (m: Row) => (m.kind === "gasto" ? m.myShareCents ?? m.amountCents : m.amountCents);

/** All movements, or one account's when opened from Cuentas (/cuentas/:id). */
export function Movimientos({ accountId }: { accountId?: string }) {
  const [f, setF] = useState(() => readUrl(accountId));
  const set = (patch: Partial<Filters>) => setF((s) => ({ ...s, ...patch }));
  const [data, setData] = useState<{ q: string; rows: Row[] } | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState("");
  // Cuotas groups and "Por pagar" / "Por cobrar" left open, restored with the scroll after editing a row.
  const [open, setOpen] = useState(() => new Set<number>(history.state?.open));
  const folds = useRef(new Set<string>(history.state?.folds));
  const filtersButton = useRef<HTMLButtonElement>(null);
  const [filtering, setFiltering] = useState(false);
  const [version, setVersion] = useState(0); // bumped after a write on this screen, to fetch again in place
  const refresh = () => setVersion((n) => n + 1);
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const v = useRealView();
  const account = accountId ? accounts.find((a) => String(a.id) === accountId) : undefined;
  const isCard = account?.kind === "tarjeta";
  const q = f.q.trim();
  const searching = q !== "";

  // Tapping the tab while already here only changes the URL; another screen's URL is not ours to read.
  const path = useRef(location.pathname).current;
  useEffect(() => {
    const on = () => location.pathname === path && setF(readUrl(accountId));
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  useEffect(() => void (location.pathname === path && writeUrl(f, accountId)), [f]);

  useEffect(() => {
    api<Account[]>("/accounts").then(setAccounts, () => {});
  }, []);

  // The month's numbers come from the same summary as Inicio and Gastos (one definition), for all accounts or this one.
  const [sum, setSum] = useState<Summary["summary"] | null>(null);
  useEffect(() => {
    let live = true;
    setSum(null);
    if (accountId && !isCard) return; // that view shows no month totals
    const p = new URLSearchParams({ month: f.month });
    if (f.accountId) p.set("accountId", f.accountId);
    api<Summary>(`/summary?${p}`).then((r) => live && setSum(r.summary), () => {});
    return () => void (live = false);
  }, [f.month, f.accountId, isCard, version]);

  useEffect(() => {
    // Debounce the text search a little so each keystroke does not hit D1; drop answers to filters already left behind.
    let stale = false;
    const t = setTimeout(() => {
      // A search covers every month.
      const p = new URLSearchParams(searching ? { q, limit: String(MAX + 1) } : { month: f.month });
      for (const k of ["kind", "status", "accountId"] as const) if (f[k]) p.set(k, f[k]);
      api<Row[]>(`/movements?${p}`).then(
        (rows) => !stale && (setData({ q, rows }), setError("")),
        (e) => !stale && setError(errText(e)),
      );
    }, searching ? 250 : 0);
    return () => ((stale = true), clearTimeout(t));
  }, [f, version]);

  // Rows of the other mode (month list vs search results) are never shown under this one's header.
  const rows = data && (data.q !== "") === searching ? data.rows : null;

  // Back from editing a row: the same scroll position.
  const restore = useRef<number | undefined>(history.state?.y);
  useLayoutEffect(() => {
    if (!rows || restore.current === undefined) return;
    scrollTo(0, restore.current);
    restore.current = undefined;
    history.replaceState({ ...history.state, y: undefined, open: undefined, folds: undefined }, ""); // once: a later re-mount must not jump
  }, [rows]);
  const edit = (m: Row) => {
    history.replaceState({ ...history.state, y: scrollY, open: [...open], folds: [...folds.current] }, "");
    navigate(`/cargar/${m.id}`, m);
  };

  let list = rows ?? [];
  const cut = searching && list.length > MAX;
  if (cut) {
    const next = list[MAX]!;
    list = list.slice(0, MAX);
    // A purchase whose cuotas may not all be here would show a wrong total.
    if (next.seriesKind === "cuotas") list = list.filter((m) => m.seriesId !== next.seriesId);
  }
  const folding = !searching && !f.status;
  // Inside an account, a transfer coming in is money to collect, not to pay.
  const incoming = (m: Row) => m.kind === "ingreso" || (!!accountId && m.kind === "transfer" && m.toAccountId === Number(accountId));
  const toPay = folding ? list.filter((m) => isPending(m) && (m.kind === "gasto" || m.kind === "transfer") && !incoming(m)) : [];
  const toCollect = folding ? list.filter((m) => isPending(m) && incoming(m)) : [];
  const folded = new Set([...toPay, ...toCollect]);
  const byDay = new Map<string, Row[]>();
  for (const m of list) if (!folded.has(m)) byDay.set(m.date, [...(byDay.get(m.date) ?? []), m]);
  const days = [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a));

  /** The month whose pesos a row is in: its own in search results. */
  const monthOf = (m: Row) => (searching ? m.date.slice(0, 7) : f.month);
  /** A row amount in the same "pesos de hoy" as the totals; dollars are never converted. */
  const shown = (cents: number, currency: Currency, month: string) => (currency === "ARS" ? v.c(cents, month) : cents);
  // With a status filter or a search the month's summary no longer describes the list: count what is listed instead.
  const listed = searching || !!f.status;
  const spent = list.filter((m) => m.kind === "gasto" && m.currency === "ARS");
  const count = groupInstallments(list).length; // as listed: one row per cuotas purchase
  const results = !rows || list.length === 0 ? "" : cut ? `Se muestran los ${MAX} más recientes.` :
    `${count} ${count === 1 ? "resultado" : "resultados"}` +
    (spent.length ? ` · ${count === 1 ? "gasta" : "gastan"} ${formatMoney(spent.reduce((a, m) => a + v.c(share(m), monthOf(m)), 0), "ARS", true)} (tu parte)` : "");

  const chips = [
    f.kind && { key: "kind" as const, label: KINDS.find(([k]) => k === f.kind)?.[1] ?? f.kind },
    f.status && { key: "status" as const, label: STATUSES.find(([k]) => k === f.status)?.[1] ?? f.status },
    !accountId && f.accountId && { key: "accountId" as const, label: accounts.find((a) => String(a.id) === f.accountId)?.name ?? "Cuenta" },
  ].filter((c) => !!c);
  const empty = !searching ? "No hay movimientos en este mes."
    : `No encontramos «${data?.q}» ${chips.length ? "con estos filtros" : accountId ? "en esta cuenta" : "en ningún mes"}.`;
  const none = !!rows && list.length === 0;
  const centered = { marginTop: 24, textAlign: "center" } as const;

  const row = (m: Row, pending = false) => (
    <MovementRow key={m.id} m={m} account={accountId ? Number(accountId) : null} pending={pending} incoming={incoming(m)} searching={searching} shown={(c) => shown(c, m.currency, monthOf(m))} onOpen={() => edit(m)} />
  );

  const fold = (title: string, items: Row[]) => {
    if (items.length === 0) return null;
    const ars = items.filter((m) => m.currency === "ARS");
    return (
      <details
        class="card"
        open={folds.current.has(title)}
        onToggle={(e) => void (e.currentTarget.open ? folds.current.add(title) : folds.current.delete(title))}
      >
        <summary>
          {title} ({items.length}){ars.length > 0 && ` · ${formatMoney(shown(ars.reduce((a, m) => a + share(m), 0), "ARS", f.month), "ARS", true)}`}
        </summary>
        <ul class="list">{items.map((m) => row(m, true))}</ul>
      </details>
    );
  };

  const total = (label: string, cents: number) => (
    <span>
      <span class="muted">{label}</span> <strong class="num">{formatMoney(v.c(cents, f.month), "ARS", true)}</strong>
    </span>
  );

  return (
    <main class="screen moves">
      <div class="top">
        <div>
          {accountId && <a href="/cuentas" class="eyebrow">← Cuentas</a>}
          <h1>{accountId ? account?.name ?? "Cuenta" : "Movimientos"}</h1>
        </div>
      </div>
      {accountId && !isCard && <AccountBalance id={Number(accountId)} version={version} onChanged={refresh} />}
      {isCard && <CardStatement card={account!} accounts={accounts} onPaid={refresh} />}

      <MonthNav month={f.month} all={searching} onChange={(month) => set({ month })} />
      <RealChip />

      <div class="search-row">
        <label class="search">
          <Icon name="search" size={18} />
          <span class="sr-only">{accountId ? "Buscar en esta cuenta" : "Buscar en todos los meses"}</span>
          {/* short placeholders: the long ones are cut at 320px */}
          <input class="input" type="search" placeholder={accountId ? "Buscar acá" : "Buscar en todo"} value={f.q} onInput={(e) => set({ q: e.currentTarget.value })} {...enterKey()} enterKeyHint="search" />
        </label>
        <button type="button" ref={filtersButton} class="btn secondary" aria-haspopup="dialog" onClick={() => setFiltering(true)}>
          <Icon name="filter" size={18} />Filtros{chips.length > 0 && ` (${chips.length})`}
        </button>
      </div>
      {chips.length > 0 && (
        <div class="chips wrap active-filters">
          {chips.map((c) => (
            <button type="button" key={c.key} class="chip" aria-label={`Quitar filtro ${c.label}`} onClick={() => (set({ [c.key]: "" }), filtersButton.current?.focus())}>{c.label} ✕</button>
          ))}
        </div>
      )}

      {listed ? (
        <p class="muted results" role="status" style={none ? centered : undefined}>{none ? empty : results}{results && !cut && <RealTag months={searching ? list.map(monthOf) : [f.month]} />}</p>
      ) : (!accountId || isCard) && (sum ? (
        <>
          <div class="summary-line">
            {f.kind === "ingreso" && !isCard ? total("Ingresos", sum.ingresosCents) : (
              <>
                {total(isCard ? "Consumiste en la tarjeta" : "Consumiste", sum.consumisteCents)}
                {total("Pagás", sum.gastosMyShareCents)}
              </>
            )}
            <RealTag month={f.month} />
          </div>
          {!(f.kind === "ingreso" && !isCard) && <SpendHelp />}
        </>
      ) : !error && (
        <Loading>
          <div class="summary-line"><span><Sk w={130} /></span><span><Sk w={100} /></span></div>
          <SkExplain />
        </Loading>
      ))}

      {error && <LoadError msg={error} />}
      {!rows && !error && (
        <Loading>
          {/* room for "Por pagar" / "Por cobrar", which the month in progress and later ones usually have */}
          {folding && f.month >= todayAR().slice(0, 7) && (accountId ? [0] : [0, 1]).map((i) => <section key={i} class="card" style={{ height: 46, padding: 0 }} />)}
          <SkDays days={2} rows={3} tile />
        </Loading>
      )}
      {none && !listed && <p class="muted" style={centered}>{empty}</p>}

      {fold("Por pagar", toPay)}
      {fold("Por cobrar", toCollect)}

      {days.map(([day, items]) => (
        <section class="day" key={day}>
          <h2>{dayTitle(day, searching)}</h2>
          <ul class="list">
            {groupInstallments(items).map((it) => {
              if (it.kind === "single") return row(it.row);
              const first = it.rows[0]!;
              const expanded = open.has(it.seriesId);
              const month = monthOf(first);
              return (
                <li key={`s${it.seriesId}`}>
                  <button class="item" aria-expanded={expanded} aria-controls={`cuotas-${it.seriesId}`} onClick={() => toggle(it.seriesId)}>
                    <Tile name={movementIcon(first)} />
                    <span class="grow">
                      <span class="title">{first.conceptName ?? "—"}</span>
                      <span class="sub">{noteFirst(first.note, [accountId ? "" : first.accountName, `${first.seriesTotal} cuotas`], searching)}</span>
                    </span>
                    <span class="money">
                      <span style={{ display: "block" }}>{formatMoney(shown(-it.amountCents, first.currency, month), first.currency, true)}</span>
                      {it.myShareCents !== it.amountCents && <span class="badge">tu parte {formatMoney(shown(it.myShareCents, first.currency, month), first.currency, true)}</span>}
                      <span class="badge tap">{expanded ? "ocultar ▴" : "ver cuotas ▾"}</span>
                    </span>
                  </button>
                  {expanded && (
                    <ul class="list sublist" id={`cuotas-${it.seriesId}`}>
                      {it.rows.map((m) => (
                        <li key={m.id}>
                          <button class="item" onClick={() => edit(m)}>
                            <span class="grow">
                              <span class="title">Cuota {m.seriesIndex}/{m.seriesTotal}</span>
                              <span class="sub">vence {shortDay(m.cashDate)}</span>
                            </span>
                            <span class="money">
                              <span style={{ display: "block" }}>{formatMoney(shown(-m.amountCents, m.currency, monthOf(m)), m.currency)}</span>
                              {m.status === "previsto" && <span class="badge gray">por pagar</span>}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {filtering && <FilterSheet f={f} set={set} accounts={accountId ? null : accounts} onClose={() => setFiltering(false)} />}
    </main>
  );
}

/** Applied as they are tapped. No <form>, so closing never asks to discard. `accounts` null: inside one account. */
function FilterSheet({ f, set, accounts, onClose }: { f: Filters; set: (p: Partial<Filters>) => void; accounts: Account[] | null; onClose: () => void }) {
  const group = (label: string, key: "kind" | "status", options: readonly (readonly [string, string])[]) => (
    <div class="field">
      <span id={`f-${key}`}>{label}</span>
      <div class="chips wrap" role="group" aria-labelledby={`f-${key}`}>
        {options.map(([v, l]) => (
          <button type="button" key={v} class="chip" aria-pressed={f[key] === v} onClick={() => set({ [key]: v })}>{l}</button>
        ))}
      </div>
    </div>
  );
  return (
    <Sheet title="Filtros" onClose={onClose}>
      {group("Tipo", "kind", KINDS)}
      {group("Estado", "status", STATUSES)}
      {accounts && (
        <label class="field">
          <span>Cuenta</span>
          <select class="input" value={f.accountId} onChange={(e) => set({ accountId: e.currentTarget.value })}>
            <option value="">Todas</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      <button type="button" class="btn block" onClick={onClose}>Ver movimientos</button>
      <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={() => set({ kind: "", status: "", ...(accounts && { accountId: "" }) })}>Limpiar filtros</button>
    </Sheet>
  );
}

/** A row's second line. While searching the note leads: it is what may have matched, and the end is what gets cut. */
const noteFirst = (note: string | null, rest: (string | false)[], searching: boolean) =>
  (searching ? [note, ...rest] : [...rest, note]).filter(Boolean).join(" · ");

/** One movement. Inside an account's detail (`account`) it is signed from that account's side. */
function MovementRow({ m, account, pending, incoming, searching, shown, onOpen }: { m: Row; account: number | null; pending: boolean; incoming: boolean; searching: boolean; shown: (cents: number) => number; onOpen: () => void }) {
  let title = m.conceptName ?? (m.kind === "ajuste" ? "Ajuste" : "—");
  let what = account === null ? m.accountName : ""; // its own name would repeat on every row of an account
  let cents = m.kind === "gasto" ? -m.amountCents : m.amountCents;
  if (m.kind === "transfer") {
    what = "Entre cuentas";
    if (account === null) title = `${m.accountName} → ${m.toAccountName}`;
    else if (m.accountId === account) {
      title = `A ${m.toAccountName}`;
      cents = -m.amountCents;
      if (m.statementDueDate) what = "pago del resumen";
    } else if (m.statementDueDate) {
      title = "Pago del resumen";
      what = `desde ${m.accountName}`;
    } else title = `De ${m.accountName}`;
  }
  const signed = m.kind !== "transfer" || account !== null;
  const sub = noteFirst(m.note, [pending && shortDay(m.date), what], searching);
  return (
    <li>
      <button class="item" onClick={onOpen}>
        <Tile name={movementIcon(m)} />
        <span class="grow">
          <span class="title">{title}</span>
          {sub && <span class="sub">{sub}</span>}
        </span>
        <span class="money">
          <span class={cents > 0 && m.kind !== "transfer" ? "pos" : ""} style={{ display: "block" }}>
            {signed && cents > 0 ? "+ " : ""}{formatMoney(shown(cents), m.currency)}
          </span>
          {m.origAmountCents && <span class="badge">{formatMoney(m.origAmountCents, "USD")}</span>}
          {m.kind === "gasto" && m.myShareCents !== null && m.myShareCents !== m.amountCents && <span class="badge">tu parte {formatMoney(shown(m.myShareCents), m.currency)}</span>}
          {m.status === "previsto" && !pending && <span class="badge gray">{incoming ? "por cobrar" : "por pagar"}</span>}
          {m.seriesKind === "cuotas" ? <span class="badge">cuota {m.seriesIndex}/{m.seriesTotal}</span>
            : m.seriesKind === "repeticion" && <span class="badge">{m.seriesTotal ? `mes ${m.seriesIndex}/${m.seriesTotal}` : "mensual"}</span>}
        </span>
      </button>
    </li>
  );
}
