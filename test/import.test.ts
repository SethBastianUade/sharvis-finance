import { describe, expect, it } from "vitest";
import { buildImport, keepInstallments, parseCuotas, parseMonthTitle, toSql, type Cell, type Mapping, type Sheet } from "../scripts/lib/import-core.ts";

// Builds a sheet from A1-style cells; "=123" marks a formula with cached value 123.
function sheet(name: string, cells: Record<string, string | number>): Sheet {
  const rows: Sheet["rows"] = [];
  for (const [addr, raw] of Object.entries(cells)) {
    const m = /^([A-Z]+)(\d+)$/.exec(addr)!;
    const c = [...m[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const r = Number(m[2]) - 1;
    const cell: Cell = typeof raw === "string" && raw.startsWith("=") ? { v: Number(raw.slice(1)), formula: true } : { v: raw };
    (rows[r] ??= [])[c] = cell;
  }
  return { name, rows };
}

const rule = { closingDay: 30, closingWeekday: 4, dueOffsetDays: 8 }; // last Thursday of the month, due 8 days later
const mapping: Mapping = {
  sheets: { economia: "^Plan (\\d{4})$", cards: "^Card (\\d{4})$" },
  accounts: { bank: "Banco", cards: [{ totalLabel: "TOTAL VISA", name: "Visa", ...rule }, { totalLabel: "TOTAL AMEX", name: "Amex", ...rule }] },
  salary: { header: "SUELDOS", concept: "Sueldo", group: "Ingresos" },
  card: { concept: "Tarjeta", group: "Tarjetas", refundConcept: "Reintegro tarjeta", refundGroup: "Reintegros", thirdPartyTitle: "Otro" },
  rows: {
    Alquiler: { kind: "gasto", concept: "Alquiler", group: "Fijos" },
    Devolucion: { kind: "reintegro", concept: "Devolución", group: "Reintegros" },
    Ahorro: { kind: "review", reason: "¿Entre cuentas?" },
    Regalo: { kind: "ingreso", concept: "Regalos", group: "Ingresos" },
    Total: { kind: "skip" },
  },
};
const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const cols = "HIJKLMNOPQRS".split("");

describe("cell parsers", () => {
  it("reads installments ignoring trailing marks", () => {
    expect(parseCuotas("13/15'")).toEqual({ k: 13, n: 15 });
    expect(parseCuotas("´2/2")).toEqual({ k: 2, n: 2 });
    expect(parseCuotas(1)).toEqual({ k: 1, n: 1 });
    expect(parseCuotas(null)).toEqual({ k: 1, n: 1 });
    expect(parseCuotas("16/12")).toBeNull();
    expect(parseCuotas("x")).toBeNull();
  });

  it("reads month titles with optional year", () => {
    expect(parseMonthTitle("Septiembre ' 2026")).toEqual({ month: 9, year: 2026 });
    expect(parseMonthTitle("Febrero Otro")).toEqual({ month: 2, year: null });
    expect(parseMonthTitle("TOTAL VISA")).toBeNull();
  });
});

describe("monthly sheet", () => {
  const cells: Record<string, string | number> = { A3: "SUELDOS", C3: "Extra", A4: "Noviembre", B4: 1000, C4: "*con bono", A5: "Diciembre", B5: 1100, A6: 2027, A7: "Enero", B7: 1200 };
  months.forEach((m, i) => (cells[`${cols[i]}15`] = m));
  cells["T15"] = "Enero"; // spills into next year, which has its own sheet
  Object.assign(cells, { A15: "Diciembre", G16: "Alquiler", H16: 500, T16: 600, G17: "Devolucion", I17: -50, G18: "Ahorro", J18: -70, G19: "Total", H19: "=500", G20: "Raro", H20: 1, K21: 9, G22: "Regalo", L22: -300, M22: 40 });
  const res = buildImport([sheet("Plan 2026", cells), sheet("Plan 2027", {})], mapping, "2026-12-05");

  it("imports salaries at month end, with the side note, and skips months owned by the next sheet", () => {
    const sal = res.movements.filter((m) => m.concept === "Sueldo");
    expect(sal.map((m) => [m.date, m.amountCents, m.status])).toEqual([
      ["2026-11-30", 100000, "real"],
      ["2026-12-31", 110000, "previsto"],
    ]);
    expect(sal[0]!.note).toBe("*con bono");
    expect(res.review.some((r) => r.cell === "B7" && r.reason.includes("2027"))).toBe(true);
  });

  it("dates salaries on the configured pay day of the following month; side columns keep month end", () => {
    const paid = buildImport([sheet("Plan 2026", cells), sheet("Plan 2027", {})], { ...mapping, salary: { ...mapping.salary, payDay: 2, monthOffset: 1 } }, "2026-12-05");
    const sal = paid.movements.filter((m) => m.concept === "Sueldo");
    expect(sal.map((m) => [m.date, m.cashDate, m.status])).toEqual([
      ["2026-12-02", "2026-12-02", "real"],
      ["2027-01-02", "2027-01-02", "previsto"],
    ]);
  });

  it("applies row rules: expenses, refunds as income, review, skip, unmapped and unnamed rows", () => {
    const rent = res.movements.find((m) => m.concept === "Alquiler")!;
    expect(rent).toMatchObject({ kind: "gasto", date: "2026-01-01", amountCents: 50000, myShareCents: 50000, account: "Banco" });
    expect(res.movements.find((m) => m.concept === "Devolución")).toMatchObject({ kind: "ingreso", amountCents: 5000, myShareCents: null });
    const reasons = res.review.map((r) => `${r.cell}:${r.reason}`);
    expect(reasons).toEqual(expect.arrayContaining(["J18:¿Entre cuentas?", "H20:Concepto sin mapear", "K21:Fila sin nombre", "T16:Mes cubierto por la hoja de 2027"]));
    // Money in is negative in the matrix; a positive "ingreso" there is suspicious and goes to review.
    expect(res.movements.find((m) => m.concept === "Regalos")).toMatchObject({ kind: "ingreso", amountCents: 30000, date: "2026-05-01" });
    expect(reasons).toContain("M22:Signo inesperado en un ingreso");
    const ignoring = buildImport([sheet("Plan 2026", cells), sheet("Plan 2027", {})], { ...mapping, ignoreCells: ["Plan 2026!K21"] }, "2026-12-05");
    expect(ignoring.review.some((r) => r.cell === "K21")).toBe(false);
    expect(res.movements.some((m) => m.amountCents === 50000 && m.date.startsWith("2027"))).toBe(false);
    expect(res.concepts.find((c) => c.name === "Devolución")?.kind).toBe("reintegro");
  });
});

describe("card sheets", () => {
  // Two statements side by side (Enero, Febrero 2026), each with a Visa block and a third-party Amex block below.
  const card2026 = sheet("Card 2026", {
    F5: "Enero' 2026", F6: "Fecha", G6: "Nombre", H6: "Precio", I6: "Cuotas",
    G7: "Libro", H7: 100, I7: "1/3*",
    G8: "Descuento", H8: -10,
    G9: "Total viaje", H9: 30, // a purchase named "Total…", not the total row
    F10: "TOTAL VISA", H10: "=120", // the sheet's own SUM missed a line
    F12: "Enero Otro", F13: "Fecha", G13: "Nombre", H13: "Precio", I13: "Cuotas",
    G14: "Zapatos", H14: 40, I14: "1/2",
    F15: "TOTAL AMEX", H15: "=40",
    K5: "Febrero' 2025", K6: "Fecha", L6: "Nombre", M6: "Precio", N6: "Cuotas", // year typo: the sequence wins
    L7: "Libro", M7: 100, N7: "2/3*",
    L8: "Zapatos", M8: 40, N8: "2/2",
    K9: "TOTAL VISA", M9: "=140",
  });
  // An older sheet with a different copy of the January statement: the 2026 sheet (where it is paid) wins.
  const card2025 = sheet("Card 2025", { F5: "Diciembre", K5: "Enero' 2026", K6: "Fecha", L6: "Nombre", M6: "Precio", N6: "Cuotas", L7: "Otro valor", M7: 999, K8: "TOTAL VISA", M8: "=999" });
  const res = buildImport([card2025, card2026], mapping, "2026-02-01");

  it("groups installments across statements into one series paid on each due date", () => {
    const libro = res.movements.filter((m) => m.note === "Libro");
    expect(libro.map((m) => [m.date, m.cashDate, m.series?.index, m.status])).toEqual([
      // December closed on its last Thursday (Dec 25), so the January purchase is dated Jan 1; due dates follow that rule.
      ["2026-01-01", "2026-02-06", 1, "previsto"],
      ["2026-01-01", "2026-03-06", 2, "previsto"],
    ]);
    expect(libro[0]!.series!.key).toBe(libro[1]!.series!.key);
    expect(res.series.find((s) => s.key === libro[0]!.series!.key)).toMatchObject({ kind: "cuotas", total: 3 });
  });

  it("keeps refunds as card income and third-party purchases with no share of mine", () => {
    expect(res.movements.find((m) => m.note === "Descuento")).toMatchObject({ kind: "ingreso", amountCents: 1000, account: "Visa", concept: "Reintegro tarjeta" });
    const zapatos = res.movements.filter((m) => m.note === "Zapatos");
    expect(zapatos.map((m) => [m.account, m.myShareCents])).toEqual([
      ["Amex", 0],
      ["Visa", 4000], // the February copy sits in the Visa block of its statement
    ]);
    expect(res.movements.find((m) => m.note === "Total viaje")?.amountCents).toBe(3000);
    const routed = buildImport([card2025, card2026], { ...mapping, card: { ...mapping.card, thirdPartyCard: "Visa" } }, "2026-02-01");
    expect(routed.movements.filter((m) => m.note === "Zapatos").map((m) => m.account)).toEqual(["Visa", "Visa"]);
  });

  it("cuts installments past the purchase's total and repeated positions", () => {
    const lines = [10, 11, 11, 12, 13].map((statement) => ({ statement, n: 3 }));
    expect(keepInstallments(lines, 10).map((x) => [x.l.statement, x.index])).toEqual([[10, 1], [11, 2], [12, 3]]);
  });

  it("uses the paying year's sheet for a repeated statement and reconciles against each TOTAL", () => {
    expect(res.movements.some((m) => m.note === "Otro valor")).toBe(false);
    expect(res.review.some((r) => r.reason.startsWith("Resumen repetido") && r.label === "2026-01")).toBe(true);
    const jan = res.reconciliation.find((r) => r.statement === "2026-01" && r.card === "Visa")!;
    expect([jan.sumCents, jan.totalCents]).toEqual([12000, 12000]);
    expect(res.reconciliation.find((r) => r.statement === "2026-02")).toMatchObject({ sumCents: 14000, totalCents: 14000 });
    expect(res.review.some((r) => r.reason.startsWith("Año del título"))).toBe(true);
  });

  it("emits idempotent SQL with escaped text and series rows right after their series", () => {
    const sql = toSql({ ...res, movements: [...res.movements, { ...res.movements[0]!, note: "O'Brien", series: undefined }] }, mapping);
    expect(sql.indexOf("DELETE FROM movements WHERE source = 'import'")).toBeLessThan(sql.indexOf("INSERT"));
    expect(sql).toContain("'O''Brien'");
    expect(sql).toContain("UPDATE concepts SET applies_next_month = 1 WHERE user_id = (SELECT min(id) FROM users) AND name = 'Sueldo';");
    expect(toSql(res, { ...mapping, salary: { ...mapping.salary, appliesNextMonth: false } })).toContain("SET applies_next_month = 0");
    expect(sql).toMatch(/INSERT INTO series \(user_id, kind, total\) VALUES \(\(SELECT min\(id\) FROM users\), 'cuotas', 3\);\nINSERT INTO movements [^;]*\(SELECT max\(id\) FROM series WHERE user_id = \(SELECT min\(id\) FROM users\)\), 1,/);
  });
});
