import { describe, expect, it } from "vitest";
import { installmentDue, purchaseDateIn, ruleChangeFrom, statementDates, statementFor } from "../src/shared/cards";
import { addDays, addMonths, isIsoDate, monthRange, weekday } from "../src/shared/dates";
import { formatAmountInput, formatMoney, parseMoney, shareCents, splitCents } from "../src/shared/money";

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

  it("adds days and knows the weekday", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(weekday("2026-12-31")).toBe(4); // Thursday
  });
});

describe("card statements", () => {
  // A common bank rule: closes on the last Thursday of the month, due 8 days later.
  const visa = { closingDay: 30, closingWeekday: 4, dueOffsetDays: 8 };
  const amex = { ...visa, dueOffsetDays: 13 };

  it("closes on the last Thursday of the month, never in the next one", () => {
    expect(["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"].map((m) => statementDates(visa, m).closing)).toEqual([
      "2026-11-26", "2026-12-31", "2027-01-28", "2027-02-25", "2027-03-25",
    ]);
    expect(statementDates(visa, "2026-12")).toEqual({ closing: "2026-12-31", due: "2027-01-08" }); // the 31st is a Thursday
    expect(statementDates(visa, "2027-04").closing).toBe("2027-04-29"); // the 30th is a Friday
    expect(statementDates({ closingDay: 25, closingWeekday: null, dueOffsetDays: 10 }, "2026-02")).toEqual({ closing: "2026-02-25", due: "2026-03-07" });
  });

  it("adds each card's own offset, across month and year ends", () => {
    expect(statementDates(visa, "2026-11").due).toBe("2026-12-04");
    expect(statementDates(amex, "2026-11").due).toBe("2026-12-09");
    expect(statementDates(amex, "2026-12").due).toBe("2027-01-13");
  });

  it("puts a purchase on the closing day in that statement and the next day in the following one", () => {
    expect(statementDates(visa, "2025-09").closing).toBe("2025-09-25");
    expect(statementFor("2025-09-25", visa)).toBe("2025-09");
    expect(statementFor("2025-09-26", visa)).toBe("2025-10");
  });

  it("pays each installment on a later statement, honoring corrected dates", () => {
    expect([0, 1, 2].map((k) => installmentDue("2026-12-05", visa, {}, k))).toEqual(["2027-01-08", "2027-02-05", "2027-03-05"]);
    const real = { "2027-01": { closing: "2027-01-26", due: "2027-02-03" } };
    expect(installmentDue("2026-12-05", visa, real, 1)).toBe("2027-02-03");
    expect(statementFor("2027-01-27", visa, real)).toBe("2027-02"); // closed early, so this purchase moves on
  });

  it("dates an imported purchase inside its month and its statement", () => {
    const late = { "2026-11": { closing: "2026-12-03", due: "2026-12-11" } }; // a statement corrected into the next month
    expect(purchaseDateIn("2026-12", visa, late)).toBe("2026-12-04");
    expect(purchaseDateIn("2026-12", visa)).toBe("2026-12-01");
    for (const m of ["2025-10", "2026-12", "2027-03"]) expect(statementFor(purchaseDateIn(m, visa), visa)).toBe(m);
  });
});

describe("card statements on the weekday nearest the 7th or 20th", () => {
  const near7 = { closingDay: 7, closingWeekday: 4, dueOffsetDays: 8 };
  const near20 = { ...near7, closingDay: 20 };
  const last = { ...near7, closingDay: 30 };
  const months = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"];

  it("is a Thursday of the same month, at most 3 days from the day", () => {
    expect(months.map((m) => statementDates(near7, m).closing.slice(8))).toEqual(["10", "07", "04", "04", "08", "06", "10", "08", "05", "09", "07", "04", "09"]);
    expect(months.map((m) => statementDates(near20, m).closing.slice(8))).toEqual(["17", "21", "18", "18", "22", "20", "17", "22", "19", "23", "21", "18", "23"]);
    for (const [rule, day] of [[near7, 7], [near20, 20]] as const)
      for (const m of months) {
        const { closing } = statementDates(rule, m);
        expect([closing.slice(0, 7), weekday(closing), Math.abs(Number(closing.slice(8)) - day) <= 3]).toEqual([m, 4, true]);
      }
  });

  it("places purchases and installments across the year end", () => {
    expect(statementFor("2026-12-10", near7)).toBe("2026-12");
    expect(statementFor("2026-12-11", near7)).toBe("2027-01");
    expect(installmentDue("2026-12-11", near7, {}, 1)).toBe("2027-02-12");
    expect(statementFor("2026-12-18", near20)).toBe("2027-01");
    expect(installmentDue("2026-12-18", near20, {})).toBe("2027-01-29");
  });

  it("keeps the last Thursday even when the one nearest the 30th is in the next month", () => {
    expect(statementDates(last, "2026-11").closing).toBe("2026-11-26"); // December 3rd is nearer to November 30th
  });

  it("applies a new rule from the open statement, or the next one if its closing already passed", () => {
    expect(ruleChangeFrom(last, near20, {}, "2026-12-01")).toBe("2026-12");
    expect(ruleChangeFrom(last, near7, {}, "2026-12-23")).toBe("2027-01");
    expect(ruleChangeFrom(last, near20, {}, "2026-12-23")).toBe("2027-01");
  });

  it("keeps corrected statements and never reuses the previous due date", () => {
    const real = { "2027-01": { closing: "2027-01-26", due: "2027-02-03" } };
    expect(ruleChangeFrom(last, near7, real, "2026-12-23")).toBe("2027-02");
    // Offset 15 → 8 with closings 7 days apart: January, February and March would share the previous due date
    // (Jan 15, Feb 12, Mar 12). April closes 14 days after March's last Thursday.
    expect(ruleChangeFrom({ ...last, dueOffsetDays: 15 }, near7, {}, "2026-12-23")).toBe("2027-04");
    // Offset 15 → 7: January is due Jan 14, a day before December's Jan 15, which merges nothing.
    expect(ruleChangeFrom({ ...last, dueOffsetDays: 15 }, { ...near7, dueOffsetDays: 7 }, {}, "2026-12-23")).toBe("2027-01");
    expect(ruleChangeFrom({ ...last, dueOffsetDays: 31 }, { ...near7, dueOffsetDays: 1 }, {}, "2026-12-23")).toBe("2027-01");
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
    // Two decimals whenever there are cents, so "$ 5.972.536,4" never looks cut off.
    expect(formatMoney(1850050)).toBe("$ 18.500,50");
    expect(formatMoney(597253640)).toBe("$ 5.972.536,40");
    expect(formatMoney(-150000, "USD")).toBe("− US$ 1.500");
    expect(formatMoney(202940950, "ARS", true)).toBe("$ 2.029.410");
    expect(formatMoney(-49, "ARS", true)).toBe("$ 0");
    expect(formatMoney(-1845050, "ARS", true)).toBe("− $ 18.451");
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
  const visa = { kind: "tarjeta", closingDay: 30, closingWeekday: 4, dueOffsetDays: 8 };
  const bank = { kind: "banco", closingDay: null, closingWeekday: null, dueOffsetDays: null };
  const today = "2026-12-05";

  it("splits a card purchase into installments paid on consecutive statements", () => {
    const p = planMovement({ kind: "gasto", status: "real", date: "2026-12-05", amountCents: 10000, installments: 3 }, visa, today);
    expect(p.series).toEqual({ kind: "cuotas", total: 3 });
    expect(p.rows.map((r) => [r.cashDate, r.amountCents, r.status, r.seriesIndex])).toEqual([
      ["2027-01-08", 3334, "real", 1],
      ["2027-02-05", 3333, "previsto", 2],
      ["2027-03-05", 3333, "previsto", 3],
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
  const visa = { kind: "tarjeta", closingDay: 30, closingWeekday: 4, dueOffsetDays: 8 };
  const bank = { kind: "banco", closingDay: null, closingWeekday: null, dueOffsetDays: null };
  const row = { date: "2026-12-05", amountCents: 1000, myShareCents: 500, seriesIndex: 3 };

  it("keeps the installment offset when recomputing a cuota's cash date", () => {
    expect(patchRow(row, {}, visa, "gasto", "cuotas").cashDate).toBe("2027-03-05");
    expect(patchRow(row, {}, visa, "gasto", "repeticion").cashDate).toBe("2027-01-08");
    expect(patchRow(row, { date: "2026-12-20" }, bank, "gasto", null).cashDate).toBe("2026-12-20");
  });

  it("keeps the share proportion on a new amount unless a new share is given", () => {
    expect(patchRow(row, { amountCents: 3000 }, bank, "gasto", null).myShareCents).toBe(1500);
    expect(patchRow(row, { amountCents: 3000, share: { mode: "amount", value: 100 } }, bank, "gasto", null).myShareCents).toBe(100);
    expect(patchRow(row, { share: { mode: "pct", value: 100 } }, bank, "gasto", null).myShareCents).toBe(1000);
    expect(patchRow({ ...row, myShareCents: null }, { amountCents: 3000 }, bank, "ingreso", null).myShareCents).toBeNull();
  });
});

describe("formatAmountInput", () => {
  it("groups thousands and keeps the decimal comma", () => {
    expect(formatAmountInput("1000")).toBe("1.000");
    expect(formatAmountInput("100000")).toBe("100.000");
    expect(formatAmountInput("1234567,5")).toBe("1.234.567,5");
    expect(formatAmountInput("1.234.567,89")).toBe("1.234.567,89");
  });
  it("cleans input", () => {
    expect(formatAmountInput("")).toBe("");
    expect(formatAmountInput("abc")).toBe("");
    expect(formatAmountInput("007")).toBe("7");
    expect(formatAmountInput("0,5")).toBe("0,5");
    expect(formatAmountInput(",5")).toBe("0,5");
    expect(formatAmountInput("1,2,3")).toBe("1,23");
    expect(formatAmountInput("10,999")).toBe("10,99");
    expect(formatAmountInput("12,")).toBe("12,");
  });
  it("reads a dot as the decimal comma only when it cannot be a thousands group", () => {
    expect(formatAmountInput("12.")).toBe("12,");
    expect(formatAmountInput("12.5")).toBe("12,5");
    expect(formatAmountInput("12.50")).toBe("12,50");
    expect(formatAmountInput("1.000")).toBe("1.000");
    expect(formatAmountInput("1.0005")).toBe("10.005");
    expect(formatAmountInput("1.000.000")).toBe("1.000.000");
    expect(formatAmountInput("1.00", false)).toBe("100");
  });
  it("round-trips through parseMoney", () => {
    for (const [raw, cents] of [["1.000", 100000], ["1.234,56", 123456], ["10,5", 1050], ["1000", 100000], ["1234567,5", 123456750], ["0,05", 5], ["12.5", 1250]] as const)
      expect(parseMoney(formatAmountInput(raw))).toBe(cents);
  });
});
