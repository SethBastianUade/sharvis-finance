import type { ComponentChildren } from "preact";
import { useKeyboard } from "../keyboard";

/** Sticky bottom bar of the entry forms. It rides above the keyboard and offers "Listo" while a text field is focused. */
export function SaveBar({ error, busy, saving = busy, label, children }: { error: string; busy: boolean; saving?: boolean; label: string; children?: ComponentChildren }) {
  const typing = useKeyboard();
  return (
    // mousedown would blur the field and re-layout the bar before the click lands; keeping focus makes Guardar a one-tap action
    <div class="savebar" onMouseDown={(ev) => ev.preventDefault()}>
      {error && <p class="error" role="alert">{error}</p>}
      {typing && <button type="button" class="link" aria-label="Cerrar teclado" onClick={() => (document.activeElement as HTMLElement | null)?.blur()}>Listo</button>}
      {children}
      <button class="btn grow" disabled={busy}>{saving ? "Guardando…" : label}</button>
    </div>
  );
}
