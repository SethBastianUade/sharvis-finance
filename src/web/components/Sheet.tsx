import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";

/** A native modal dialog: focus trap, Escape and backdrop come with it. Rises from the bottom on phones (styles.css). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const typed = useRef(false);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    // Callers close by unmounting, which skips the dialog's own focus return; this runs once it is out of the DOM.
    return () => opener?.focus({ preventScroll: true });
  }, []);
  // A form that is gone (the concept creator after "Volver") has nothing left to lose.
  const mayClose = () => !typed.current || !ref.current?.querySelector("form") || confirm("¿Descartar lo que escribiste?");
  // Only this sheet's own form counts: a picker nested in it has its own dialog, and its search box is not data.
  const track = (e: Event) => {
    const el = e.target as Element;
    if (el.closest("dialog") === ref.current && ref.current?.querySelector("form")?.contains(el)) typed.current = true;
  };
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onInput={track}
      onChange={track}
      onCancel={(e) => e.target === ref.current && e.cancelable && !mayClose() && e.preventDefault()}
      onKeyDown={(e) => {
        // Chrome ignores a prevented `cancel` on a second Escape; preventing the keydown always holds.
        if (e.key !== "Escape" || !typed.current || (e.target as Element).closest("dialog") !== ref.current) return;
        e.preventDefault();
        if (mayClose()) onClose();
      }}
      onClick={(e) => {
        // The dialog's own padding also targets the dialog: only a point outside its box is the backdrop.
        if (e.target !== ref.current) return;
        const r = ref.current!.getBoundingClientRect();
        const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (outside && mayClose()) onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
