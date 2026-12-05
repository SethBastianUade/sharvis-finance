import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

// Stage (a) placeholder: proves the static shell is served and the API + D1 answer. Screens arrive in stage (b).
function App() {
  const [status, setStatus] = useState("Consultando la API…");
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json() as Promise<{ ok: boolean; tables: number }>)
      .then((h) => setStatus(h.ok ? `API ok · ${h.tables} tablas en D1` : "API con error"))
      .catch(() => setStatus("No responde la API"));
  }, []);
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 24, color: "#16171a" }}>
      <h1 style={{ fontSize: 26, margin: 0 }}>Sharvis Finance</h1>
      <p style={{ color: "#5b5f66" }}>{status}</p>
    </main>
  );
}

render(<App />, document.getElementById("app")!);
