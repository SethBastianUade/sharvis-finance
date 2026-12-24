import { useEffect, useRef, useState } from "preact/hooks";
import { installmentDue } from "../../shared/cards";
import { arsFromUsd } from "../../shared/fx";
import { addDays, addMonth } from "../../shared/dates";
import { conceptsForAccount, defaultStatus, installmentPreview, lastRow, nameClash, shareForEdit, topAccounts, topConcepts, type RecentRow } from "../../shared/entry";
import { formatMoney, parseMoney, shareCents } from "../../shared/money";
import { fold } from "../../shared/text";
import { onAmountInput } from "../amountInput";
import { api, errText, type Account, type Concept, type FxRate, type Group, type Movement, type Statement } from "../api";
import { Icon, Tile } from "../components/Icon";
import { InvestmentBuy } from "../components/InvestmentBuy";
import { NewConcept } from "../components/NewConcept";
import { SaveBar } from "../components/SaveBar";
import { Sheet } from "../components/Sheet";
import { movementIcon } from "../icons";
import { enterKey } from "../keyboard";
import { flash, inAppHistory, navigate } from "../router";
import { Loading, Sk } from "../components/Skeleton";

type Kind = Movement["kind"];
const KINDS: [Kind, string][] = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["transfer", "Mover plata"]];
const KIND_LABEL: Record<Kind, string> = { gasto: "Gasto", ingreso: "Ingreso", transfer: "Mover plata", ajuste: "Ajuste de saldo" };
const today = () => new Date().toLocaleDateString("sv"); // local YYYY-MM-DD
const centsText = (c: number) => formatMoney(c).replace(/^[−\s]*\$\s/, "");
const conceptKindsOf = (k: Kind) => (k === "gasto" ? ["gasto"] : k === "ingreso" ? ["ingreso", "reintegro"] : []);
/** Only gastos go on a card; income, transfers and adjustments move real money. */
const fitsKind = (a: Account, k: Kind) => k === "gasto" || a.kind !== "tarjeta";
const conceptLabel = (c: Concept) => (c.kind === "reintegro" && !/reintegro/i.test(c.name) ? `${c.name} (reintegro)` : c.name);

type Field = "importe" | "cuenta" | "hacia" | "concepto" | "fecha" | "parte";

export function Cargar({ editId }: { editId: number | null }) {
  // The list passes the row through history.state, which also survives a reload; there is no GET-by-id endpoint.
  const editing = editId !== null ? ((history.state as Movement | null) ?? null) : null;
  const e = editing;
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [recent, setRecent] = useState<RecentRow[] | null>(e ? [] : null);
  const [statements, setStatements] = useState<Statement[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "again" | "delete">("");
  const [tried, setTried] = useState(false);

  const [kind, setKind] = useState<Kind>(e?.kind ?? "gasto");
  const [usd, setUsd] = useState(e?.origCurrency === "USD"); // card purchase kept in dollars
  const [fx, setFx] = useState<FxRate | null>(null);
  const [amount, setAmount] = useState(e ? centsText(Math.abs(e.origAmountCents ?? e.amountCents)) : "");
  const [negative, setNegative] = useState(!!e && e.amountCents < 0); // only for ajustes
  const [date, setDate] = useState(e?.date ?? today());
  const [otherDate, setOtherDate] = useState(false);
  const [accountId, setAccountId] = useState(e ? String(e.accountId) : "");
  const [toAccountId, setToAccountId] = useState(e?.toAccountId ? String(e.toAccountId) : "");
  const [conceptId, setConceptId] = useState(e?.conceptId ? String(e.conceptId) : "");
  const [status, setStatus] = useState<Movement["status"]>(e?.status ?? "real");
  const [statusTouched, setStatusTouched] = useState(!!e); // an edited movement keeps its stored status
  const [note, setNote] = useState(e?.note ?? "");
  const partial = !!e && e.myShareCents !== null && e.myShareCents !== e.amountCents;
  const initShare = partial ? shareForEdit(e!.amountCents, e!.myShareCents!) : null;
  const [shareOn, setShareOn] = useState(partial);
  const [shareMode, setShareMode] = useState<"pct" | "amount">(initShare?.mode ?? "pct");
  const [shareText, setShareText] = useState(initShare ? (initShare.mode === "pct" ? String(initShare.value) : centsText(initShare.value)) : "50");
  const [installments, setInstallments] = useState(1);
  const [repeat, setRepeat] = useState<"none" | "monthly" | "months">("none");
  const [months, setMonths] = useState(3);
  const [scope, setScope] = useState<"one" | "future">("one");
  const [more, setMore] = useState(!!e?.note);
  const [picking, setPicking] = useState<"" | "concepto" | "nuevo" | "nuevo-lista" | "cuenta" | "hacia">(""); // "nuevo-lista": the creator opened from the list
  const [query, setQuery] = useState("");
  const [conceptsReady, setConceptsReady] = useState(false);
  const [accountsReady, setAccountsReady] = useState(false);
  const [groups, setGroups] = useState<Group[] | null>(null); // null: not loaded, or /groups failed
  const [groupsReady, setGroupsReady] = useState(false);
  const [plainGasto, setPlainGasto] = useState(false); // on an Invertido account: a fee or tax instead of a buy
  const amountRef = useRef<HTMLInputElement>(null);
  const typed = useRef(false); // closing then asks before discarding

  const loadGroups = () => void api<Group[]>("/groups").then((g) => (setGroups(g), setGroupsReady(true)), () => setGroupsReady(true));

  useEffect(() => {
    loadGroups();
    api<Account[]>("/accounts").then((a) => (setAccounts(a), setAccountsReady(true)), (x) => setError(errText(x)));
    api<Concept[]>("/concepts").then((c) => (setConcepts(c), setConceptsReady(true)), (x) => setError(errText(x)));
    if (!e) {
      amountRef.current?.focus();
      // Recent movements drive the defaults: last account per kind, most used accounts and concepts.
      const t = today();
      api<Movement[]>(`/movements?from=${addDays(t, -120)}`).then(setRecent, () => setRecent([]));
    }
  }, []);

  useEffect(() => {
    if (usd && !fx) api<FxRate>("/fx/oficial").then(setFx, (x) => setError(errText(x)));
  }, [usd]);

  const account = accounts.find((a) => String(a.id) === accountId);
  const isCard = account?.kind === "tarjeta";
  const cardRule = isCard && account.closingDay && account.dueOffsetDays ? { closingDay: account.closingDay, closingWeekday: account.closingWeekday, dueOffsetDays: account.dueOffsetDays } : null;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);

  // The card's real statement dates (with the user's corrections) for the installment preview.
  const stmtKey = cardRule && validDate && !e ? `${accountId}:${date.slice(0, 7)}` : "";
  useEffect(() => {
    setStatements(null);
    if (!stmtKey) return;
    api<Statement[]>(`/accounts/${accountId}/statements?from=${addMonth(date.slice(0, 7), -1)}&count=27`).then(setStatements, () => {});
  }, [stmtKey]);

  // Account and concepts render only once everything that picks the defaults is in, so nothing jumps after first paint.
  const loaded = accountsReady && conceptsReady && groupsReady && recent !== null;
  const [prefilled, setPrefilled] = useState(!!e);
  const ready = loaded && prefilled;
  useEffect(() => {
    if (!loaded || prefilled || editId !== null) return; // an edit without its row only shows the notice
    if (accounts.length && !accountId) chooseKind(kind);
    setPrefilled(true); // same render as the defaults above
  }, [loaded]);

  if (editId !== null && !editing) {
    return (
      <main class="screen">
        <h1>Editar movimiento</h1>
        <p class="muted">Abrí el movimiento desde la lista para editarlo.</p>
        <a href="/movimientos">Ir a Movimientos</a>
      </main>
    );
  }

  const usable = (k: Kind) => accounts.filter((a) => (a.active && fitsKind(a, k)) || String(a.id) === accountId);
  const toOpts = accounts.filter((a) => (a.active && a.kind !== "tarjeta" && String(a.id) !== accountId) || String(a.id) === toAccountId);
  /** Active concepts of kind `k` that `acc` offers (its own linked ones, else the unlinked ones). */
  const optsFor = (k: Kind, acc: string) => conceptsForAccount(concepts.filter((c) => c.active && conceptKindsOf(k).includes(c.kind)), acc ? Number(acc) : null);
  // An edited movement keeps its concept listed even if it no longer fits the account.
  const conceptOpts = [...optsFor(kind, accountId), ...concepts.filter((c) => String(c.id) === conceptId && !optsFor(kind, accountId).includes(c))];
  const isSeries = !!e?.seriesId;

  /** A concept is only preselected when there is nothing to choose. */
  const onlyConcept = (k: Kind, acc: string) => {
    const opts = optsFor(k, acc);
    return opts.length === 1 ? String(opts[0]!.id) : "";
  };

  // The three ignore taps while saving: reset() closes over the values the save started with.
  function chooseKind(k: Kind) {
    if (busy) return;
    setKind(k);
    const opts = accounts.filter((a) => a.active && fitsKind(a, k));
    const last = lastRow(recent ?? [], (r) => r.kind === k && opts.some((a) => a.id === r.accountId));
    const keep = opts.some((a) => String(a.id) === accountId) ? accountId : "";
    const acc = opts.length === 1 ? String(opts[0]!.id) : last ? String(last.accountId) : keep;
    setAccountId(acc);
    const tos = opts.filter((a) => String(a.id) !== acc);
    setToAccountId(k === "transfer" && tos.length === 1 ? String(tos[0]!.id) : "");
    setConceptId(onlyConcept(k, acc));
  }

  function chooseAccount(id: string) {
    if (busy || id === accountId) return; // tapping the pressed chip changes nothing
    setAccountId(id);
    setPlainGasto(false);
    // A concept the new account doesn't offer is dropped.
    if (!optsFor(kind, id).some((c) => String(c.id) === conceptId)) setConceptId(onlyConcept(kind, id));
    if (id === toAccountId) setToAccountId("");
  }

  function chooseDate(d: string) {
    if (busy) return;
    setDate(d);
    if (!statusTouched && /^\d{4}-\d{2}-\d{2}$/.test(d)) setStatus(defaultStatus(d, today()));
  }

  // Chips: the most used concepts, padded with the rest in list order. A choice from "Ver todos" takes the last
  // slot, so picking a visible chip never reorders the row under the finger.
  const ranked = topConcepts(recent ?? [], kind).map(String).filter((id) => conceptOpts.some((c) => String(c.id) === id));
  let chipIds = [...new Set([...ranked, ...conceptOpts.map((c) => String(c.id))])].slice(0, 6);
  if (conceptId && !chipIds.includes(conceptId)) chipIds = [...chipIds.slice(0, 5), conceptId];
  const chipConcepts = chipIds.map((id) => conceptOpts.find((c) => String(c.id) === id)).filter((c): c is Concept => !!c);

  const cents = parseMoney(amount);
  const showUsd = usd && isCard && kind === "gasto";
  // Pesos value of what is typed; the server converts again at the official rate when it saves.
  const arsCents = showUsd ? (cents && fx ? arsFromUsd(cents, fx.rateE6) : null) : cents;
  function buildShare(total: number) {
    if (kind !== "gasto") return undefined;
    if (!shareOn) return { mode: "pct" as const, value: 100 };
    if (shareMode === "pct") {
      const v = Number(shareText.replace(",", "."));
      return Number.isFinite(v) && v >= 0 && v <= 100 ? { mode: "pct" as const, value: v } : null;
    }
    const v = parseMoney(shareText);
    return v !== null && v <= (showUsd && arsCents === null ? Infinity : total) ? { mode: "amount" as const, value: v } : null;
  }
  const share = cents ? buildShare(showUsd ? (arsCents ?? 0) : cents) : undefined;

  function validate(): Partial<Record<Field, string>> {
    const errs: Partial<Record<Field, string>> = {};
    if (!cents) errs.importe = "Ingresá un importe, por ejemplo 18.500,50.";
    if (!accountId) errs.cuenta = kind === "transfer" ? "Elegí de qué cuenta sale." : "Elegí una cuenta.";
    if (kind === "transfer" && (!toAccountId || toAccountId === accountId)) errs.hacia = "Elegí a qué cuenta va.";
    if ((kind === "gasto" || kind === "ingreso") && !conceptId) errs.concepto = "Elegí un concepto.";
    if (!validDate) errs.fecha = "Elegí una fecha.";
    if (cents && share === null) errs.parte = shareMode === "pct" ? "El porcentaje va de 0 a 100." : "Tu parte no puede superar el total.";
    return errs;
  }
  const errs = tried ? validate() : {};
  const errOf = (f: Field) => errs[f] && <p class="error" id={`${f}-err`}>{errs[f]}</p>;
  const invalid = (f: Field) => (errs[f] ? { "aria-invalid": true, "aria-describedby": `${f}-err` } : {});

  async function save(again = false) {
    setError("");
    setTried(true);
    const found = validate();
    const first = (["importe", "cuenta", "hacia", "concepto", "fecha", "parte"] as Field[]).find((f) => found[f]);
    if (first) {
      if (first === "fecha") setOtherDate(true);
      // after the error renders, bring the field into view
      requestAnimationFrame(() => {
        const el = document.getElementById(first);
        el?.scrollIntoView({ block: "center" });
        el?.focus({ preventScroll: true });
      });
      return;
    }
    // "Guardar y otro" focuses the amount within the tap (iOS opens no keyboard later); Guardar closes the keyboard.
    if (again) amountRef.current?.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();

    const signed = kind === "ajuste" && negative ? -cents! : cents!;
    const body = {
      status,
      accountId: Number(accountId),
      toAccountId: kind === "transfer" ? Number(toAccountId) : undefined,
      conceptId: kind === "gasto" || kind === "ingreso" ? Number(conceptId) : undefined,
      ...(showUsd ? { origAmountCents: cents! } : { amountCents: signed }),
      share,
      note: note.trim() || undefined,
    };
    setBusy(again ? "again" : "save");
    try {
      if (e) {
        await api(`/movements/${e.id}?scope=${scope}`, { method: "PATCH", body: scope === "one" ? { ...body, date } : body });
        return done("Guardado");
      }
      const cuotas = kind === "gasto" && isCard && installments > 1 ? installments : undefined;
      const { ids } = await api<{ ids: number[] }>("/movements", {
        method: "POST",
        body: {
          ...body,
          ...(showUsd && { origCurrency: "USD" }),
          kind,
          date,
          installments: cuotas,
          repeat: repeat === "none" ? undefined : { mode: repeat, months: repeat === "months" ? months : undefined },
        },
      });
      const series = ids.length > 1 || repeat !== "none"; // the whole series goes, from its first row
      const undo = () => api(`/movements/${Math.min(...ids)}${series ? "?scope=future" : ""}`, { method: "DELETE" });
      const accountName = (id: string) => accounts.find((a) => String(a.id) === id)?.name;
      const money = formatMoney(signed, showUsd ? "USD" : account!.currency);
      const text = [
        ...(kind === "transfer"
          ? [money, `${accountName(accountId)} → ${accountName(toAccountId)}`]
          : kind === "ajuste"
            ? ["Ajuste", money, accountName(accountId)]
            : [money, concepts.find((c) => String(c.id) === conceptId)?.name, accountName(accountId)]),
        cuotas && `${cuotas} cuotas`,
      ].filter(Boolean).join(" · ");
      if (!again) return done(text, undo);
      flash(text, undo, true);
      setRecent((r) => [...(r ?? []), { id: Math.max(...ids), kind, accountId: body.accountId, toAccountId: body.toAccountId, conceptId: body.conceptId ?? null }]);
      reset();
    } catch (x) {
      setError(errText(x));
      setBusy("");
    }
  }

  /** Ready for the next one: same kind, accounts and date. */
  function reset() {
    setAmount("");
    setNegative(false);
    setConceptId(onlyConcept(kind, accountId));
    setNote("");
    setShareOn(false);
    setShareMode("pct");
    setShareText("50");
    setInstallments(1);
    setRepeat("none");
    setMonths(3);
    setUsd(false);
    setStatus(defaultStatus(date, today()));
    setStatusTouched(false);
    setTried(false);
    setBusy("");
    typed.current = false;
    scrollTo(0, 0);
  }

  /** Back to wherever the user came from; after a reload there is nowhere, so the movement's month. */
  function done(text: string, undo?: () => Promise<unknown>) {
    flash(text, undo, !!undo);
    if (inAppHistory) history.back();
    else navigate(`/movimientos?month=${date.slice(0, 7)}`);
  }

  async function remove() {
    if (!e) return;
    const what = scope === "future" ? "este movimiento y los siguientes de la serie" : "este movimiento";
    if (!confirm(`¿Borrar ${what}? No se puede deshacer.`)) return;
    setBusy("delete");
    try {
      await api(`/movements/${e.id}?scope=${scope}`, { method: "DELETE" });
      done("Borrado");
    } catch (x) {
      setError(errText(x));
      setBusy("");
    }
  }

  const t = today();
  const yesterday = addDays(t, -1);
  const showDateInput = otherDate || (date !== t && date !== yesterday);
  const firstDue = cardRule && validDate && statements ? installmentDue(date, cardRule, Object.fromEntries(statements.map((s) => [s.month, { closing: s.closingDate, due: s.dueDate }]))) : null;
  const myShare = kind === "gasto" && shareOn && arsCents && share ? shareCents(arsCents, share) : null;
  const extras = [
    !e && repeat !== "none" && (repeat === "monthly" ? "Todos los meses" : `${months} meses`),
    status === "previsto" && (kind === "ingreso" ? "Por cobrar" : "Por pagar"),
    note.trim() && "Nota",
  ].filter(Boolean);
  const amountCls = kind === "ingreso" ? "pos" : "";
  const cur = account?.currency ?? "ARS";
  const filtered = conceptOpts.filter((c) => fold(c.name).includes(fold(query))).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const clash = nameClash(query, concepts, conceptOpts, conceptKindsOf(kind));
  const iconOf = (c: Concept) => movementIcon({ kind: c.kind === "gasto" ? "gasto" : "ingreso", conceptName: c.name, groupName: groups?.find((g) => g.id === c.groupId)?.name });
  function pickConcept(id: number) {
    setConceptId(String(id));
    setPicking("");
    // after the sheet has handed focus back to its opener, which may be gone by now
    requestAnimationFrame(() => document.getElementById("concepto")?.focus({ preventScroll: true }));
  }

  function close() {
    if (typed.current && !window.confirm("¿Descartar lo que escribiste?")) return;
    if (inAppHistory) history.back();
    else navigate("/");
  }
  // A picker's search box is not data: it lives in its own dialog.
  const markTyped = (ev: Event) => void ((ev.target as Element).closest("dialog") || (typed.current = true));

  /** Account chips: a choice from "Otra" takes the last slot, like concepts. */
  const accountField = (id: "cuenta" | "hacia", label: string, list: Account[], value: string, choose: (id: string) => void) => {
    let shown = topAccounts(recent ?? [], kind, list.map((a) => a.id), id === "hacia" ? "toAccountId" : "accountId").map(String);
    if (value && !shown.includes(value)) shown = [...shown.slice(0, -1), value];
    return (
      <div class="field">
        <span id={`${id}-l`}>{label}</span>
        <div id={id} class="chips wrap" role="group" aria-labelledby={`${id}-l`} tabIndex={-1} {...invalid(id)}>
          {!ready && !error && <Loading>{[0, 1, 2, 3].map((i) => <span key={i} class="chip sk-chip"><Sk w="100%" /></span>)}</Loading>}
          {(ready || error) && shown.map((v) => (
            <button type="button" class="chip" key={v} aria-pressed={v === value} onClick={() => choose(v)}>{list.find((a) => String(a.id) === v)?.name}</button>
          ))}
          {(ready || error) && list.length > shown.length && (
            <button type="button" class="chip more" onClick={() => setPicking(id)}>Otra</button>
          )}
        </div>
        {ready && list.length === 0 && <span class="muted">{id === "hacia" ? "Necesitás otra cuenta para mover plata. Agregala en Ajustes." : "No tenés cuentas. Agregalas en Ajustes."}</span>}
        {errOf(id)}
      </div>
    );
  };

  const kindAndAccount = (
    <>
        {e ? (
          <p class="kind-label">{KIND_LABEL[kind]}</p>
        ) : (
          <div class="seg" role="group" aria-label="Tipo">
            {KINDS.map(([k, l]) => (
              <button type="button" key={k} aria-pressed={kind === k} onClick={() => kind !== k && chooseKind(k)}>{l}</button>
            ))}
            {kind === "ajuste" && <button type="button" aria-pressed="true">Ajuste</button>}
          </div>
        )}

        {isSeries && (
          <div class="field">
            <span id="scope-l">Aplicar cambios a</span>
            <div class="seg" role="group" aria-labelledby="scope-l">
              <button type="button" aria-pressed={scope === "one"} onClick={() => setScope("one")}>Solo este</button>
              <button type="button" aria-pressed={scope === "future"} onClick={() => setScope("future")}>Este y los siguientes</button>
            </div>
          </div>
        )}

        {accountField("cuenta", kind === "transfer" ? "Desde" : "Cuenta", usable(kind), accountId, chooseAccount)}
    </>
  );
  const investing = !e && kind === "gasto" && account?.bucket === "invertido" && !plainGasto;

  return (
    <main class="screen entry" onInput={markTyped} onChange={markTyped}>
      <div class="top">
        <button class="icon-btn" style={{ marginLeft: -12 }} aria-label="Cerrar" onClick={close}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <h1 style={{ fontSize: "var(--fs-h2)" }}>{e ? "Editar movimiento" : "Nuevo movimiento"}</h1>
        <span style={{ width: 44, marginRight: -12 }} />
      </div>

      {investing ? (
        <>
          <InvestmentBuy
            account={account!}
            accounts={accounts}
            header={<>{kindAndAccount}<button type="button" class="link" style={{ marginTop: 8, paddingLeft: 0, textAlign: "left" }} onClick={() => setPlainGasto(true)}>No es una compra: es un gasto (comisión, impuesto)</button></>}
            onDone={(text) => (flash(text), inAppHistory ? history.back() : navigate("/inversiones"))}
          />
        </>
      ) : (
      <form onSubmit={(x) => (x.preventDefault(), save())} noValidate>
        <div class="amount">
          <label for="importe" class="muted">
            {!e && kind === "gasto" && isCard ? "Total de la compra" : "Importe"}
            {account ? ` (${showUsd ? "USD" : account.currency})` : ""}
          </label>
          <div class="amount-row">
            <span class="cur">{showUsd || cur === "USD" ? "US$" : "$"}</span>
            {/* past 9 characters the figure shrinks so a long amount still fits a phone */}
            <span class="amount-fit" style={amount.length > 9 ? { fontSize: `${Math.max(28, Math.floor((44 * 9) / amount.length))}px` } : undefined}>
              <span aria-hidden="true">{amount || "0"}</span>
              <input id="importe" ref={amountRef} size={1} class={amountCls} inputMode="decimal" placeholder="0" autocomplete="off" value={amount} onInput={(x) => (busy ? (x.currentTarget.value = amount) : onAmountInput(x, amount, setAmount))} {...enterKey()} {...invalid("importe")} />
            </span>
          </div>
          {errOf("importe")}
          {isCard && kind === "gasto" && (!e || e.origCurrency) && (
            <div class="seg" role="group" aria-label="Moneda del consumo" style={{ margin: "8px auto 0", width: "fit-content" }}>
              <button type="button" aria-pressed={!showUsd} disabled={!!e} style={{ padding: "0 14px" }} onClick={() => setUsd(false)}>ARS</button>
              <button type="button" aria-pressed={showUsd} disabled={!!e} style={{ padding: "0 14px" }} onClick={() => (setUsd(true), setInstallments(1))}>US$</button>
            </div>
          )}
          {showUsd && (
            <p class="muted hint" aria-live="polite" style={{ textAlign: "center" }}>
              {!fx
                ? "Buscando el dólar oficial…"
                : `${arsCents ? `≈ ${formatMoney(arsCents)} al dólar oficial` : "Dólar oficial"} (${formatMoney(Math.round(fx.rate * 100))}). Se actualiza hasta el vencimiento del resumen.`}
            </p>
          )}
          {kind === "ajuste" && (
            <label class="check" style={{ justifyContent: "center" }}>
              <input type="checkbox" checked={negative} onChange={(x) => setNegative(x.currentTarget.checked)} /> Resta saldo
            </label>
          )}
        </div>

        {kindAndAccount}

        <div class="slot">
          {kind === "transfer" ? (
            accountField("hacia", "Hacia", toOpts, toAccountId, setToAccountId)
          ) : kind === "gasto" || kind === "ingreso" ? (
            <div class="field">
              <span id="concepto-l">Concepto</span>
              <div id="concepto" class="chips wrap" role="group" aria-labelledby="concepto-l" tabIndex={-1} {...invalid("concepto")}>
                {!ready && !error && <Loading>{[0, 1, 2, 3].map((i) => <span key={i} class="chip sk-chip"><Sk w="100%" /></span>)}</Loading>}
                {ready && chipConcepts.map((c) => (
                  <button type="button" class="chip concept" key={c.id} aria-pressed={String(c.id) === conceptId} onClick={() => setConceptId(String(c.id))}>
                    <Icon name={iconOf(c)} size={18} />
                    <span>{conceptLabel(c)}</span>
                  </button>
                ))}
                {ready && (conceptOpts.length > chipConcepts.length ? (
                  <button type="button" class="chip more" onClick={() => (setQuery(""), setPicking("concepto"))}>Ver todos</button>
                ) : (
                  <button type="button" class="chip more" onClick={() => (setQuery(""), setPicking("nuevo"))}>Nuevo</button>
                ))}
              </div>
              {ready && conceptOpts.length === 0 && <span class="muted">Todavía no hay conceptos para elegir. Tocá «Nuevo» para crear uno.</span>}
              {errOf("concepto")}
            </div>
          ) : null}
        </div>

        <div class="field">
          <span id="fecha-l">Fecha</span>
          <div class="chips wrap" role="group" aria-labelledby="fecha-l">
            <button type="button" class="chip" aria-pressed={!showDateInput && date === t} disabled={scope === "future"} onClick={() => (setOtherDate(false), chooseDate(t))}>Hoy</button>
            <button type="button" class="chip" aria-pressed={!showDateInput && date === yesterday} disabled={scope === "future"} onClick={() => (setOtherDate(false), chooseDate(yesterday))}>Ayer</button>
            <button type="button" class="chip" aria-pressed={showDateInput} disabled={scope === "future"} onClick={() => setOtherDate(true)}>Otra fecha</button>
          </div>
          {showDateInput && (
            <input id="fecha" class="input" type="date" aria-labelledby="fecha-l" value={date} disabled={scope === "future"} onInput={(x) => chooseDate(x.currentTarget.value)} {...invalid("fecha")} />
          )}
          {errOf("fecha")}
          {scope === "future" && <p class="muted hint">La fecha solo se cambia de a un movimiento.</p>}
          {validDate && date > t && status === "previsto" && !statusTouched && <p class="muted hint">Queda como pendiente porque la fecha es futura.</p>}
          {validDate && date > t && status === "real" && <p class="muted hint">Queda como hecho aunque la fecha sea futura.</p>}
        </div>

        {!e && kind === "gasto" && isCard && !showUsd && (
          <label class="field">
            <span>Cuotas</span>
            <select class="input" value={installments} onChange={(x) => setInstallments(Number(x.currentTarget.value))}>
              {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n === 1 ? "1 pago" : `${n} cuotas`}</option>
              ))}
            </select>
            {firstDue && <span class="muted hint" aria-live="polite">{installmentPreview(installments, cents, firstDue, cur)}</span>}
          </label>
        )}

        {kind === "gasto" && (
          <div class="field">
            <label class="check">
              <input type="checkbox" checked={shareOn} onChange={(x) => setShareOn(x.currentTarget.checked)} /> Compartido: cuenta solo mi parte
            </label>
            {shareOn && (
              <>
                <div class="row">
                  <div class="seg" role="group" aria-label="Mi parte en">
                    <button type="button" aria-pressed={shareMode === "pct"} onClick={() => (setShareMode("pct"), setShareText("50"))}>%</button>
                    <button type="button" aria-pressed={shareMode === "amount"} onClick={() => (setShareMode("amount"), setShareText(""))}>Monto</button>
                  </div>
                  <label>
                    <span class="sr-only">Mi parte</span>
                    <input id="parte" class="input" inputMode="decimal" value={shareText} placeholder={shareMode === "pct" ? "50" : "0"} onInput={(x) => (shareMode === "amount" ? onAmountInput(x, shareText, setShareText) : setShareText(x.currentTarget.value))} {...enterKey()} {...invalid("parte")} />
                  </label>
                </div>
                {errOf("parte")}
                {myShare !== null && <p class="muted hint" aria-live="polite">Tu parte: {formatMoney(myShare, cur)}</p>}
              </>
            )}
          </div>
        )}

        <details class="more" open={more} onToggle={(x) => setMore((x.currentTarget as HTMLDetailsElement).open)}>
          <summary>
            Más opciones
            {extras.length > 0 && <span class="muted" style={{ marginLeft: 6 }}>· {extras.join(" · ")}</span>}
          </summary>

          {!e && !(isCard && installments > 1) && (
            <div class="field">
              <span id="rep-l">Repetir</span>
              <div class="seg fit" role="group" aria-labelledby="rep-l">
                <button type="button" aria-pressed={repeat === "none"} onClick={() => setRepeat("none")}>No</button>
                <button type="button" aria-pressed={repeat === "monthly"} onClick={() => setRepeat("monthly")}>Todos los meses</button>
                <button type="button" aria-pressed={repeat === "months"} onClick={() => setRepeat("months")}>Durante…</button>
              </div>
              {repeat === "months" && (
                <label class="check">
                  <input class="input" style={{ width: 90 }} type="number" min={2} max={120} value={months} onInput={(x) => setMonths(Math.max(2, Number(x.currentTarget.value) || 2))} {...enterKey()} /> meses
                </label>
              )}
            </div>
          )}

          <div class="field">
            <span id="st-l">Estado</span>
            <div class="seg" role="group" aria-labelledby="st-l">
              <button type="button" aria-pressed={status === "real"} onClick={() => (setStatus("real"), setStatusTouched(true))}>Hecho</button>
              <button type="button" aria-pressed={status === "previsto"} onClick={() => (setStatus("previsto"), setStatusTouched(true))}>{kind === "ingreso" ? "Por cobrar" : "Por pagar"}</button>
            </div>
          </div>

          <label class="field">
            <span>Nota</span>
            <textarea class="input" maxLength={500} value={note} onInput={(x) => setNote(x.currentTarget.value)} {...enterKey()} />
          </label>

          {!e && (kind === "ajuste" ? (
            <button type="button" class="link" style={{ paddingLeft: 0 }} onClick={() => chooseKind("gasto")}>Volver a gasto, ingreso o mover plata</button>
          ) : (
            <button type="button" class="link" style={{ paddingLeft: 0 }} onClick={() => chooseKind("ajuste")}>Ajustar el saldo de una cuenta</button>
          ))}
        </details>

        <SaveBar error={error} busy={!!busy} saving={busy === "save"} label="Guardar">
          {e ? (
            <button type="button" class="btn danger" disabled={!!busy} onClick={remove}>Borrar</button>
          ) : (
            <button type="button" class="btn secondary" disabled={!!busy} onClick={() => save(true)}>{busy === "again" ? "Guardando…" : "Guardar y otro"}</button>
          )}
        </SaveBar>
      </form>
      )}

      {(picking === "cuenta" || picking === "hacia") && (
        <Sheet title="Cuenta" onClose={() => setPicking("")}>
          <ul class="pick">
            {(picking === "cuenta" ? usable(kind) : toOpts).map((a) => (
              <li key={a.id}>
                <button type="button" aria-pressed={String(a.id) === (picking === "cuenta" ? accountId : toAccountId)} onClick={() => ((picking === "cuenta" ? chooseAccount : setToAccountId)(String(a.id)), setPicking(""))}>{a.name}</button>
              </li>
            ))}
          </ul>
          <button type="button" class="btn secondary block" onClick={() => setPicking("")}>Cerrar</button>
        </Sheet>
      )}

      {(picking === "concepto" || picking === "nuevo" || picking === "nuevo-lista") && (
        // one sheet for the list and the creator: never two stacked dialogs
        <Sheet title={picking === "concepto" ? "Concepto" : "Nuevo concepto"} onClose={() => setPicking("")}>
          {picking === "concepto" ? (
            <>
              <label class="field">
                <span class="sr-only">Buscar concepto</span>
                <input id="buscar-concepto" class="input" type="search" placeholder="Buscar" value={query} onInput={(x) => setQuery(x.currentTarget.value)} {...enterKey()} />
              </label>
              <ul class="pick">
                {filtered.map((c) => (
                  <li key={c.id}>
                    <button type="button" class="concept" aria-pressed={String(c.id) === conceptId} onClick={() => pickConcept(c.id)}>
                      <Tile name={iconOf(c)} />
                      <span>{conceptLabel(c)}</span>
                    </button>
                  </li>
                ))}
                {filtered.length === 0 && <li class="muted">Sin resultados.</li>}
              </ul>
              {!clash ? (
                <button type="button" id="crear-concepto" class="btn block create" onClick={() => setPicking("nuevo-lista")}>
                  {query.trim() ? `Crear «${query.trim()}»` : "Nuevo concepto"}
                </button>
              ) : (
                "message" in clash && <p class="muted" role="status">{clash.message}</p>
              )}
              <button type="button" class="btn secondary block create" onClick={() => setPicking("")}>Cerrar</button>
            </>
          ) : (
            <NewConcept
              initialName={query.trim().slice(0, 80)}
              kinds={conceptKindsOf(kind) as Concept["kind"][]}
              concepts={concepts}
              offered={conceptOpts}
              groups={groups}
              account={account}
              reloadGroups={loadGroups}
              onGroup={(g) => setGroups((gs) => [...(gs ?? []), g])}
              onCreated={(c) => setConcepts((cs) => [...cs, c].sort((a, b) => a.name.localeCompare(b.name, "es")))}
              onPick={pickConcept}
              onBack={(name) => {
                if (picking === "nuevo") return setPicking("");
                setQuery(name);
                setPicking("concepto");
                requestAnimationFrame(() => (document.getElementById("crear-concepto") ?? document.getElementById("buscar-concepto"))?.focus({ preventScroll: true }));
              }}
              confirmBack={picking === "nuevo"}
            />
          )}
        </Sheet>
      )}
    </main>
  );
}
