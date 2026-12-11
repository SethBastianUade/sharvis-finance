import { describe, expect, it } from "vitest";
import { keyboardInset } from "../src/web/keyboard";

describe("keyboardInset", () => {
  it("is 0 with no keyboard", () => expect(keyboardInset(800, 800, 0)).toBe(0));
  it("is the covered height", () => expect(keyboardInset(800, 500, 0)).toBe(300));
  it("accounts for the visual viewport scrolled down", () => expect(keyboardInset(800, 500, 120)).toBe(180));
  it("never goes negative (pinch zoom, rounding)", () => expect(keyboardInset(800, 900, 0)).toBe(0));
});
