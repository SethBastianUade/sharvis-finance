import { expect, test } from "vitest";
import { fold } from "../src/shared/text.ts";

test("fold ignores case, accents, ñ and surrounding spaces, keeping other characters", () => {
  expect(fold("  Café AÑO pingüino ")).toBe("cafe ano pinguino");
  expect(fold("50% a_b")).toBe("50% a_b");
});
