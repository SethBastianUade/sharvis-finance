import { useEffect, useState } from "preact/hooks";
import { api, errText, type Account, type Concept, type Group } from "../api";

const ACCOUNT_KINDS = [["banco", "Banco"], ["billetera", "Billetera"], ["efectivo", "Efectivo"], ["broker", "Broker"], ["tarjeta", "Tarjeta de crédito"], ["prestamos", "Préstamos"]] as const;
const BUCKETS = [["disponible", "Disponible"], ["invertido", "Invertido"], ["prestado", "Prestado"]] as const;
const CONCEPT_KINDS = [["gasto", "Gasto"], ["ingreso", "Ingreso"], ["reintegro", "Reintegro (no cuenta como ingreso)"]] as const;
const label = (list: readonly (readonly [string, string])[], v: string | null) => list.find(([k]) => k === v)?.[1] ?? v ?? "";

export function Ajustes() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [error, setError] = useState("");
  // Which form is open: "account:new", "account:3", "group:new", …
  const [open, setOpen] = useState<string | null>(null);

  const load = () =>
    Promise.all([api<Account[]>("/accounts"), api<Group[]>("/groups"), api<Concept[]>("/concepts")]).then(
      ([a, g, c]) => (setAccounts(a), setGroups(g), setConcepts(c)),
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
      <h1>Ajustes</h1>
      {error && <p class="error" role="alert">{error}</p>}

      <Section title="Cuentas y tarjetas" onAdd={() => setOpen("account:new")}>
        {open === "account:new" && <AccountForm accounts={accounts} onCancel={() => setOpen(null)} onSave={(b) => save("/accounts", undefined, b)} />}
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
                      {a.kind === "tarjeta" ? ` · cierra ${a.closingDay}, vence ${a.dueDay}` : ` · ${label(BUCKETS, a.bucket)}`}
                    </span>
                  </span>
                  {!a.active && <span class="badge gray">inactiva</span>}
                </button>
              </li>
            ),
          )}
        </ul>
      </Section>

      <Section title="Grupos" onAdd={() => setOpen("group:new")}>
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
      </Section>

      <Section title="Conceptos" onAdd={() => setOpen("concept:new")}>
        {open === "concept:new" && <ConceptForm groups={groups} onCancel={() => setOpen(null)} onSave={(b) => save("/concepts", undefined, b)} />}
        <ul class="list">
          {concepts.map((c) =>
            open === `concept:${c.id}` ? (
              <li key={c.id}><ConceptForm value={c} groups={groups} onCancel={() => setOpen(null)} onSave={(b) => save("/concepts", c.id, b)} /></li>
            ) : (
              <li key={c.id}>
                <button class="item" onClick={() => setOpen(`concept:${c.id}`)}>
                  <span class="grow">
                    <span class="title">{c.name}</span>
                    <span class="sub">{groups.find((g) => g.id === c.groupId)?.name} · {label(CONCEPT_KINDS, c.kind).split(" ")[0]}</span>
                  </span>
                  {!c.active && <span class="badge gray">inactivo</span>}
                </button>
              </li>
            ),
          )}
        </ul>
      </Section>
    </main>
  );
}

function Section({ title, onAdd, children }: { title: string; onAdd: () => void; children: preact.ComponentChildren }) {
  return (
    <section style={{ marginTop: 22 }}>
      <div class="top">
        <h2 style={{ margin: 0 }}>{title}</h2>
        <button class="link" onClick={onAdd}>+ Agregar</button>
      </div>
      {children}
    </section>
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
    <form class="card" style={{ margin: "8px 0", padding: "4px 0 14px", background: "transparent" }} onSubmit={submit}>
      {children}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="row" style={{ marginTop: 14 }}>
        <button type="button" class="btn secondary" onClick={onCancel}>Cancelar</button>
        <button class="btn" disabled={busy}>Guardar</button>
      </div>
    </form>
  );
}

function AccountForm({ value, accounts, onSave, onCancel }: { value?: Account; accounts: Account[]; onSave: (b: object) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState({
    name: value?.name ?? "",
    kind: value?.kind ?? "banco",
    bucket: value?.bucket ?? "disponible",
    currency: value?.currency ?? "ARS",
    closingDay: value?.closingDay ?? 28,
    dueDay: value?.dueDay ?? 10,
    paysFromAccountId: value?.paysFromAccountId ?? accounts.find((a) => a.kind !== "tarjeta")?.id ?? 0,
    active: value?.active ?? true,
  });
  const set = (p: Partial<typeof v>) => setV((s) => ({ ...s, ...p }));
  const card = v.kind === "tarjeta";
  const body = card
    ? { name: v.name.trim(), kind: v.kind, currency: v.currency, active: v.active, bucket: null, closingDay: v.closingDay, dueDay: v.dueDay, paysFromAccountId: v.paysFromAccountId }
    : { name: v.name.trim(), kind: v.kind, currency: v.currency, active: v.active, bucket: v.bucket, closingDay: null, dueDay: null, paysFromAccountId: null };
  const payers = accounts.filter((a) => a.kind !== "tarjeta" && a.id !== value?.id);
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
          <div class="row">
            <label class="field"><span>Día de cierre</span><input class="input" type="number" min={1} max={31} required value={v.closingDay} onInput={(e) => set({ closingDay: Number(e.currentTarget.value) })} /></label>
            <label class="field"><span>Día de vencimiento</span><input class="input" type="number" min={1} max={31} required value={v.dueDay} onInput={(e) => set({ dueDay: Number(e.currentTarget.value) })} /></label>
          </div>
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

function ConceptForm({ value, groups, onSave, onCancel }: { value?: Concept; groups: Group[]; onSave: (b: object) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(value?.name ?? "");
  const [groupId, setGroupId] = useState(value?.groupId ?? groups[0]?.id ?? 0);
  const [kind, setKind] = useState<Concept["kind"]>(value?.kind ?? "gasto");
  const [active, setActive] = useState(value?.active ?? true);
  return (
    <FormShell onSave={() => onSave({ name: name.trim(), groupId, kind, active })} onCancel={onCancel}>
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
      {value && <label class="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.currentTarget.checked)} /> Activo</label>}
    </FormShell>
  );
}
