import "./styles.css";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, errText, setUnauthorizedHandler } from "./api";
import { navigate, onLinkClick, usePath } from "./router";
import { Movimientos } from "./screens/Movimientos";
import { Cargar } from "./screens/Cargar";
import { Ajustes } from "./screens/Ajustes";

type Me = { id: number; email: string };

function App() {
  const path = usePath();
  // undefined = still checking the session, null = logged out.
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null));
    api<Me>("/me").then(setMe, () => setMe(null));
  }, []);

  if (me === undefined) return null;
  if (me === null) return <Login onDone={setMe} />;

  const edit = path.match(/^\/cargar\/(\d+)$/);
  return (
    <div onClick={onLinkClick}>
      {path === "/movimientos" ? (
        <Movimientos />
      ) : path === "/cargar" || edit ? (
        <Cargar key={path} editId={edit ? Number(edit[1]) : null} />
      ) : path === "/ajustes" ? (
        <Ajustes />
      ) : (
        <Inicio email={me.email} onLogout={() => setMe(null)} />
      )}
      <Nav path={path} />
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
    <main class="screen" style={{ paddingTop: "18vh" }}>
      <h1>Sharvis Finance</h1>
      <p class="muted">Ingresá para ver tus finanzas.</p>
      <form onSubmit={submit}>
        <label class="field">
          <span>Email</span>
          <input class="input" name="email" type="email" autocomplete="username" required />
        </label>
        <label class="field">
          <span>Contraseña</span>
          <input class="input" name="password" type="password" autocomplete="current-password" required />
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="btn block" disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button>
      </form>
    </main>
  );
}

function Inicio({ email, onLogout }: { email: string; onLogout: () => void }) {
  async function logout() {
    await api("/logout", { method: "POST" }).catch(() => {});
    onLogout();
    navigate("/");
  }
  return (
    <main class="screen">
      <div class="top">
        <h1>Inicio</h1>
        <button class="link" onClick={logout}>Salir</button>
      </div>
      <section class="card">
        <h2>Resumen</h2>
        <p class="muted" style={{ margin: 0 }}>
          Los indicadores (disponible, hasta cuándo te alcanza, vencimientos) llegan en la etapa (d). Mientras tanto podés cargar y revisar movimientos.
        </p>
      </section>
      <p class="muted">Sesión iniciada como {email}</p>
    </main>
  );
}

const icons = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="9" />
    </>
  ),
};
const Icon = ({ d }: { d: keyof typeof icons }) => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {icons[d]}
  </svg>
);

function Nav({ path }: { path: string }) {
  const cur = (p: string) => (path === p ? "page" : undefined);
  return (
    <nav class="nav" aria-label="Principal">
      <a href="/" aria-current={cur("/")}><Icon d="home" />Inicio</a>
      <a href="/movimientos" aria-current={cur("/movimientos")}><Icon d="list" />Movimientos</a>
      <a href="/cargar" aria-label="Cargar movimiento" aria-current={cur("/cargar")}>
        <span class="plus">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </span>
      </a>
      <a href="/ajustes" aria-current={cur("/ajustes")}><Icon d="gear" />Ajustes</a>
    </nav>
  );
}

render(<App />, document.getElementById("app")!);
