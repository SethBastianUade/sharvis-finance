import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";

/** A native modal dialog: focus trap, Escape and backdrop come with it. Rises from the bottom on phones (styles.css). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
