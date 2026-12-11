// Soft keyboard helpers for the entry forms (iOS shows no Done key on decimal keypads, and the keyboard hides the save bar).
import { useEffect, useState } from "preact/hooks";

/** Pixels of the layout viewport covered by the on-screen keyboard (0 when closed, on desktop, or without visualViewport). */
export function keyboardInset(innerHeight: number, vvHeight: number, vvOffsetTop: number): number {
  return Math.max(0, Math.round(innerHeight - (vvHeight + vvOffsetTop)));
}

// Fields that open a keyboard; selects, dates and checkboxes do not.
const TEXT = "textarea, input:not([type=checkbox]):not([type=radio]):not([type=date]):not([type=button]):not([type=submit])";
const isText = (el: unknown): el is HTMLElement => el instanceof HTMLElement && el.matches(TEXT);

/** Props for a text field: Enter never submits the form; it moves to `nextId` ("next" key) or just closes the keyboard ("done"). */
export function enterKey(nextId?: string) {
  return {
    enterKeyHint: nextId ? "next" : "done",
    onKeyDown: (ev: KeyboardEvent) => {
      if (ev.key !== "Enter" || ev.isComposing) return;
      ev.preventDefault();
      const next = nextId ? document.getElementById(nextId) : null;
      if (next) next.focus();
      else (ev.currentTarget as HTMLElement).blur();
    },
  } as const;
}

/** Tracks the keyboard: publishes its height as --kb (and `kb-open` on <html>) and says whether a text field has focus. */
export function useKeyboard(): boolean {
  const [typing, setTyping] = useState(() => isText(document.activeElement));
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const update = () => {
      const kb = vv ? keyboardInset(window.innerHeight, vv.height, vv.offsetTop) : 0;
      root.style.setProperty("--kb", `${kb}px`);
      root.classList.toggle("kb-open", kb > 0);
    };
    let t: number | undefined;
    const onIn = (ev: FocusEvent) => {
      const el = ev.target;
      setTyping(isText(el));
      if (!isText(el)) return;
      // once the keyboard has resized the viewport, bring a field it (or the save bar) covers back into view
      clearTimeout(t);
      t = window.setTimeout(() => {
        const bar = document.querySelector(".savebar")?.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const bottom = bar ? bar.top : vv ? vv.offsetTop + vv.height : innerHeight;
        if (r.bottom > bottom || r.top < (vv?.offsetTop ?? 0)) el.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 300);
    };
    const onOut = (ev: FocusEvent) => setTyping(isText(ev.relatedTarget));
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      clearTimeout(t);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      root.style.removeProperty("--kb");
      root.classList.remove("kb-open");
    };
  }, []);
  return typing;
}
