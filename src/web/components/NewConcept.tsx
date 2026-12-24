// Creator for a missing concept, shown inside the concept sheet of "Nuevo movimiento" so nothing typed there is lost.
import { useEffect, useRef, useState } from "preact/hooks";
import { linksForNew, nameClash, onlyGroup } from "../../shared/entry";
import { api, errText, type Account, type Concept, type Group } from "../api";
import { enterKey } from "../keyboard";

export function NewConcept({ initialName, kinds, concepts, offered, groups, account, reloadGroups, onGroup, onCreated, onPick, onBack, confirmBack }: {
  initialName: string;
  /** Concept kinds of the movement being entered: gasto, or ingreso and reintegro. */
  kinds: Concept["kind"][];
  concepts: Concept[];
  offered: Concept[];
  /** Null when /groups failed. */
  groups: Group[] | null;
  account: Account | undefined;
  reloadGroups: () => void;
  onGroup: (g: Group) => void;
  onCreated: (c: Concept) => void;
  onPick: (id: number) => void;
  onBack: (name: string) => void;
  /** "Volver" closes the sheet, so typed text is asked about first. */
  confirmBack: boolean;
}) {
  const pool = concepts.filter((c) => c.active && kinds.includes(c.kind));
  const [name, setName] = useState(initialName);
  const [kind, setKind] = useState(kinds[0]!);
  const [groupId, setGroupId] = useState(() => onlyGroup(pool));
  const [groupName, setGroupName] = useState("");
  const [errs, setErrs] = useState<{ nombre?: string; grupo?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const saving = useRef(false); // state updates too late to stop a double tap
  const alive = useRef(true);
  const nameRef = useRef<HTMLInputElement>(null);
  const accountIds = linksForNew(pool, account?.id ?? null);

  useEffect(() => {
    nameRef.current?.focus();
    return () => void (alive.current = false);
  }, []);

  function show(found: typeof errs) {
    setErrs(found);
    const first = found.nombre ? "nc-nombre" : found.grupo ? "nc-grupo" : "";
    if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
  }

  async function submit(ev: Event) {
    ev.preventDefault();
    if (saving.current || !groups) return;
    const clash = nameClash(name, concepts, offered, kinds);
    if (clash && "pick" in clash) return onPick(clash.pick.id);
    const found: typeof errs = {};
    if (!name.trim()) found.nombre = "Poné un nombre.";
    else if (clash) found.nombre = clash.message;
    if (groups.length === 0 ? !groupName.trim() : !groups.some((g) => g.id === groupId)) found.grupo = groups.length === 0 ? "Poné el nombre del grupo." : "Elegí un grupo.";
    if (found.nombre || found.grupo) return show(found);
    show({});
    saving.current = true;
    setBusy(true);
    let group = groups.length ? groupId : null;
    try {
      if (group === null) {
        const g = await api<Group>("/groups", { method: "POST", body: { name: groupName.trim() } });
        onGroup(g);
        setGroupId(g.id);
        group = g.id;
      }
      const c = await api<Concept>("/concepts", { method: "POST", body: { name: name.trim(), groupId: group, kind, accountIds } });
      onCreated(c);
      if (alive.current) onPick(c.id); // dismissed meanwhile: created, but not chosen behind the user's back
    } catch (x) {
      saving.current = false;
      setBusy(false);
      show({ form: errText(x) });
    }
  }

  const invalid = (f: "nombre" | "grupo") => (errs[f] ? { "aria-invalid": true, "aria-describedby": `nc-${f}-err` } : {});
  const errOf = (f: "nombre" | "grupo") => errs[f] && <p class="error" id={`nc-${f}-err`} role="alert">{errs[f]}</p>;

  return (
    <form onSubmit={submit} noValidate>
      <label class="field">
        <span>Nombre</span>
        <input id="nc-nombre" ref={nameRef} class="input" autoFocus maxLength={80} autocomplete="off" value={name} onInput={(e) => setName(e.currentTarget.value)} {...enterKey()} {...invalid("nombre")} />
        {errOf("nombre")}
      </label>

      {!groups ? (
        <div class="load-error">
          <p class="error" role="alert">No se pudieron cargar los grupos.</p>
          <button type="button" class="btn secondary" onClick={reloadGroups}>Reintentar</button>
        </div>
      ) : groups.length === 0 ? (
        <label class="field">
          <span>Grupo</span>
          <input id="nc-grupo" class="input" maxLength={80} autocomplete="off" placeholder="Casa, Salidas…" value={groupName} onInput={(e) => setGroupName(e.currentTarget.value)} {...enterKey()} {...invalid("grupo")} />
          {errOf("grupo")}
        </label>
      ) : (
        <div class="field">
          <span id="nc-grupo-l">Grupo</span>
          <div id="nc-grupo" class="chips wrap" role="group" aria-labelledby="nc-grupo-l" tabIndex={-1} {...invalid("grupo")}>
            {groups.map((g) => (
              <button type="button" class="chip" key={g.id} aria-pressed={g.id === groupId} onClick={() => setGroupId(g.id)}>{g.name}</button>
            ))}
          </div>
          {errOf("grupo")}
        </div>
      )}

      {kinds.length > 1 && (
        <div class="field">
          <span id="nc-tipo-l">Tipo</span>
          <div class="seg" role="group" aria-labelledby="nc-tipo-l" aria-describedby="nc-tipo-hint">
            {kinds.map((k) => (
              <button type="button" key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{k === "ingreso" ? "Ingreso" : "Reintegro"}</button>
            ))}
          </div>
          <p class="muted hint" id="nc-tipo-hint">Reintegro: plata que te devuelven. No cuenta como ingreso.</p>
        </div>
      )}

      {account && accountIds.length > 0 && <p class="muted hint">Va a aparecer solo en {account.name}.</p>}
      {errs.form && <p class="error" role="alert">{errs.form}</p>}
      <button class="btn block" disabled={busy || !groups}>{busy ? "Creando…" : "Crear y elegir"}</button>
      <button type="button" class="link" style={{ width: "100%", marginTop: 4 }} onClick={() => (!confirmBack || !(name.trim() || groupName.trim()) || confirm("¿Descartar lo que escribiste?")) && onBack(name)}>Volver</button>
    </form>
  );
}
