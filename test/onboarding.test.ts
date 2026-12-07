import { describe, expect, it } from "vitest";
import { firstSteps, showFirstSteps } from "../src/shared/onboarding";

describe("first steps", () => {
  const fresh = { started: false, accounts: [{ balanceCents: 0 }], cards: [] };

  it("a template-only user has nothing done and sees the steps", () => {
    expect(firstSteps(fresh, false)).toEqual({ accounts: false, card: false, movement: false });
    expect(showFirstSteps(false, false)).toBe(true);
  });

  it("accounts are done with a second account or a balance; the card with a card or a skip", () => {
    expect(firstSteps({ ...fresh, accounts: [{ balanceCents: 0 }, { balanceCents: 0 }] }, false).accounts).toBe(true);
    expect(firstSteps({ ...fresh, accounts: [{ balanceCents: 150_000 }] }, false).accounts).toBe(true);
    expect(firstSteps({ ...fresh, cards: [{}] }, false).card).toBe(true);
    expect(firstSteps(fresh, true).card).toBe(true);
  });

  it("a user with a gasto or ingreso, or who skipped, never sees it", () => {
    expect(firstSteps({ ...fresh, started: true }, false).movement).toBe(true);
    expect(showFirstSteps(true, false)).toBe(false);
    expect(showFirstSteps(false, true)).toBe(false);
  });
});
