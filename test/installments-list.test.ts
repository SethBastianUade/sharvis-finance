import { describe, expect, it } from "vitest";
import { groupInstallments, type ListRow } from "../src/shared/entry.ts";

const r = (id: number, p: Partial<ListRow> = {}) => ({ id, seriesId: null, seriesKind: null, seriesIndex: null, amountCents: 1000, myShareCents: null, ...p }) as ListRow & { id: number };

describe("groupInstallments", () => {
  it("collapses one purchase's cuotas into one item with summed totals, in cuota order", () => {
    const rows = [
      r(1),
      r(16, { seriesId: 9, seriesKind: "cuotas", seriesIndex: 6, amountCents: 2000, myShareCents: 1000 }),
      r(11, { seriesId: 9, seriesKind: "cuotas", seriesIndex: 1, amountCents: 2000, myShareCents: 1000 }),
      r(12, { seriesId: 9, seriesKind: "cuotas", seriesIndex: 2, amountCents: 2001, myShareCents: 1001 }),
      r(20, { seriesId: 7, seriesKind: "repeticion", seriesIndex: 1 }),
    ];
    const out = groupInstallments(rows);
    expect(out.map((i) => i.kind)).toEqual(["single", "cuotas", "single"]);
    const g = out[1]!;
    if (g.kind !== "cuotas") throw new Error();
    expect(g.rows.map((x) => x.seriesIndex)).toEqual([1, 2, 6]);
    expect([g.amountCents, g.myShareCents]).toEqual([6001, 3001]);
  });

  it("shows a lone cuota (e.g. filtered to real) as a plain row; myShare falls back to the amount", () => {
    const out = groupInstallments([r(11, { seriesId: 9, seriesKind: "cuotas", seriesIndex: 1 })]);
    expect(out).toEqual([{ kind: "single", row: expect.objectContaining({ id: 11 }) }]);
    const g = groupInstallments([r(1, { seriesId: 3, seriesKind: "cuotas", seriesIndex: 1 }), r(2, { seriesId: 3, seriesKind: "cuotas", seriesIndex: 2 })])[0]!;
    expect(g.kind === "cuotas" && g.myShareCents).toBe(2000);
  });
});
