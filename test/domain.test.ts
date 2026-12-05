import { describe, expect, it } from "vitest";
import { addMonths, cardDueDate, isIsoDate, monthRange } from "../src/shared/dates";
import { formatMoney, parseMoney, shareCents, splitCents } from "../src/shared/money";

describe("dates", () => {
  it("adds months clamping to the end of shorter months", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonths("2026-03-10", -3)).toBe("2025-12-10");
  });

  it("validates ISO dates and month ranges", () => {
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-12-05")).toBe(true);
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("puts a card purchase on the statement due after its close", () => {
    // Closes 28, due 10: like the spreadsheet, December purchases are paid in January.
    expect(cardDueDate("2026-12-05", 28, 10)).toBe("2027-01-10");
    expect(cardDueDate("2026-12-28", 28, 10)).toBe("2027-01-10"); // closing day still enters
    expect(cardDueDate("2026-12-29", 28, 10)).toBe("2027-02-10"); // after close → next statement
  });

  it("handles due dates in the same month as the close and short months", () => {
    expect(cardDueDate("2026-03-02", 5, 20)).toBe("2026-03-20");
    expect(cardDueDate("2026-03-06", 5, 20)).toBe("2026-04-20");
    expect(cardDueDate("2026-02-27", 31, 10)).toBe("2026-03-10"); // closes on the 28th in February
  });

  it("moves each installment one month later", () => {
    expect(cardDueDate("2026-12-05", 28, 10, 2)).toBe("2027-03-10");
    expect(cardDueDate("2026-12-05", 28, 31, 2)).toBe("2027-02-28");
  });
});

describe("money", () => {
  it("parses Argentine and plain formats into cents", () => {
    expect(parseMoney("18.500")).toBe(1850000);
    expect(parseMoney("18.500,5")).toBe(1850050);
    expect(parseMoney("$ 1.245.300,25")).toBe(124530025);
    expect(parseMoney("18500.5")).toBe(1850050);
    expect(parseMoney("1.234.567")).toBe(123456700);
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("1,234")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });

  it("formats cents for display", () => {
    expect(formatMoney(1850050)).toBe("$ 18.500,5");
    expect(formatMoney(-150000, "USD")).toBe("− US$ 1.500");
  });

  it("splits installments that add up exactly", () => {
    expect(splitCents(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitCents(10000, 3).reduce((a, b) => a + b)).toBe(10000);
  });

  it("computes the user's share by percentage or amount, clamped", () => {
    expect(shareCents(1850000, undefined)).toBe(1850000);
    expect(shareCents(1850000, { mode: "pct", value: 50 })).toBe(925000);
    expect(shareCents(1000, { mode: "amount", value: 5000 })).toBe(1000);
    expect(shareCents(1000, { mode: "pct", value: 0 })).toBe(0);
  });
});

import { planMovement } from "../src/shared/movements";

describe("planMovement", () => {
  const visa = { kind: "tarjeta", closingDay: 28, dueDay: 10 };
  const bank = { kind: "banco", closingDay: null, dueDay: null };
  const today = "2026-12-05";

  it("splits a card purchase into installments paid on consecutive statements", () => {
    const p = planMovement({ kind: "gasto", status: "real", date: "2026-12-05", amountCents: 10000, installments: 3 }, visa, today);
    expect(p.series).toEqual({ kind: "cuotas", total: 3 });
    expect(p.rows.map((r) => [r.cashDate, r.amountCents, r.status, r.seriesIndex])).toEqual([
      ["2027-01-10", 3334, "real", 1],
      ["2027-02-10", 3333, "previsto", 2],
      ["2027-03-10", 3333, "previsto", 3],
    ]);
  });

  it("splits the user's share across installments too", () => {
    const p = planMovement(
      { kind: "gasto", status: "real", date: "2026-12-05", amountCents: 10000, installments: 2, share: { mode: "pct", value: 50 } },
      visa,
      today,
    );
    expect(p.rows.map((r) => r.myShareCents)).toEqual([2500, 2500]);
  });

  it("ignores installments outside cards and income", () => {
    expect(planMovement({ kind: "gasto", status: "real", date: today, amountCents: 100, installments: 6 }, bank, today).rows).toHaveLength(1);
    expect(planMovement({ kind: "ingreso", status: "real", date: today, amountCents: 100, installments: 6 }, visa, today).rows[0]!.myShareCents).toBeNull();
  });

  it("repeats a fixed number of months, future ones as forecasts", () => {
    const p = planMovement({ kind: "gasto", status: "real", date: "2026-11-30", amountCents: 500, repeat: { mode: "months", months: 3 } }, bank, today);
    expect(p.series).toEqual({ kind: "repeticion", total: 3 });
    expect(p.rows.map((r) => [r.date, r.status])).toEqual([
      ["2026-11-30", "real"],
      ["2026-12-30", "previsto"],
      ["2027-01-30", "previsto"],
    ]);
  });

  it("stores an endless repetition once and leaves the rest to the projection", () => {
    const p = planMovement({ kind: "ingreso", status: "previsto", date: "2026-12-30", amountCents: 1, repeat: { mode: "monthly" } }, bank, today);
    expect(p.series).toEqual({ kind: "repeticion", total: null });
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]!.seriesIndex).toBe(1);
  });
});

import { patchRow } from "../src/shared/movements";

describe("patchRow", () => {
  const visa = { kind: "tarjeta", closingDay: 28, dueDay: 10 };
  const bank = { kind: "banco", closingDay: null, dueDay: null };
  const row = { date: "2026-12-05", amountCents: 1000, myShareCents: 500, seriesIndex: 3 };

  it("keeps the installment offset when recomputing a cuota's cash date", () => {
    expect(patchRow(row, {}, visa, "gasto", "cuotas").cashDate).toBe("2027-03-10");
    expect(patchRow(row, {}, visa, "gasto", "repeticion").cashDate).toBe("2027-01-10");
    expect(patchRow(row, { date: "2026-12-20" }, bank, "gasto", null).cashDate).toBe("2026-12-20");
  });

  it("keeps the share proportion on a new amount unless a new share is given", () => {
    expect(patchRow(row, { amountCents: 3000 }, bank, "gasto", null).myShareCents).toBe(1500);
    expect(patchRow(row, { amountCents: 3000, share: { mode: "amount", value: 100 } }, bank, "gasto", null).myShareCents).toBe(100);
    expect(patchRow(row, { share: { mode: "pct", value: 100 } }, bank, "gasto", null).myShareCents).toBe(1000);
    expect(patchRow({ ...row, myShareCents: null }, { amountCents: 3000 }, bank, "ingreso", null).myShareCents).toBeNull();
  });
});
