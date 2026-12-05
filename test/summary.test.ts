import { describe, expect, it } from "vitest";
import { addMonths } from "../src/shared/dates";
import { buildInflationRows, monthlyFromAnnualBp, parseBcra, rateFor, realChangeBp } from "../src/shared/inflation";
import { balances, expandSeries, monthlySummary, projection, type AccountRow, type SeriesRow, type SummaryRow } from "../src/shared/summary";

const accounts: AccountRow[] = [
  { id: 1, kind: "banco", bucket: "disponible", currency: "ARS", paysFromAccountId: null },
  { id: 2, kind: "broker", bucket: "invertido", currency: "ARS", paysFromAccountId: null },
  { id: 3, kind: "tarjeta", bucket: null, currency: "ARS", paysFromAccountId: 1 },
  { id: 4, kind: "banco", bucket: "disponible", currency: "USD", paysFromAccountId: null },
  { id: 5, kind: "prestamos", bucket: "prestado", currency: "ARS", paysFromAccountId: null },
];

const row = (o: Partial<SummaryRow>): SummaryRow => ({
  kind: "gasto", status: "real", date: "2026-11-10", cashDate: "2026-11-10", accountId: 1, toAccountId: null,
  amountCents: 1000, myShareCents: 1000, currency: "ARS", conceptKind: "gasto", groupId: 1, groupName: "Casa",
  essential: true, appliesNextMonth: false, ...o,
});

describe("balances", () => {
  it("charges card movements to the paying account and moves transfers between buckets", () => {
    const b = balances(
      [
        row({ kind: "ingreso", amountCents: 100_000, myShareCents: null, conceptKind: "ingreso" }),
        row({ accountId: 3, amountCents: 30_000 }), // card expense → bank
        row({ kind: "transfer", toAccountId: 2, amountCents: 50_000, myShareCents: null }),
        row({ kind: "transfer", toAccountId: 5, amountCents: 5_000, myShareCents: null }),
        row({ kind: "ajuste", amountCents: -1_000, myShareCents: null }),
        row({ accountId: 4, currency: "USD", amountCents: 9_999 }), // USD skipped
      ],
      accounts,
    );
    expect(b.byAccount[1]).toBe(100_000 - 30_000 - 50_000 - 5_000 - 1_000);
    expect(b.byAccount[3]).toBeUndefined();
    expect(b.byBucket).toEqual({ disponible: 14_000, invertido: 50_000, prestado: 5_000 });
  });
});

describe("monthlySummary", () => {
  it("shifts salary to the month it pays for and keeps reintegros apart", () => {
    const rows = [
      row({ kind: "ingreso", cashDate: "2026-10-31", amountCents: 500_000, myShareCents: null, conceptKind: "ingreso", appliesNextMonth: true }),
      row({ kind: "ingreso", cashDate: "2026-11-30", amountCents: 600_000, myShareCents: null, conceptKind: "ingreso", appliesNextMonth: true }),
      row({ kind: "ingreso", cashDate: "2026-11-05", amountCents: 7_000, myShareCents: null, conceptKind: "reintegro" }),
      row({ amountCents: 20_000, myShareCents: 10_000 }),
      row({ amountCents: 4_000, myShareCents: 4_000, groupId: 2, groupName: "Salidas", essential: false, status: "previsto" }),
      row({ kind: "transfer", toAccountId: 2, amountCents: 99_000, myShareCents: null, conceptKind: null }),
      row({ currency: "USD", amountCents: 123, myShareCents: 123 }),
    ];
    const s = monthlySummary(rows, "2026-11");
    expect(s.ingresosCents).toBe(500_000); // October's salary
    expect(s.reintegrosCents).toBe(7_000);
    expect(s.gastosMyShareCents).toBe(14_000);
    expect(s.gastosCashCents).toBe(24_000);
    expect(s.essentialMyShareCents).toBe(10_000);
    expect(s.groups.map((g) => [g.name, g.myShareCents])).toEqual([["Casa", 10_000], ["Salidas", 4_000]]);
    expect(s.netCents).toBe(500_000 + 7_000 - 24_000);
    expect(monthlySummary(rows, "2026-12").ingresosCents).toBe(600_000);
  });
});

describe("expandSeries", () => {
  it("adds one previsto row per month after the last stored one, up to the horizon", () => {
    const last: SeriesRow = { ...row({ kind: "ingreso", date: "2026-11-30", cashDate: "2026-11-30", conceptKind: "ingreso" }), seriesId: 9, seriesIndex: 1, seriesTotal: null };
    const out = expandSeries([last], new Set(), "2027-02-28", (_, d) => d);
    expect(out.map((r) => [r.date, r.status])).toEqual([
      ["2026-12-30", "previsto"],
      ["2027-01-30", "previsto"],
      ["2027-02-28", "previsto"],
    ]);
  });

  it("cuts on the cash date, which for cards is the next statement's due date", () => {
    const last: SeriesRow = { ...row({ accountId: 3, date: "2026-11-15", cashDate: "2026-12-08" }), seriesId: 1, seriesIndex: 1, seriesTotal: null };
    const out = expandSeries([last], new Set(), "2027-01-31", (_, d) => addMonths(d, 1));
    expect(out.map((r) => [r.date, r.cashDate])).toEqual([["2026-12-15", "2027-01-15"]]);
  });
});

describe("projection", () => {
  it("rolls Disponible forward and flags the first negative month", () => {
    const future = [
      row({ cashDate: "2026-12-10", amountCents: 80_000 }),
      row({ accountId: 3, cashDate: "2027-01-08", amountCents: 50_000 }), // card installment → bank
      row({ kind: "ingreso", cashDate: "2027-02-27", amountCents: 100_000, conceptKind: "ingreso", myShareCents: null }),
      row({ kind: "transfer", accountId: 2, toAccountId: 1, cashDate: "2027-02-01", amountCents: 1_000, myShareCents: null }),
      row({ cashDate: "2026-11-20", status: "previsto", amountCents: 5_000 }), // overdue → current month
      row({ cashDate: "2028-01-01", amountCents: 1 }), // beyond horizon
    ];
    const p = projection(100_000, future, accounts, "2026-12", 3);
    expect(p.months.map((m) => [m.month, m.inCents, m.outCents, m.endCents])).toEqual([
      ["2026-12", 0, 85_000, 15_000],
      ["2027-01", 0, 50_000, -35_000],
      ["2027-02", 101_000, 0, 66_000],
    ]);
    expect(p.firstNegative).toBe("2027-01");
  });
});

describe("inflation", () => {
  it("parses the BCRA response and fills REM months after the last real one", () => {
    const real = parseBcra({ results: [{ detalle: [{ fecha: "2026-10-31", valor: 2.2 }, { fecha: "2026-09-30", valor: 1.9 }] }] });
    const rows = buildInflationRows(real, { fecha: "2026-11-30", valor: 23.5 });
    expect(rows.slice(0, 2)).toEqual([
      { month: "2026-10", kind: "real", pctBp: 220 },
      { month: "2026-09", kind: "real", pctBp: 190 },
    ]);
    expect(rows.filter((r) => r.kind === "rem").map((r) => r.month)).toEqual(
      ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10"],
    );
    expect(rateFor("2026-10", rows)).toEqual({ pctBp: 220, kind: "real" });
    expect(rateFor("2027-01", rows)?.kind).toBe("rem");
    expect(rateFor("2020-01", rows)).toBeNull();
    expect(() => parseBcra({ status: 500 })).toThrow();
  });

  it("converts annual to monthly by compounding and computes the real change", () => {
    expect(monthlyFromAnnualBp(23.5)).toBe(177); // 1.235^(1/12) − 1 ≈ 1.77%
    expect(monthlyFromAnnualBp(0)).toBe(0);
    expect(realChangeBp(10_220, 10_000, 220)).toBe(0); // spent exactly CPI more → flat in real terms
    expect(realChangeBp(9_000, 10_000, 200)).toBe(-1176);
    expect(realChangeBp(1, 0, 200)).toBeNull();
  });
});
