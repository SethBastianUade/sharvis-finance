// Tiny history router: the Worker's SPA fallback serves index.html for any non-/api path, so real URLs work on reload.
import { useEffect, useState } from "preact/hooks";

/** True once the app has pushed a screen of its own, so history.back() stays inside the app. */
export let inAppHistory = false;

export function navigate(path: string, state?: unknown) {
  inAppHistory = true;
  history.pushState(state ?? null, "", path);
  scrollTo(0, 0); // a new screen starts at the top, not at the previous screen's scroll
  dispatchEvent(new PopStateEvent("popstate"));
}

/** The current path with its query ("/cuentas?bucket=invertido"), so a change of query alone re-renders too. */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return path;
}

/** Intercepts clicks on internal links so they don't reload the page. */
export function onLinkClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a || a.origin !== location.origin || a.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  navigate(a.pathname + a.search);
}

export interface FlashMsg {
  text: string;
  /** Offers "Deshacer". */
  undo?: () => Promise<unknown>;
  /** A check icon, for a saved movement. */
  check?: boolean;
}

/** A short "Guardado"-style message shown by App, which survives the screen change that usually follows. */
export const flash = (text: string, undo?: FlashMsg["undo"], check?: boolean) =>
  dispatchEvent(new CustomEvent<FlashMsg>("flash", { detail: { text, undo, check } }));
