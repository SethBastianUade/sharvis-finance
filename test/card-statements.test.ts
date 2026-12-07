import { describe, expect, it } from "vitest";
import { cardStatements, currentAndNext } from "../src/shared/agenda";

const today = "2026-12-07";
const st = (cashDate: string, paid = false, accountId = 4) => ({ type: "statement" as const, accountId, cashDate, paid });
const closing = new Map([["2026-12-04", "2026-11-26"], ["2027-01-08", "2026-12-31"], ["2027-02-05", "2027-01-28"], ["2026-11-06", "2026-10-29"]]);

describe("card statements in the card detail", () => {
  it("labels each statement and acts on the oldest unpaid one", () => {
    const list = cardStatements([st("2027-01-08"), st("2026-11-06"), st("2026-12-04", true), st("2027-01-08", false, 5), { ...st("2027-02-05"), type: "movement" as const }], 4, today, closing);
    expect(list.map((s) => [s.line.cashDate, s.status])).toEqual([["2026-11-06", "vencido"], ["2026-12-04", "pagado"], ["2027-01-08", "abierto"]]);
    const [cur, next] = currentAndNext(list, today);
    expect(cur?.line.cashDate).toBe("2026-11-06");
    expect(next?.line.cashDate).toBe("2026-12-04");
  });

  it("closed but not yet due is 'cerrado'; with everything paid, shows the next one to come", () => {
    const list = cardStatements([st("2026-12-04", true), st("2027-01-08", true), st("2026-12-09")], 4, today, new Map([["2026-12-09", "2026-11-26"]]));
    expect(list.find((s) => s.line.cashDate === "2026-12-09")?.status).toBe("cerrado");
    const paidOnly = cardStatements([st("2026-12-04", true), st("2027-01-08", true)], 4, today, closing);
    expect(currentAndNext(paidOnly, today).map((s) => s?.line.cashDate ?? null)).toEqual(["2027-01-08", null]);
  });
});
