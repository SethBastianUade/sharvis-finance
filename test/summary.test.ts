import { describe, expect, it } from "vitest";
import { addMonths } from "../src/shared/dates";
import { buildInflationRows, monthlyFromAnnualBp, parseBcra, rateFor, realChangeBp } from "../src/shared/inflation";
import { balances, expandSeries, monthlySummary, projection, statements, statementKey, toDateSummary, type AccountRow, type SeriesRow, type SummaryRow } from "../src/shared/summary";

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
  it("keeps card purchases on the card (a liability) and moves transfers between buckets", () => {
    const b = balances(
      [
        row({ kind: "ingreso", amountCents: 100_000, myShareCents: null, conceptKind: "ingreso" }),
        row({ accountId: 3, amountCents: 30_000 }), // card purchase: debt on the card, no money account moves
        row({ kind: "transfer", toAccountId: 2, amountCents: 50_000, myShareCents: null }),
        row({ kind: "transfer", toAccountId: 5, amountCents: 5_000, myShareCents: null }),
        row({ kind: "ajuste", amountCents: -1_000, myShareCents: null }),
        row({ accountId: 4, currency: "USD", amountCents: 9_999 }), // USD skipped
      ],
      accounts,
    );
    expect(b.byAccount[1]).toBe(100_000 - 50_000 - 5_000 - 1_000);
    expect(b.byAccount[3]).toBe(-30_000);
    expect(b.byBucket).toEqual({ disponible: 44_000, invertido: 50_000, prestado: 5_000 });
  });

  it("takes a statement payment from the account it was paid with", () => {
    const pay = row({ kind: "transfer", accountId: 5, toAccountId: 3, amountCents: 20_000, myShareCents: null }); // paid from "prestado"? any account works
    const b = balances([row({ accountId: 3, amountCents: 30_000 }), { ...pay, accountId: 1 }], accounts);
    expect(b.byAccount[1]).toBe(-20_000);
    expect(b.byAccount[3]).toBe(-10_000); // still owes 10.000
    expect(b.byBucket.disponible).toBe(-20_000);
  });
});

describe("balances in dollars", () => {
  it("keeps a USD account's own balance apart from the peso numbers", () => {
    const usd = (o: Partial<SummaryRow>) => row({ accountId: 4, currency: "USD", myShareCents: null, ...o });
    const b = balances(
      [
        usd({ kind: "ingreso", amountCents: 10_000 }),
        usd({ amountCents: 1_500 }),
        usd({ kind: "ajuste", amountCents: -500 }),
        usd({ kind: "transfer", toAccountId: 6, amountCents: 2_000 }),
      ],
      [...accounts, { id: 6, kind: "broker", bucket: "invertido", currency: "USD", paysFromAccountId: null }],
    );
    expect(b.byAccountForeign).toEqual({ 4: 6_000, 6: 2_000 });
    expect(b.byAccount).toEqual({});
    expect(b.byBucket).toEqual({ disponible: 0, invertido: 0, prestado: 0 });
  });
});

describe("statements", () => {
  it("nets refunds on the card and subtracts partial payments", () => {
    const rows = [
      row({ accountId: 3, cashDate: "2026-12-08", amountCents: 3000 }),
      row({ accountId: 3, cashDate: "2026-12-08", kind: "ingreso", conceptKind: "reintegro", myShareCents: null, amountCents: 500 }),
      row({ accountId: 3, cashDate: "2027-01-08", amountCents: 700, status: "previsto" }),
      row({ accountId: 1, cashDate: "2026-12-08", amountCents: 9999 }), // not a card
    ];
    const s = statements(rows, accounts, new Map([[statementKey(3, "2026-12-08"), 1000]]));
    expect(s.map((x) => [x.dueDate, x.totalCents, x.paidCents, x.outstandingCents])).toEqual([
      ["2026-12-08", 2500, 1000, 1500],
      ["2027-01-08", 700, 0, 700],
    ]);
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

describe("Consumiste and Pagás", () => {
  // A 6-cuota card purchase of 120.000 bought in Nov, due Dec–May; a shared 60.000 (mine 30.000); the Dec statement payment.
  const cuotas = Array.from({ length: 6 }, (_, i) =>
    row({ accountId: 4, date: "2026-11-20", cashDate: `${2026 + Math.floor((11 + i) / 12)}-${String(((11 + i) % 12) + 1).padStart(2, "0")}-04`, amountCents: 20_000, myShareCents: 20_000, status: i === 0 ? "real" : "previsto" }),
  );
  const rows = [
    ...cuotas,
    row({ date: "2026-11-25", cashDate: "2026-11-25", amountCents: 60_000, myShareCents: 30_000 }),
    row({ kind: "transfer", accountId: 1, toAccountId: 4, date: "2026-12-05", cashDate: "2026-12-05", amountCents: 20_000, myShareCents: null, conceptKind: null }),
    row({ date: "2026-12-09", cashDate: "2026-12-09", amountCents: 50_000, myShareCents: 50_000, status: "previsto" }),
  ];
  it("counts a cuotas purchase whole in the purchase month and each cuota on its due month", () => {
    const nov = monthlySummary(rows, "2026-11"), dec = monthlySummary(rows, "2026-12"), jan = monthlySummary(rows, "2027-01");
    expect(nov.consumisteCents).toBe(120_000 + 30_000);
    expect(nov.gastosMyShareCents).toBe(30_000); // no cuota due in Nov
    expect(dec.consumisteCents).toBe(50_000); // the planned (previsto) expense counts
    expect(dec.gastosMyShareCents).toBe(20_000 + 50_000); // cuota 1 + the previsto; the statement payment doesn't add
    expect(jan.consumisteCents).toBe(0);
    expect(jan.gastosMyShareCents).toBe(20_000);
  });
  it("groups follow Consumiste", () => {
    expect(monthlySummary(rows, "2026-11").groups.reduce((a, g) => a + g.myShareCents, 0)).toBe(150_000);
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
  it("shows what is left each month on its own, card statements included in their due month", () => {
    const rows = [
      row({ cashDate: "2026-12-02", amountCents: 80_000 }), // already real this month: still part of December
      row({ accountId: 3, cashDate: "2027-01-08", amountCents: 50_000 }), // card statement due in January
      row({ kind: "ingreso", cashDate: "2027-02-02", amountCents: 100_000, conceptKind: "ingreso", myShareCents: null }),
      row({ kind: "transfer", accountId: 2, toAccountId: 1, cashDate: "2027-02-01", amountCents: 1_000, myShareCents: null }), // not income
      row({ kind: "transfer", accountId: 1, toAccountId: 3, cashDate: "2026-12-03", amountCents: 50_000, myShareCents: null }), // a payment: not an expense
      row({ cashDate: "2026-11-20", status: "previsto", amountCents: 5_000 }), // overdue → current month
      row({ cashDate: "2028-01-01", amountCents: 1 }), // beyond horizon
    ];
    const p = projection(rows, accounts, "2026-12", 3, "2026-12-05");
    expect(p.map((m) => [m.month, m.ingresosCents, m.egresosCents, m.cardDuesCents, m.netCents, m.negative])).toEqual([
      ["2026-12", 0, 85_000, 0, -85_000, true],
      ["2027-01", 0, 50_000, 50_000, -50_000, true],
      ["2027-02", 100_000, 0, 0, 100_000, false], // not added to the months before
    ]);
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

describe("toDateSummary", () => {
  const on = (date: string, o: Partial<SummaryRow> = {}) => row({ date, cashDate: date, ...o });

  it("compares the month up to the day with the previous one up to the same day", () => {
    const rows = [
      on("2026-12-10"),
      on("2026-12-30", { status: "previsto", amountCents: 7000, myShareCents: 7000 }), // future: out of both
      on("2026-11-23", { amountCents: 500, myShareCents: 500 }),
      on("2026-11-24", { amountCents: 9000, myShareCents: 9000 }),
      // Cuotas: consumption by purchase date (whole), payment by each due date.
      on("2026-12-05", { cashDate: "2027-01-08", amountCents: 300, myShareCents: 300 }),
      on("2026-10-02", { cashDate: "2026-12-07", amountCents: 40, myShareCents: 40 }),
    ];
    expect(toDateSummary(rows, "2026-12-23")).toEqual({
      day: "2026-12-23", prevDay: "2026-11-23", consumisteCents: 1300, consumistePrevCents: 500, gastoCents: 1040, gastoPrevCents: 500,
    });
  });

  it("clamps to the previous month's last day", () => {
    const t = toDateSummary([on("2026-02-28"), on("2026-03-31")], "2026-03-31");
    expect([t.prevDay, t.consumistePrevCents, t.consumisteCents]).toEqual(["2026-02-28", 1000, 1000]);
  });

  it("shifts a concept that applies next month, like the summary does", () => {
    const next = (date: string) => on(date, { appliesNextMonth: true });
    const t = toDateSummary([next("2026-11-28"), next("2026-10-28"), next("2026-12-02")], "2026-12-23");
    expect([t.gastoCents, t.gastoPrevCents, t.consumisteCents]).toEqual([1000, 1000, 1000]);
  });
});
