import { describe, expect, it } from "vitest";
import { conceptsForAccount, defaultStatus, installmentPreview, lastRow, linksForNew, nameClash, onlyGroup, shareForEdit, topAccounts, topConcepts, type RecentRow } from "../src/shared/entry.ts";

const rows: RecentRow[] = [
  { id: 1, kind: "gasto", accountId: 10, conceptId: 100 },
  { id: 2, kind: "gasto", accountId: 10, conceptId: 200 },
  { id: 3, kind: "gasto", accountId: 11, conceptId: 200 },
  { id: 4, kind: "ingreso", accountId: 12, conceptId: 300 },
  { id: 5, kind: "gasto", accountId: 10, conceptId: 100 },
  { id: 6, kind: "transfer", accountId: 12, conceptId: null },
];

describe("entry defaults", () => {
  it("future dates default to previsto", () => {
    expect(defaultStatus("2026-12-08", "2026-12-07")).toBe("previsto");
    expect(defaultStatus("2026-12-07", "2026-12-07")).toBe("real");
    expect(defaultStatus("2026-12-01", "2026-12-07")).toBe("real");
  });
  it("ranks concepts by use, ties by recency, per kind", () => {
    expect(topConcepts(rows, "gasto")).toEqual([100, 200]); // both used twice; 100 was used last (id 5)
    expect(topConcepts(rows, "ingreso")).toEqual([300]);
    expect(topConcepts(rows, "transfer")).toEqual([]);
    expect(topConcepts(rows, "gasto", 1)).toEqual([100]);
  });
  it("shows every account up to 5, else the 4 most used, ties in list order", () => {
    expect(topAccounts(rows, "gasto", [12, 11, 10])).toEqual([12, 11, 10]);
    expect(topAccounts(rows, "gasto", [1, 2, 3, 11, 10, 4])).toEqual([10, 11, 1, 2]);
    const moves: RecentRow[] = [{ id: 1, kind: "transfer", accountId: 1, toAccountId: 6, conceptId: null }];
    expect(topAccounts(moves, "transfer", [1, 2, 3, 4, 5, 6], "toAccountId")).toEqual([6, 1, 2, 3]);
  });
  it("counts a purchase in cuotas as one use", () => {
    const row = { kind: "gasto" as const, conceptId: null };
    const many: RecentRow[] = [
      ...Array.from({ length: 12 }, (_, i) => ({ ...row, id: i + 1, accountId: 1, seriesId: 9 })),
      { ...row, id: 13, accountId: 6 },
      { ...row, id: 14, accountId: 6 },
    ];
    expect(topAccounts(many, "gasto", [1, 2, 3, 4, 5, 6])).toEqual([6, 1, 2, 3]);
  });
  it("picks the most recently created matching row", () => {
    expect(lastRow(rows, (r) => r.kind === "gasto")?.accountId).toBe(10);
    expect(lastRow(rows, (r) => r.kind === "gasto" && r.accountId === 11)?.conceptId).toBe(200);
    expect(lastRow(rows, (r) => r.kind === "ajuste")).toBeUndefined();
  });
  it("previews installments", () => {
    expect(installmentPreview(6, 12_000_000, "2026-12-11")).toBe("6 × $ 20.000 · 1.ª vence 11/12");
    expect(installmentPreview(1, 350_000, "2027-01-08")).toBe("Vence 08/01");
    expect(installmentPreview(3, null, "2027-01-08")).toBe("3 cuotas · 1.ª vence 08/01");
  });
  it("shows whole percentages as %", () => {
    expect(shareForEdit(1_000_000, 500_000)).toEqual({ mode: "pct", value: 50 });
    expect(shareForEdit(1_000_100, 330_033)).toEqual({ mode: "pct", value: 33 });
    expect(shareForEdit(1_000_000, 123_456)).toEqual({ mode: "amount", value: 123_456 });
  });
});

describe("conceptsForAccount", () => {
  const cs = [
    { id: 1, name: "UADE", accountIds: [] },
    { id: 2, name: "Gastos de tarjeta", accountIds: [20, 21] },
    { id: 3, name: "Super", accountIds: [] },
    { id: 4, name: "Comisiones", accountIds: [30] },
  ];
  const names = (acc: number | null) => conceptsForAccount(cs, acc).map((c) => c.name);
  it("shows only an account's own concepts when it has any", () => {
    expect(names(20)).toEqual(["Gastos de tarjeta"]);
    expect(names(30)).toEqual(["Comisiones"]);
  });
  it("shows the unlinked ones everywhere else, never another account's", () => {
    expect(names(10)).toEqual(["UADE", "Super"]);
    expect(names(null)).toEqual(["UADE", "Super"]);
  });
});

describe("creating a concept from the entry form", () => {
  it("links it to the chosen account only when that account has its own concepts", () => {
    const pool = [{ accountIds: [20] }, { accountIds: [] }];
    expect(linksForNew(pool, 20)).toEqual([20]);
    expect(linksForNew(pool, 10)).toEqual([]);
    expect(linksForNew(pool, null)).toEqual([]);
  });
  it("preselects a group only when every concept uses the same one", () => {
    expect(onlyGroup([{ groupId: 1 }, { groupId: 1 }])).toBe(1);
    expect(onlyGroup([{ groupId: 1 }, { groupId: 2 }])).toBeNull();
    expect(onlyGroup([])).toBeNull();
  });
  it("picks a name offered here and explains one that is not", () => {
    const c = (name: string, over = {}) => ({ name, kind: "gasto", active: true, accountIds: [] as number[], ...over });
    const all = [c("Café"), c("Viejo", { active: false }), c("Sueldo", { kind: "ingreso" }), c("Cuota", { accountIds: [20] }), c("Luz")];
    const clash = (name: string) => nameClash(name, all, [all[0]!], ["gasto"]);
    expect(clash(" cafe ")).toEqual({ pick: all[0] });
    expect(clash("viejo")).toEqual({ message: "Ya existe «Viejo», pero está desactivado. Activalo en Ajustes." });
    expect(clash("sueldo")).toEqual({ message: "Ya existe «Sueldo» como ingreso." });
    expect(clash("cuota")).toEqual({ message: "Ya existe «Cuota» para otras cuentas." });
    expect(clash("luz")).toMatchObject({ message: expect.stringContaining("sus propios conceptos") });
    expect(clash("Nafta")).toBeNull();
    expect(clash("")).toBeNull();
  });
});
