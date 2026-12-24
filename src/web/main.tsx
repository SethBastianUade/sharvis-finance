import "./styles.css";
import { Fragment, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, ApiError, errText, retry, setRetryHandler, setStaleHandler, setUnauthorizedHandler } from "./api";
import { flash, onLinkClick, usePath, type FlashMsg } from "./router";
import { Movimientos } from "./screens/Movimientos";
import { Cargar } from "./screens/Cargar";
import { Ajustes } from "./screens/Ajustes";
import { Inicio } from "./screens/Inicio";
import { Agenda } from "./screens/Agenda";
import { Cuentas } from "./screens/Cuentas";
import { Gastos } from "./screens/Gastos";
import { LoadError } from "./components/LoadError";
import { Icon } from "./components/Icon";
import { RadialShader } from "./components/RadialShader";
import { Proyeccion } from "./screens/Proyeccion";
import { Cobertura } from "./screens/Cobertura";
import { Inversiones } from "./screens/Inversiones";

type Me = { id: number; email: string };

function App() {
  const full = usePath();
  const path = full.split("?")[0]!;
  // undefined = still checking the session, null = logged out.
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [gen, setGen] = useState(0); // bumped by "Reintentar" and "Deshacer" to re-mount the screen

  const [meError, setMeError] = useState("");
  const [stale, setStale] = useState(false); // the screen shows cached data whose refresh failed

  // Only a 401 means logged out; anything else is a failure to reach the server.
  const loadMe = () => {
    setMeError("");
    api<Me>("/me").then(setMe, (e) => (e instanceof ApiError && e.status === 401 ? setMe(null) : setMeError(errText(e))));
  };

  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null));
    setRetryHandler(() => (setStale(false), setGen((g) => g + 1)));
    setStaleHandler(setStale);
    loadMe();
  }, []);
  useEffect(() => setStale(false), [path]);

  if (me === undefined)
    return meError ? (
      <main class="screen">
        <h1>Sharvis</h1>
        <LoadError msg={meError} onRetry={loadMe} />
      </main>
    ) : null;
  if (me === null) return <Login onDone={setMe} />;

  const edit = path.match(/^\/cargar\/(\d+)$/);
  const acct = path.match(/^\/cuentas\/(\d+)$/);
  return (
    <div onClick={onLinkClick}>
      <Fragment key={gen}>
      {path === "/movimientos" ? (
        <Movimientos key={path} />
      ) : acct ? (
        <Movimientos key={path} accountId={acct[1]!} />
      ) : path === "/inversiones" || (path === "/cuentas" && full.includes("bucket=invertido")) ? (
        <Inversiones />
      ) : path === "/cuentas" ? (
        <Cuentas key={full} />
      ) : path === "/gastos" ? (
        <Gastos />
      ) : path === "/proyeccion" ? (
        <Proyeccion />
      ) : path === "/cobertura" ? (
        <Cobertura />
      ) : path === "/cargar" || edit ? (
        <Cargar key={path} editId={edit ? Number(edit[1]) : null} />
      ) : path === "/agenda" ? (
        <Agenda />
      ) : path === "/ajustes" ? (
        <Ajustes key={full} email={me.email} onLogout={() => setMe(null)} />
      ) : (
        <Inicio userId={me.id} />
      )}
      </Fragment>
      {/* Cargar has its own save bar where the nav would sit. */}
      {!(path === "/cargar" || edit) && <Nav path={path} />}
      <Flash stale={stale && !(path === "/cargar" || edit)} />
    </div>
  );
}

let flashes = 0; // keys each toast, so a repeated text is announced again

function Flash({ stale }: { stale: boolean }) {
  const [toast, setToast] = useState<(FlashMsg & { at: number; running?: boolean }) | null>(null);
  useEffect(() => {
    const on = (e: Event) => setToast({ ...(e as CustomEvent<FlashMsg>).detail, at: ++flashes });
    addEventListener("flash", on);
    return () => removeEventListener("flash", on);
  }, []);
  useEffect(() => {
    if (!toast || toast.running) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 2500);
    return () => clearTimeout(t);
  }, [toast]);
  async function undo(msg: FlashMsg & { at: number }) {
    setToast({ ...msg, running: true });
    try {
      await msg.undo!();
      // A later save keeps its own toast and Deshacer; a failure below still replaces it, so it is never silent.
      setToast((t) => (t?.at === msg.at ? { text: "Deshecho", at: ++flashes } : t));
      // Re-mounting the entry form would lose what is being typed.
      if (!location.pathname.startsWith("/cargar")) retry();
    } catch (x) {
      flash(errText(x));
    }
  }
  return (
    <div class="toast-wrap" role="status" aria-live="polite" style={{ display: "grid", gap: "8px" }}>
      {stale && (
        <div class="toast">
          <span class="grow">No se pudo actualizar: ves datos guardados.</span>
          <button type="button" class="link" onClick={retry}>Reintentar</button>
        </div>
      )}
      {toast && (
        // Keeping focus: a blur would close the keyboard and move the toast under the finger.
        <div class="toast" key={toast.at} onMouseDown={(ev) => ev.preventDefault()}>
          {toast.check && (
            <svg class="pos" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
              <path d="m5 12 5 5 9-10" />
            </svg>
          )}
          <span class="grow toast-text">{toast.text}</span>
          {toast.undo && <button type="button" class="link" disabled={toast.running} onClick={() => undo(toast)}>Deshacer</button>}
        </div>
      )}
    </div>
  );
}

function Login({ onDone }: { onDone: (me: Me) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault();
    const f = new FormData(e.currentTarget as HTMLFormElement);
    setBusy(true);
    setError("");
    try {
      await api("/login", { method: "POST", body: { email: f.get("email"), password: f.get("password") } });
      onDone(await api<Me>("/me"));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main class="login">
      <RadialShader />
      <form onSubmit={submit}>
        <h1>Sharvis</h1>
        <label class="field">
          <span class="sr-only">Email</span>
          <input class="input" name="email" type="email" autocomplete="username" placeholder="Email" required />
        </label>
        <label class="field">
          <span class="sr-only">Contraseña</span>
          <input class="input" name="password" type="password" autocomplete="current-password" placeholder="Contraseña" required />
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button>
      </form>
    </main>
  );
}

function Nav({ path }: { path: string }) {
  const cur = (p: string) =>
    path === p || (p === "/cuentas" && (path.startsWith("/cuentas/") || path === "/inversiones" || path === "/ajustes")) || (p === "/" && (path === "/gastos" || path === "/proyeccion" || path === "/cobertura")) ? "page" : undefined;
  return (
    <nav class="nav" aria-label="Principal">
      <a href="/" aria-current={cur("/")}><Icon name="home" />Inicio</a>
      <a href="/movimientos" aria-current={cur("/movimientos")}><Icon name="list" />Movimientos</a>
      <a href="/cargar" aria-label="Cargar movimiento" aria-current={cur("/cargar")}>
        <span class="plus">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </span>
      </a>
      <a href="/agenda" aria-current={cur("/agenda")}><Icon name="calendar" />Agenda</a>
      <a href="/cuentas" aria-current={cur("/cuentas")}><Icon name="wallet" />Cuentas</a>
    </nav>
  );
}

render(<App />, document.getElementById("app")!);
