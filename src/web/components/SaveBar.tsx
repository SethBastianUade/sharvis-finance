import type { ComponentChildren } from "preact";
import { useKeyboard } from "../keyboard";

/** Sticky bottom bar of the entry forms. It rides above the keyboard and offers "Listo" while a text field is focused. */
export function SaveBar({ error, busy, label, children }: { error: string; busy: boolean; label: string; children?: ComponentChildren }) {
  const typing = useKeyboard();
  return (
    // mousedown would blur the field and re-layout the bar before the click lands; keeping focus makes Guardar a one-tap action
    <div class="savebar" onMouseDown={(ev) => ev.preventDefault()}>
      {error && <p class="error" role="alert">{error}</p>}
      {children}
      {typing && <button type="button" class="btn secondary" aria-label="Cerrar teclado" onClick={() => (document.activeElement as HTMLElement | null)?.blur()}>Listo</button>}
      <button class="btn grow" disabled={busy}>{busy ? "Guardando…" : label}</button>
    </div>
  );
}
