import { describe, expect, it } from "vitest";
import { onAmountInput } from "../src/web/amountInput";

/** What the browser leaves in the field (value and caret) before the input event fires. */
function input(prev: string, value: string, inputType: string, caret = value.length) {
  const el = { value, selectionStart: caret, setSelectionRange(start: number) { el.selectionStart = start; } };
  let next = prev;
  onAmountInput({ currentTarget: el, inputType } as unknown as Event, prev, (v) => (next = v));
  expect(el.value).toBe(next);
  return { value: next, caret: el.selectionStart };
}

describe("onAmountInput", () => {
  it("Backspace at the end keeps thousands, not decimals", () => {
    expect(input("63.240", "63.24", "deleteContentBackward").value).toBe("6.324");
  });

  it("groups thousands while typing", () => {
    expect(input("632", "6324", "insertText").value).toBe("6.324");
    expect(input("6.324", "6.3240", "insertText").value).toBe("63.240");
  });

  it("Backspace over a dot erases the digit before it", () => {
    expect(input("63.240", "63240", "deleteContentBackward", 2)).toEqual({ value: "6.240", caret: 1 });
  });
});
