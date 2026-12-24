import { useEffect, useState } from "preact/hooks";
import { navigate } from "../router";
import { REAL_HELP, RealToggle } from "../real";
import { Sheet } from "../components/Sheet";
import { api, errText, type Account, type Concept, type Group, type InflationAdjust, type InflationState, type Statement } from "../api";
import { Loading, SkBars, SkList } from "../components/Skeleton";
import { Explain } from "../components/SpendHelp";
import { monthLabel, shortDate, StatementRow } from "../components/StatementRow";
import { CLOSING_OPTIONS, closingLabel, closingValue } from "../closing";
import { ruleChangeFrom, statementDates, statementFor } from "../../shared/cards";
import { addMonth, todayAR } from "../../shared/dates";

const ACCOUNT_KINDS = [["banco", "Banco"], ["billetera", "Billetera"], ["efectivo", "Efectivo"], ["broker", "Broker"], ["tarjeta", "Tarjeta de crédito"], ["prestamos", "Préstamos"]] as const;
const BUCKETS = [["disponible", "Disponible"], ["invertido", "Invertido"], ["prestado", "Prestado"]] as const;
const CONCEPT_KINDS = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["reintegro", "Reintegro (no cuenta como ingreso)"]] as const;
const closingText = (a: Account) => closingLabel(a.closingDay, a.closingWeekday);
const label = (list: readonly (readonly [string, string])[], v: string | null) => list.find(([k]) => k === v)?.[1] ?? v ?? "";

export function Ajustes({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  // From Cuentas' empty Invertido / Prestado view: open "Nueva cuenta" already set to that bucket, then go back there.
  const q = new URLSearchParams(location.search);
  const preBucket = q.get("nueva") === "cuenta" && ["invertido", "prestado", "disponible"].includes(q.get("bucket") ?? "") ? q.get("bucket")! : null;
  // Which form is open: "account:new", "account:3", "group:new", …
  const [open, setOpen] = useState<string | null>(preBucket ? "account:new" : null);

  const load = () =>
    Promise.all([api<Account[]>("/accounts"), api<Group[]>("/groups"), api<Concept[]>("/concepts")]).then(
      ([a, g, c]) => (setAccounts(a), setGroups(g), setConcepts(c), setLoaded(true)),
      (e) => setError(errText(e)),
    );
  useEffect(() => void load(), []);

  async function save(path: string, id: number | undefined, body: object) {
    await api(id ? `${path}/${id}` : path, { method: id ? "PATCH" : "POST", body });
    setOpen(null);
    await load();
  }

  return (
    <main class="screen">
      <div class="top">
        <div>
          <a href="/cuentas" class="eyebrow">← Cuentas</a>
          <h1>Ajustes</h1>
        </div>
      </div>
      {error && <p class="error" role="alert">{error}</p>}

      <div class="panel settings-group">
        <Section title="Cuentas y tarjetas" status={loaded ? String(accounts.length) : undefined} open={!!preBucket} onAdd={() => setOpen("account:new")}>
          {open === "account:new" && (
            <AccountForm
              accounts={accounts}
              preset={preBucket ? { bucket: preBucket, kind: preBucket === "invertido" ? "broker" : preBucket === "prestado" ? "prestamos" : "banco" } : undefined}
              onCancel={() => setOpen(null)}
              onSave={async (b) => {
                await save("/accounts", undefined, b);
                if (preBucket) navigate(`/cuentas?bucket=${preBucket}`);
              }}
            />
          )}
          <ul class="list">
            {accounts.map((a) =>
              open === `account:${a.id}` ? (
                <li key={a.id}><AccountForm value={a} accounts={accounts} onCancel={() => setOpen(null)} onSave={(b) => save("/accounts", a.id, b)} /></li>
              ) : (
                <li key={a.id}>
                  <button class="item" onClick={() => setOpen(`account:${a.id}`)}>
                    <span class="grow">
                      <span class="title">{a.name}</span>
                      <span class="sub">
                        {label(ACCOUNT_KINDS, a.kind)} · {a.currency}
                        {a.kind === "tarjeta" ? ` · ${closingText(a)}, vence ${a.dueOffsetDays} días después` : ` · ${label(BUCKETS, a.bucket)}`}
                      </span>
                    </span>
                    {!a.active && <span class="badge">inactiva</span>}
                  </button>
                  {a.kind === "tarjeta" && a.active && <CardStatements card={a} />}
                </li>
              ),
            )}
          </ul>
          {!loaded && !error && <Loading><SkList n={3} /></Loading>}
        </Section>

        <Section title="Grupos" status={loaded ? String(groups.length) : undefined} onAdd={() => setOpen("group:new")}>
          <p class="muted" style={{ margin: "0 0 4px" }}>Agrupan conceptos para ver en qué gastás.</p>
          {open === "group:new" && <GroupForm onCancel={() => setOpen(null)} onSave={(b) => save("/groups", undefined, b)} />}
          <ul class="list">
            {groups.map((g) =>
              open === `group:${g.id}` ? (
                <li key={g.id}><GroupForm value={g} onCancel={() => setOpen(null)} onSave={(b) => save("/groups", g.id, b)} /></li>
              ) : (
                <li key={g.id}>
                  <button class="item" onClick={() => setOpen(`group:${g.id}`)}>
                    <span class="grow"><span class="title">{g.name}</span></span>
                    {g.essential && <span class="badge">esencial</span>}
                  </button>
                </li>
              ),
            )}
          </ul>
          {!loaded && !error && <Loading><SkList n={3} /></Loading>}
        </Section>

        <Section title="Conceptos" status={loaded ? String(concepts.length) : undefined} onAdd={() => setOpen("concept:new")}>
          {open === "concept:new" && <ConceptForm groups={groups} accounts={accounts} onCancel={() => setOpen(null)} onSave={(b) => save("/concepts", undefined, b)} />}
          <ul class="list">
            {concepts.map((c) =>
              open === `concept:${c.id}` ? (
                <li key={c.id}><ConceptForm value={c} groups={groups} accounts={accounts} onCancel={() => setOpen(null)} onSave={(b) => save("/concepts", c.id, b)} /></li>
              ) : (
                <li key={c.id}>
                  <button class="item" onClick={() => setOpen(`concept:${c.id}`)}>
                    <span class="grow">
                      <span class="title">{c.name}</span>
                      <span class="sub">
                        {groups.find((g) => g.id === c.groupId)?.name} · {label(CONCEPT_KINDS, c.kind).split(" ")[0]}
                        {c.appliesNextMonth && " · cuenta el mes siguiente"}
                        {c.accountIds.length > 0 && ` · solo ${c.accountIds.map((id) => accounts.find((a) => a.id === id)?.name).filter(Boolean).join(", ")}`}
                      </span>
                    </span>
                    {!c.active && <span class="badge">inactivo</span>}
                  </button>
                </li>
              ),
            )}
          </ul>
          {!loaded && !error && <Loading><SkList n={3} /></Loading>}
        </Section>

        <Inflation />

        <AccountSection email={email} onLogout={onLogout} />
      </div>
    </main>
  );
}

function AccountSection({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  async function logout() {
    await api("/logout", { method: "POST" }).catch(() => {});
    onLogout();
    navigate("/");
  }
  return (
    <Section title="Cuenta">
      <p class="muted" style={{ margin: "0 0 12px", overflowWrap: "anywhere" }}>Ingresaste como <strong style={{ fontFamily: "var(--font-num)" }}>{email}</strong></p>
      {done && <p role="status">Contraseña cambiada. Cerramos la sesión en tus otros dispositivos.</p>}
      <div class="row">
        <button class="btn secondary" onClick={() => (setDone(false), setOpen(true))}>Cambiar contraseña</button>
        <button class="btn danger" onClick={logout}>Cerrar sesión</button>
      </div>
      {open && <PasswordSheet email={email} onClose={() => setOpen(false)} onDone={() => (setOpen(false), setDone(true))} />}
    </Section>
  );
}

function PasswordSheet({ email, onClose, onDone }: { email: string; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ current: "", next: "", again: "" });
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    if (v.next.length < 12) return setError("La nueva contraseña tiene que tener al menos 12 caracteres");
    if (v.next !== v.again) return setError("Las contraseñas nuevas no coinciden");
    if (v.next === v.current) return setError("La nueva contraseña tiene que ser distinta de la actual");
    setBusy(true);
    setError("");
    try {
      await api("/password", { method: "POST", body: { currentPassword: v.current, newPassword: v.next } });
      onDone();
    } catch (x) {
      setError(errText(x));
      setBusy(false);
    }
  }
  const type = (show ? "text" : "password") as "password"; // preact's input types are a union by `type`, so a toggled one needs the cast
  const field = (key: keyof typeof v, text: string, autocomplete: "current-password" | "new-password") => (
    <label class="field">
      <span>{text}</span>
      <input class="input" type={type} autocomplete={autocomplete} required minLength={key === "current" ? 1 : 12} maxLength={500}
        value={v[key]} onInput={(e) => setV({ ...v, [key]: e.currentTarget.value })} />
    </label>
  );
  return (
    <Sheet title="Cambiar contraseña" onClose={onClose}>
      <form onSubmit={submit}>
        {/* Lets password managers tie the new password to this account. */}
        <input type="text" name="username" autocomplete="username" value={email} readOnly hidden />
        {field("current", "Contraseña actual", "current-password")}
        {field("next", "Nueva contraseña (mín. 12)", "new-password")}
        {field("again", "Repetí la nueva", "new-password")}
        <label class="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.currentTarget.checked)} /> Mostrar contraseñas</label>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="row" style={{ marginTop: 12 }}>
          <button type="button" class="btn secondary" onClick={onClose}>Cancelar</button>
          <button class="btn" disabled={busy}>{busy ? "Guardando…" : "Cambiar"}</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Collapsible settings group: native <details>, closed unless `open` (only read on first render). */
/** `status` is the one-word summary shown while the section is collapsed ("4", "Solo gastos"). */
function Section({ title, status, onAdd, open, children }: { title: string; status?: string; onAdd?: () => void; open?: boolean; children: preact.ComponentChildren }) {
  return (
    <details class="settings" open={open}>
      <summary><h2>{title}</h2>{status && <span class="settings-status">{status}</span>}</summary>
      {onAdd && (
        <div class="settings-add">
          <button class="link" onClick={onAdd}>+ Agregar</button>
        </div>
      )}
      {children}
    </details>
  );
}

/** Shared shell for the inline forms: submit runs onSave and shows the API error if it fails. */
function FormShell({ onSave, onCancel, children }: { onSave: () => Promise<void>; onCancel: () => void; children: preact.ComponentChildren }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave();
    } catch (x) {
      setError(errText(x));
      setBusy(false);
    }
  }
  return (
    <form style={{ margin: "8px 0", padding: "4px 0 14px" }} onSubmit={submit}>
      {children}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="row" style={{ marginTop: 14 }}>
        <button type="button" class="btn secondary" onClick={onCancel}>Cancelar</button>
        <button class="btn" disabled={busy}>Guardar</button>
      </div>
    </form>
  );
}

function AccountForm({ value, accounts, preset, onSave, onCancel }: {
  value?: Account; accounts: Account[]; preset?: { bucket: string; kind: string }; onSave: (b: object) => Promise<void>; onCancel: () => void;
}) {
  const [v, setV] = useState({
    name: value?.name ?? "",
    kind: value?.kind ?? preset?.kind ?? "banco",
    bucket: value?.bucket ?? preset?.bucket ?? "disponible",
    currency: value?.currency ?? "ARS",
    closingDay: value?.closingDay ?? 30,
    closingWeekday: value ? value.closingWeekday : 4,
    dueOffsetDays: value?.dueOffsetDays ?? 8,
    paysFromAccountId: value?.paysFromAccountId ?? accounts.find((a) => a.kind !== "tarjeta")?.id ?? 0,
    active: value?.active ?? true,
  });
  const set = (p: Partial<typeof v>) => setV((s) => ({ ...s, ...p }));
  const card = v.kind === "tarjeta";
  const body = card
    ? { name: v.name.trim(), kind: v.kind, currency: v.currency, active: v.active, bucket: null, closingDay: v.closingDay, closingWeekday: v.closingWeekday, dueOffsetDays: v.dueOffsetDays, paysFromAccountId: v.paysFromAccountId }
    : { name: v.name.trim(), kind: v.kind, currency: v.currency, active: v.active, bucket: v.bucket, closingDay: null, closingWeekday: null, dueOffsetDays: null, paysFromAccountId: null };
  const payers = accounts.filter((a) => a.kind !== "tarjeta" && a.id !== value?.id);
  const ruleHint = useRuleHint(value, card ? v : null);
  return (
    <FormShell onSave={() => onSave(body)} onCancel={onCancel}>
      <label class="field"><span>Nombre</span><input class="input" value={v.name} required maxLength={60} onInput={(e) => set({ name: e.currentTarget.value })} /></label>
      <div class="row">
        <label class="field">
          <span>Tipo</span>
          <select class="input" value={v.kind} onChange={(e) => set({ kind: e.currentTarget.value })}>
            {ACCOUNT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label class="field">
          <span>Moneda</span>
          <select class="input" value={v.currency} onChange={(e) => set({ currency: e.currentTarget.value as Account["currency"] })}>
            <option value="ARS">ARS</option>
            <option value="USD">USD</option>
          </select>
        </label>
      </div>
      {card ? (
        <>
          <label class="field">
            <span>Cómo cierra</span>
            <select
              class="input"
              value={v.closingWeekday === null ? "" : closingValue(v.closingDay, v.closingWeekday)}
              onChange={(e) => {
                const o = CLOSING_OPTIONS.find((x) => x.value === e.currentTarget.value);
                set(o ? { closingDay: o.closingDay, closingWeekday: o.closingWeekday } : { closingWeekday: null });
              }}
            >
              {CLOSING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              <option value="">Un día fijo</option>
            </select>
          </label>
          {v.closingWeekday === null && (
            <label class="field"><span>Cierre: día</span><input class="input" type="number" min={1} max={31} required value={v.closingDay} onInput={(e) => set({ closingDay: Number(e.currentTarget.value) })} /></label>
          )}
          <label class="field"><span>Vence: días después del cierre</span><input class="input" type="number" min={1} max={31} required value={v.dueOffsetDays} onInput={(e) => set({ dueOffsetDays: Number(e.currentTarget.value) })} /></label>
          {ruleHint && <p class="muted hint" role="status">{ruleHint}</p>}
          <label class="field">
            <span>Se paga desde</span>
            <select class="input" required value={v.paysFromAccountId || ""} onChange={(e) => set({ paysFromAccountId: Number(e.currentTarget.value) })}>
              <option value="" disabled>Elegí una cuenta…</option>
              {payers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </>
      ) : (
        <label class="field">
          <span>Bolsillo</span>
          <select class="input" value={v.bucket} onChange={(e) => set({ bucket: e.currentTarget.value })}>
            {BUCKETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      )}
      {value && (
        <label class="check"><input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.currentTarget.checked })} /> Activa (desmarcala para ocultarla sin borrar su historial)</label>
      )}
    </FormShell>
  );
}

/** What saving a different closing rule will do, computed like the server does. "" when the rule did not change. */
function useRuleHint(saved: Account | undefined, edited: { closingDay: number; closingWeekday: number | null; dueOffsetDays: number } | null) {
  const [rows, setRows] = useState<Statement[] | null>(null);
  const id = saved?.kind === "tarjeta" ? saved.id : null;
  useEffect(() => {
    if (id) void api<Statement[]>(`/accounts/${id}/statements?from=${addMonth(todayAR().slice(0, 7), -2)}&count=14`).then(setRows, () => {});
  }, [id]);
  if (!id || !edited || !rows) return "";
  const old = { closingDay: saved!.closingDay!, closingWeekday: saved!.closingWeekday, dueOffsetDays: saved!.dueOffsetDays! };
  const next = { closingDay: edited.closingDay, closingWeekday: edited.closingWeekday, dueOffsetDays: edited.dueOffsetDays };
  const valid = (n: number) => Number.isInteger(n) && n >= 1 && n <= 31;
  if (!valid(next.closingDay) || !valid(next.dueOffsetDays)) return "";
  if (next.closingDay === old.closingDay && next.closingWeekday === old.closingWeekday && next.dueOffsetDays === old.dueOffsetDays) return "";
  const overrides = Object.fromEntries(rows.filter((r) => r.overridden).map((r) => [r.month, { closing: r.closingDate, due: r.dueDate }]));
  const today = todayAR();
  const from = ruleChangeFrom(old, next, overrides, today);
  const first = statementDates(next, from);
  const open = statementFor(today, old, overrides);
  return (
    `Rige desde el resumen que cierra el ${shortDate(first.closing)} y vence el ${shortDate(first.due)}. Los anteriores no cambian.` +
    (open === from ? "" : ` El resumen abierto sigue cerrando el ${shortDate(statementDates(old, open, overrides).closing)}; si cierra otro día, cambialo en Próximos resúmenes.`)
  );
}

function GroupForm({ value, onSave, onCancel }: { value?: Group; onSave: (b: object) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(value?.name ?? "");
  const [essential, setEssential] = useState(value?.essential ?? false);
  return (
    <FormShell onSave={() => onSave({ name: name.trim(), essential })} onCancel={onCancel}>
      <label class="field"><span>Nombre</span><input class="input" value={name} required maxLength={60} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label class="check"><input type="checkbox" checked={essential} onChange={(e) => setEssential(e.currentTarget.checked)} /> Esencial</label>
    </FormShell>
  );
}

function ConceptForm({ value, groups, accounts, onSave, onCancel }: { value?: Concept; groups: Group[]; accounts: Account[]; onSave: (b: object) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(value?.name ?? "");
  const [groupId, setGroupId] = useState(value?.groupId ?? groups[0]?.id ?? 0);
  const [kind, setKind] = useState<Concept["kind"]>(value?.kind ?? "gasto");
  const [active, setActive] = useState(value?.active ?? true);
  const [nextMonth, setNextMonth] = useState(value?.appliesNextMonth ?? false);
  const [linked, setLinked] = useState<number[]>(value?.accountIds ?? []);
  // Cards only take gastos; an inactive account stays listed while it is still linked, so it can be unlinked.
  const linkable = accounts.filter((a) => (a.active && (kind === "gasto" || a.kind !== "tarjeta")) || linked.includes(a.id));
  const toggle = (id: number) => setLinked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <FormShell onSave={() => onSave({ name: name.trim(), groupId, kind, active, appliesNextMonth: nextMonth, accountIds: linked.filter((id) => linkable.some((a) => a.id === id)) })} onCancel={onCancel}>
      <label class="field"><span>Nombre</span><input class="input" value={name} required maxLength={60} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <div class="row">
        <label class="field">
          <span>Grupo</span>
          <select class="input" required value={groupId || ""} onChange={(e) => setGroupId(Number(e.currentTarget.value))}>
            <option value="" disabled>{groups.length ? "Elegí…" : "Creá un grupo primero"}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        <label class="field">
          <span>Tipo</span>
          <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as Concept["kind"])}>
            {CONCEPT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      <div class="field">
        <span id={`ca-${value?.id ?? "new"}`}>Cuentas</span>
        <div class="chips wrap" role="group" aria-labelledby={`ca-${value?.id ?? "new"}`}>
          <button type="button" class="chip" aria-pressed={linked.length === 0} onClick={() => setLinked([])}>Todas</button>
          {linkable.map((a) => (
            <button type="button" class="chip" key={a.id} aria-pressed={linked.includes(a.id)} onClick={() => toggle(a.id)}>{a.name}</button>
          ))}
        </div>
        <span class="muted hint">{linked.length ? "Aparece solo en esas cuentas, y esas cuentas muestran solo sus conceptos." : "Aparece en todas las cuentas que no tengan conceptos propios."}</span>
      </div>
      <label class="check">
        <input type="checkbox" checked={nextMonth} onChange={(e) => setNextMonth(e.currentTarget.checked)} /> En el resumen cuenta el mes siguiente (ej. sueldo cobrado a fin de mes)
      </label>
      {value && <label class="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.currentTarget.checked)} /> Activo</label>}
    </FormShell>
  );
}

/** Next statements of a card: dates by rule, editable to match the real statement; installments re-flow on save. */
function CardStatements({ card }: { card: Account }) {
  const [rows, setRows] = useState<Statement[] | null>(null);
  const [error, setError] = useState("");
  const load = () => api<Statement[]>(`/accounts/${card.id}/statements?count=6`).then(setRows, (e) => setError(errText(e)));
  async function run(month: string, init: { method: string; body?: object }) {
    setError("");
    try {
      await api(`/accounts/${card.id}/statements/${month}`, init);
      await load();
    } catch (e) {
      setError(errText(e));
    }
  }
  return (
    <details style={{ margin: "0 0 10px 12px" }} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !rows && load()}>
      <summary class="sub">Próximos resúmenes</summary>
      {error && <p class="error" role="alert">{error}</p>}
      {!rows && !error && <Loading><SkList n={3} /></Loading>}
      {rows?.map((r) => <StatementRow key={`${r.month}${r.closingDate}${r.dueDate}`} row={r} dueOffsetDays={card.dueOffsetDays!} onSave={(b) => run(r.month, { method: "PUT", body: b })} onReset={() => run(r.month, { method: "DELETE" })} />)}
    </details>
  );
}

const fmtPct = (bp: number) => (bp / 100).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
/** "2,35" → 235 basis points; null when it isn't a number. */
const parsePct = (v: string) => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() && Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** Monthly inflation: refreshed daily from the BCRA; a month can be typed by hand, and a typed value always wins. */
function Inflation() {
  const [st, setSt] = useState<InflationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [adjust, setAdjust] = useState<InflationAdjust | null>(null);
  useEffect(() => void api<InflationState>("/inflation").then(setSt, (e) => setError(errText(e))), []);

  async function run(init: { method: string; body?: object }, path = "/inflation") {
    setBusy(true);
    setError("");
    try {
      setSt(await api<InflationState>(path, init));
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  // One line per month: the published CPI if there is one, else the REM expectation.
  const months = [...new Set(st?.rows.map((r) => r.month))].sort().reverse().slice(0, 18);
  const pick = (m: string) => st!.rows.find((r) => r.month === m && r.kind === "real") ?? st!.rows.find((r) => r.month === m)!;
  const checked = st?.checkedAt ? new Date(st.checkedAt).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : "nunca";

  return (
    <Section title="Inflación" status={ADJUST.find((o) => o.value === adjust)?.status} open={new URLSearchParams(location.search).get("seccion") === "inflacion"} onAdd={() => setAdding(true)}>
      <div>
        <RealToggle />
        <AdjustPicker onMode={setAdjust} />
        <p class="muted">Fuente: {st?.source ?? "…"}. Última consulta: {checked}</p>
        {st?.error && <p class="error" role="alert">La última actualización falló ({st.error}); se mantienen los datos anteriores.</p>}
        {error && <p class="error" role="alert">{error}</p>}
        <button type="button" class="btn secondary" disabled={busy} onClick={() => run({ method: "POST" }, "/inflation/refresh")}>
          {busy ? "Actualizando…" : "Actualizar ahora"}
        </button>
        {adding && <InflationForm onCancel={() => setAdding(false)} onSave={async (b) => (await run({ method: "PUT", body: b })) && setAdding(false)} />}
        <ul class="bars" style={{ marginTop: 12 }}>
          {st &&
            months.map((m) => {
              const r = pick(m);
              return (
                <InflationRowView
                  key={`${m}${r.kind}${r.pctBp}${r.source}`}
                  row={r}
                  onSave={(pctBp) => run({ method: "PUT", body: { month: r.month, kind: r.kind, pctBp } })}
                />
              );
            })}
        </ul>
        {!st && !error && <Loading><SkBars n={6} /></Loading>}
      </div>
    </Section>
  );
}

const ADJUST: { value: InflationAdjust; label: string; status: string }[] = [
  { value: "none", label: "Ninguno", status: "Sin ajuste" },
  { value: "gastos", label: "Solo gastos", status: "Solo gastos" },
  { value: "ingresos", label: "Solo ingresos", status: "Solo ingresos" },
  { value: "ambos", label: "Ambos", status: "Gastos e ingresos" },
];

/** Per-user: which future recurring amounts follow inflation in Inicio, Proyección and Agenda. */
function AdjustPicker({ onMode }: { onMode: (m: InflationAdjust) => void }) {
  const [mode, setModeState] = useState<InflationAdjust | null>(null);
  const setMode = (m: InflationAdjust | null) => (setModeState(m), m && onMode(m));
  const [error, setError] = useState("");
  useEffect(() => void api<{ inflationAdjust: InflationAdjust }>("/settings").then((s) => setMode(s.inflationAdjust), (e) => setError(errText(e))), []);
  async function pick(v: InflationAdjust) {
    const before = mode;
    setMode(v);
    setError("");
    try {
      await api("/settings", { method: "PUT", body: { inflationAdjust: v } });
    } catch (e) {
      setMode(before);
      setError(errText(e));
    }
  }
  return (
    <div class="field" style={{ marginTop: 16 }}>
      <span id="adj-l">Ajustar por inflación</span>
      <div class="seg" role="group" aria-labelledby="adj-l">
        {ADJUST.map((o) => (
          <button key={o.value} type="button" aria-pressed={mode === o.value} disabled={mode === null} onClick={() => pick(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      <Explain title="¿Qué cambia?">Ajusta los recurrentes futuros por la inflación (IPC real o REM). Cuotas y previstos puntuales no cambian. {REAL_HELP}</Explain>
      {error && <p class="error" role="alert">{error}</p>}
    </div>
  );
}

function InflationRowView({ row, onSave }: { row: InflationState["rows"][number]; onSave: (pctBp: number | null) => void }) {
  const [v, setV] = useState(fmtPct(row.pctBp));
  const bp = parsePct(v);
  const dirty = bp !== null && bp !== row.pctBp;
  return (
    <li>
      <span class="title">
        {monthLabel(row.month)}{" "}
        <span class={`badge ${row.kind === "rem" ? "gray" : ""}`}>{row.source === "manual" ? "a mano" : row.kind === "real" ? "IPC" : "esperada (REM)"}</span>
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input class="input" style={{ width: 96, height: 44 }} inputMode="decimal" aria-label={`Inflación de ${monthLabel(row.month)} en %`} value={v} onInput={(e) => setV(e.currentTarget.value)} />
        %
        {dirty && <button type="button" class="link" onClick={() => onSave(bp)}>Guardar</button>}
        {!dirty && row.source === "manual" && <button type="button" class="link" onClick={() => onSave(null)}>Quitar</button>}
      </span>
    </li>
  );
}

function InflationForm({ onSave, onCancel }: { onSave: (b: object) => Promise<unknown>; onCancel: () => void }) {
  const [month, setMonth] = useState("");
  const [kind, setKind] = useState<"real" | "rem">("real");
  const [v, setV] = useState("");
  return (
    <FormShell onSave={async () => void (await onSave({ month, kind, pctBp: parsePct(v) }))} onCancel={onCancel}>
      <div class="row">
        <label class="field"><span>Mes</span><input class="input" type="month" required value={month} onInput={(e) => setMonth(e.currentTarget.value)} /></label>
        <label class="field">
          <span>Tipo</span>
          <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as "real" | "rem")}>
            <option value="real">IPC (real)</option>
            <option value="rem">Esperada</option>
          </select>
        </label>
      </div>
      <label class="field"><span>Inflación del mes (%)</span><input class="input" inputMode="decimal" required placeholder="2,3" value={v} onInput={(e) => setV(e.currentTarget.value)} /></label>
    </FormShell>
  );
}
