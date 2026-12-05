// Tiny history router: the Worker's SPA fallback serves index.html for any non-/api path, so real URLs work on reload.
import { useEffect, useState } from "preact/hooks";

export function navigate(path: string, state?: unknown) {
  history.pushState(state ?? null, "", path);
  scrollTo(0, 0); // a new screen starts at the top, not at the previous screen's scroll
  dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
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
