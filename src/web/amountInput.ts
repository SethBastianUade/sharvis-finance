import { formatAmountInput } from "../shared/money";

/** Reformats an amount input as it is typed and keeps the caret on the same digit. Backspace over a dot erases the digit before it. */
export function onAmountInput(ev: Event, prev: string, set: (v: string) => void) {
  const el = ev.currentTarget as HTMLInputElement;
  const type = (ev as InputEvent).inputType ?? "";
  const del = type.startsWith("delete");
  let raw = el.value;
  let caret = el.selectionStart ?? raw.length;
  if (del && raw !== prev && formatAmountInput(raw, false) === prev) {
    const at = type === "deleteContentForward" ? caret : caret - 1;
    raw = raw.slice(0, Math.max(0, at)) + raw.slice(at + 1);
    caret = Math.max(0, at);
  }
  const next = formatAmountInput(raw, !del);
  const sig = (raw.slice(0, caret).match(/[\d,]/g) ?? []).length;
  let pos = caret >= raw.length ? next.length : 0;
  if (pos === 0 && sig) for (let seen = 0; pos < next.length && seen < sig; pos++) if (/[\d,]/.test(next[pos]!)) seen++;
  el.value = next;
  el.setSelectionRange(pos, pos);
  set(next);
}
