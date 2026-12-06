import { describe, expect, it } from "vitest";
import { essentialLevel, plannedFlows, runway, type RunwayFlow, type RunwayRow } from "../src/shared/runway";

const row = (o: Partial<RunwayRow>): RunwayRow => ({
  kind: "gasto", status: "real", date: "2026-11-10", cashDate: "2026-11-10", accountId: 1, toAccountId: null,
  amountCents: 1000, myShareCents: 1000, currency: "ARS", conceptKind: "gasto", groupId: 1, groupName: "Casa",
  essential: true, appliesNextMonth: false, seriesKind: null, ...o,
});
const flat = (n: number, ingresosCents = 0, cuotasCents = 0): RunwayFlow[] =>
  Array.from({ length: n }, (_, i) => ({ month: `2027-${String((i % 12) + 1).padStart(2, "0")}`, ingresosCents, cuotasCents }));

describe("essentialLevel", () => {
  it("averages real essential gastos by cash month at total paid, card purchases included", () => {
    const rows = [
      row({ cashDate: "2026-09-05", amountCents: 30_000 }),
      row({ cashDate: "2026-10-05", amountCents: 60_000, myShareCents: 20_000 }), // shared: cash total counts
      row({ date: "2026-10-20", cashDate: "2026-11-08", accountId: 3, amountCents: 30_000 }), // card: due month
      row({ cashDate: "2026-11-05", essential: false, amountCents: 99_000 }), // not essential
      row({ cashDate: "2026-11-05", status: "previsto", amountCents: 99_000 }), // not real
      row({ cashDate: "2026-08-05", amountCents: 99_000 }), // outside the window
    ];
    expect(essentialLevel(rows, ["2026-09", "2026-10", "2026-11"])).toBe(40_000);
    expect(essentialLevel(rows, [])).toBe(0);
  });
});

describe("plannedFlows", () => {
  it("counts non-essential installments only (essential ones are inside the level) and pending ingresos", () => {
    const today = "2026-12-05";
    const f = plannedFlows(
      [
        row({ seriesKind: "cuotas", essential: true, cashDate: "2027-01-08", amountCents: 5_000 }),
        row({ seriesKind: "cuotas", essential: false, cashDate: "2027-01-08", amountCents: 7_000 }),
        row({ seriesKind: "cuotas", essential: false, cashDate: "2026-12-01", amountCents: 9_000 }), // already due
        row({ kind: "ingreso", status: "previsto", conceptKind: "ingreso", cashDate: "2026-11-30", amountCents: 100_000 }), // overdue: now
        row({ kind: "ingreso", status: "previsto", conceptKind: "ingreso", cashDate: "2027-01-02", amountCents: 100_000 }),
        row({ kind: "ingreso", status: "previsto", conceptKind: "reintegro", cashDate: "2027-01-02", amountCents: 3_000 }),
        row({ kind: "ingreso", status: "real", conceptKind: "ingreso", cashDate: "2027-01-02", amountCents: 1 }),
      ],
      "2026-12",
      2,
      today,
    );
    expect(f).toEqual([
      { month: "2026-12", ingresosCents: 100_000, cuotasCents: 0 },
      { month: "2027-01", ingresosCents: 100_000, cuotasCents: 7_000 },
    ]);
  });
});

describe("runway", () => {
  it("finds the first month the cumulative balance goes negative", () => {
    const r = runway(100_000, 50_000, flat(24, 20_000, 0), "2026-12-05");
    // 100k + n·(20k − 50k) < 0 first at n = 4
    expect(r.runsOutMonth).toBe("2027-04");
    expect(r.months[3]!.balanceCents).toBe(-20_000);
    expect(r.coverageMonths).toBe(2);
    expect(r.coverageDate).toBe("2027-02-04");
  });

  it("lasts more than the horizon when income covers everything", () => {
    const r = runway(10_000, 50_000, flat(24, 60_000, 5_000), "2026-12-05");
    expect(r.runsOutMonth).toBeNull();
    expect(r.months).toHaveLength(24);
    expect(r.coverageMonths).toBe(0.2);
  });

  it("subtracts installments on top of the level", () => {
    expect(runway(100_000, 40_000, flat(3, 0, 20_000), "2026-12-05").runsOutMonth).toBe("2027-02");
  });

  it("a zero level means no limit without income", () => {
    const r = runway(100_000, 0, flat(24), "2026-12-05");
    expect(r.coverageMonths).toBeNull();
    expect(r.coverageDate).toBeNull();
    expect(r.runsOutMonth).toBeNull();
  });
});
