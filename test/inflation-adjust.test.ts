// Inflating future recurring amounts: the pure rule, and the setting wired through /projection.
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { addMonth, todayAR } from "../src/shared/dates";
import { adjustRows, inflateAmount, toTodayPesos, type Adjustable, type InflationRow } from "../src/shared/inflation";
import { sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { d1, migratedDb } from "./d1-shim";

const infl: InflationRow[] = [
  { month: "2026-10", kind: "real", pctBp: 200 },
  { month: "2026-11", kind: "real", pctBp: 250 },
  { month: "2026-11", kind: "rem", pctBp: 999 }, // a real figure wins over the expectation
  { month: "2026-12", kind: "rem", pctBp: 177 },
  { month: "2027-01", kind: "rem", pctBp: 177 },
];

describe("inflateAmount", () => {
  it("compounds each month after the base through the target, real then REM, rounding once", () => {
    const r = inflateAmount(100_000, "2026-10", "2027-01", infl);
    expect(r.cents).toBe(Math.round(100_000 * 1.025 * 1.0177 * 1.0177));
    expect(r.missing).toBe(false);
    expect(inflateAmount(100_000, "2026-10", "2026-10", infl).cents).toBe(100_000);
  });

  it("counts a month without data as 0% and flags it", () => {
    const r = inflateAmount(100_000, "2027-01", "2027-03", infl);
    expect(r).toEqual({ cents: 100_000, factor: 1, missing: true });
  });
});

describe("adjustRows", () => {
  const row = (o: Partial<Adjustable>): Adjustable => ({ kind: "gasto", status: "previsto", date: "2027-01-10", cashDate: "2027-01-10", amountCents: 10_000, myShareCents: 5_000, virtual: true, ...o });
  const today = "2026-12-06";
  const base = () => "2026-12";

  it("inflates only the kinds the mode covers", () => {
    const rows = [row({}), row({ kind: "ingreso", myShareCents: null })];
    const [g1, i1] = adjustRows(rows, "gastos", infl, today, base);
    expect(g1!.amountCents).toBe(10_177);
    expect(i1!.amountCents).toBe(10_000);
    const [g2, i2] = adjustRows(rows, "ingresos", infl, today, base);
    expect([g2!.amountCents, i2!.amountCents]).toEqual([10_000, 10_177]);
    expect(adjustRows(rows, "ambos", infl, today, base).map((r) => r.amountCents)).toEqual([10_177, 10_177]);
    expect(adjustRows(rows, "none", infl, today, base)).toBe(rows);
  });

  it("scales the user's share with the amount and keeps the nominal one", () => {
    const [g] = adjustRows([row({})], "ambos", infl, today, base);
    expect(g).toMatchObject({ amountCents: 10_177, myShareCents: 5_089, nominalCents: 10_000, inflationMissing: false });
  });

  it("leaves card installments, one-off previstos, real rows and anything already due alone", () => {
    const fixed = [
      row({ virtual: undefined, seriesKind: "cuotas" }),
      row({ virtual: undefined, seriesKind: null }),
      row({ status: "real" }),
      row({ cashDate: today, date: today }),
    ];
    expect(adjustRows(fixed, "ambos", infl, today, base).map((r) => r.amountCents)).toEqual([10_000, 10_000, 10_000, 10_000]);
    // A stored previsto month of a fixed repetition series does follow inflation.
    expect(adjustRows([row({ virtual: undefined, seriesKind: "repeticion" })], "ambos", infl, today, base)[0]!.amountCents).toBe(10_177);
  });

  it("flags rows priced across a month with no inflation data", () => {
    const [g] = adjustRows([row({ date: "2027-03-10", cashDate: "2027-03-10" })], "gastos", infl, today, base);
    expect(g).toMatchObject({ amountCents: 10_177, inflationMissing: true });
  });
});

describe("/settings and /projection", () => {
  async function setup() {
    const db: DatabaseSync = migratedDb();
    const env = { DB: d1(db), AUTH_PEPPER: "pepper" };
    for (const id of [1, 2]) {
      db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (?, ?, 'h', 'AAAAAAAAAAAAAAAAAAAAAA==', 1)").run(id, `u${id}@x.test`);
      db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00Z')").run(await sha256Hex(`t${id}`), id);
    }
    const call = async (u: number, method: string, path: string, body?: unknown) => {
      const res = await app.request(`http://app.test/api${path}`, { method, headers: { "content-type": "application/json", cookie: `sid=t${u}` }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
      return { status: res.status, body: (await res.json()) as any };
    };
    // 2% every month from this one on, so every future month has data.
    const now = todayAR().slice(0, 7);
    for (let i = 0; i < 14; i++) db.prepare("INSERT INTO inflation (month, kind, pct_bp) VALUES (?, 'rem', 200)").run(addMonth(now, i));
    return { call, now };
  }

  it("stores the mode per user and inflates only recurring rows of the chosen kind", async () => {
    const { call, now } = await setup();
    const bank = (await call(1, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    const card = (await call(1, "POST", "/accounts", { name: "Visa", kind: "tarjeta", closingDay: 30, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: bank })).body.id;
    const g = (await call(1, "POST", "/groups", { name: "Casa", essential: true })).body.id;
    const rent = (await call(1, "POST", "/concepts", { name: "Alquiler", groupId: g, kind: "gasto" })).body.id;
    const pay = (await call(1, "POST", "/concepts", { name: "Sueldo", groupId: g, kind: "ingreso" })).body.id;
    const start = `${addMonth(now, 1)}-05`;
    // Endless monthly rent and salary from next month; a 6-installment purchase on the card.
    await call(1, "POST", "/movements", { kind: "gasto", status: "previsto", date: start, accountId: bank, conceptId: rent, amountCents: 100_000, repeat: { mode: "monthly" } });
    await call(1, "POST", "/movements", { kind: "ingreso", status: "previsto", date: start, accountId: bank, conceptId: pay, amountCents: 500_000, repeat: { mode: "monthly" } });
    await call(1, "POST", "/movements", { kind: "gasto", status: "real", date: todayAR(), accountId: card, conceptId: rent, amountCents: 60_000, installments: 6 });

    const month = (p: any, k: number) => p.months.find((x: any) => x.month === addMonth(now, k));
    const nominal = (await call(1, "GET", "/projection?months=6")).body;
    expect((await call(1, "GET", "/settings")).body).toEqual({ inflationAdjust: "none", amountsView: "nominal" });

    expect((await call(1, "PUT", "/settings", { inflationAdjust: "gastos" })).status).toBe(200);
    const gastos = (await call(1, "GET", "/projection?months=6")).body;
    // Month +3: rent stored in +1, so two months of 2% (+1 is its base). Salary and installments unchanged.
    expect(month(gastos, 3).egresosCents - month(nominal, 3).egresosCents).toBe(Math.round(100_000 * 1.02 * 1.02) - 100_000);
    expect(month(gastos, 3).ingresosCents).toBe(month(nominal, 3).ingresosCents);
    expect(month(gastos, 3).cardDuesCents).toBe(month(nominal, 3).cardDuesCents);
    expect(month(gastos, 3).inflationDeltaCents).toBe(-(Math.round(100_000 * 1.02 * 1.02) - 100_000));
    expect(month(gastos, 1).egresosCents).toBe(month(nominal, 1).egresosCents); // the base month itself

    await call(1, "PUT", "/settings", { inflationAdjust: "ingresos" });
    const ingresos = (await call(1, "GET", "/projection?months=6")).body;
    expect(month(ingresos, 3).ingresosCents - month(nominal, 3).ingresosCents).toBe(Math.round(500_000 * 1.0404) - 500_000);
    expect(month(ingresos, 3).egresosCents).toBe(month(nominal, 3).egresosCents);

    // The other user still has the default, and a bad value is refused.
    expect((await call(2, "GET", "/settings")).body).toEqual({ inflationAdjust: "none", amountsView: "nominal" });
    expect((await call(1, "PUT", "/settings", { inflationAdjust: "todo" })).status).toBe(400);

    // "Pesos de hoy" is saved on its own, without touching the inflation mode.
    expect((await call(1, "PUT", "/settings", { amountsView: "real" })).status).toBe(200);
    expect((await call(1, "GET", "/settings")).body).toEqual({ inflationAdjust: "ingresos", amountsView: "real" });
    expect((await call(2, "GET", "/settings")).body).toEqual({ inflationAdjust: "none", amountsView: "nominal" });
    expect((await call(1, "PUT", "/settings", { amountsView: "otro" })).status).toBe(400);
    expect((await call(1, "PUT", "/settings", {})).status).toBe(400);
  });
});

describe("toTodayPesos", () => {
  const rows: InflationRow[] = [
    { month: "2026-10", kind: "real", pctBp: 200 },
    { month: "2026-11", kind: "real", pctBp: 250 },
    { month: "2026-12", kind: "rem", pctBp: 210 },
    { month: "2027-01", kind: "rem", pctBp: 200 },
  ];

  it("carries a past amount up by CPI and a future one down by expected inflation, round trip", () => {
    // 100.000 of Oct 2026 in Dec 2026 pesos: × 1,025 (Nov) × 1,021 (Dec, REM) = 104.652,5
    expect(toTodayPesos(10_000_000, "2026-10", "2026-12", rows)).toEqual({ cents: 10_465_250, missing: false });
    expect(toTodayPesos(10_000_000, "2026-12", "2026-12", rows)).toEqual({ cents: 10_000_000, missing: false });
    // Round trip: what today's 100.000 becomes in Jan 2027, back in today's pesos, is 100.000 again.
    const future = inflateAmount(10_000_000, "2026-12", "2027-01", rows).cents;
    expect(toTodayPesos(future, "2027-01", "2026-12", rows)).toEqual({ cents: 10_000_000, missing: false });
    // And the other way: Oct's amount in today's pesos, priced back to October.
    const today = toTodayPesos(1_234_567, "2026-10", "2026-12", rows).cents;
    expect(Math.round(today / inflateAmount(1, "2026-10", "2026-12", rows).factor)).toBe(1_234_567);
  });

  it("counts a month without data as 0% and flags it", () => {
    expect(toTodayPesos(10_000, "2027-02", "2026-12", rows)).toEqual({ cents: Math.round(10_000 / 1.02), missing: true });
    expect(toTodayPesos(10_000, "2026-08", "2026-10", rows)).toEqual({ cents: 10_200, missing: true });
  });
});
