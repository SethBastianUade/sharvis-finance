// Card purchases in dollars: pure conversion/refresh rules, plus the API and the cron re-valuation on real migrations.
import type { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { arsFromUsd, followsRate, rescaleShare } from "../src/shared/fx";
import { sha256Hex } from "../src/worker/auth/password";
import * as schema from "../src/worker/db/schema";
import { refreshFxMovements } from "../src/worker/fx";
import { app } from "../src/worker/index";
import { d1, migratedDb } from "./d1-shim";

describe("fx helpers", () => {
  it("converts USD cents at the rate and rounds to the cent", () => {
    expect(arsFromUsd(2000, 1_200_500_000)).toBe(2_401_000); // US$ 20 × 1200,50 = $ 24.010,00
    expect(arsFromUsd(488, 1_234_567_000)).toBe(602_469); // 4,88 × 1234,567 = $ 6.024,69
    expect(arsFromUsd(1, 1_000_000)).toBe(1);
    expect(arsFromUsd(3, 1_500_000)).toBe(5); // 4,5 rounds up
  });
  it("follows the rate until the statement is due or paid", () => {
    const m = { origCurrency: "USD", cashDate: "2026-12-10", paid: false };
    expect(followsRate(m, "2026-12-07")).toBe(true);
    expect(followsRate(m, "2026-12-10")).toBe(true); // the due day still refreshes
    expect(followsRate(m, "2026-12-11")).toBe(false);
    expect(followsRate({ ...m, paid: true }, "2026-12-07")).toBe(false);
    expect(followsRate({ ...m, origCurrency: null }, "2026-12-07")).toBe(false);
  });
  it("keeps the user's share proportional", () => {
    expect(rescaleShare(null, 1000, 2000)).toBeNull();
    expect(rescaleShare(500, 1000, 2000)).toBe(1000);
    expect(rescaleShare(1000, 1000, 800)).toBe(800);
  });
});

describe("USD card purchases (API)", () => {
  let db: DatabaseSync;
  let env: { DB: D1Database; AUTH_PEPPER: string };
  let a: string, b: string, bank: number, card: number, concept: number;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await app.request(`http://app.test/api${path}`, { method, headers: { "content-type": "application/json", cookie: `sid=${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const signIn = async (id: number) => {
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (?, ?, 'h', 'AAAAAAAAAAAAAAAAAAAAAA==', 1)").run(id, `u${id}@x.test`);
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00Z')").run(await sha256Hex(`t${id}`), id);
    return `t${id}`;
  };
  const setRate = (e6: number) =>
    db.prepare("INSERT INTO prices (source, ticker, price_e6, currency, fetched_at) VALUES ('dolarapi', 'OFICIAL', ?, 'ARS', ?) ON CONFLICT(source, ticker) DO UPDATE SET price_e6 = excluded.price_e6, fetched_at = excluded.fetched_at").run(e6, new Date().toISOString().slice(0, 19) + "Z");
  const usd = (extra = {}) => ({ kind: "gasto", date: new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10), accountId: card, conceptId: concept, origCurrency: "USD", origAmountCents: 2000, ...extra });
  const row = (id: number) => db.prepare("SELECT * FROM movements WHERE id = ?").get(id) as any;

  beforeEach(async () => {
    db = migratedDb();
    env = { DB: d1(db), AUTH_PEPPER: "pepper" };
    a = await signIn(1);
    b = await signIn(2);
    setRate(1_000_000_000);
    bank = (await call(a, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    card = (await call(a, "POST", "/accounts", { name: "Visa", kind: "tarjeta", closingDay: 28, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: bank })).body.id;
    const g = (await call(a, "POST", "/groups", { name: "Suscripciones", essential: false })).body.id;
    concept = (await call(a, "POST", "/concepts", { name: "Software", groupId: g, kind: "gasto" })).body.id;
  });

  it("GET /fx/oficial returns the stored rate", async () => {
    const r = await call(a, "GET", "/fx/oficial");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ rate: 1000, rateE6: 1_000_000_000 });
  });

  it("creates a USD purchase valued at the official rate", async () => {
    const r = await call(a, "POST", "/movements", usd());
    expect(r.status).toBe(201);
    expect(row(r.body.ids[0])).toMatchObject({ amount_cents: 2_000_000, orig_currency: "USD", orig_amount_cents: 2000, fx_rate_e6: 1_000_000_000, currency: "ARS" });
    const list = await call(a, "GET", "/movements?month=" + usd().date.slice(0, 7));
    expect(list.body[0]).toMatchObject({ origCurrency: "USD", origAmountCents: 2000, amountCents: 2_000_000 });
  });

  it("rejects bad shapes", async () => {
    expect((await call(a, "POST", "/movements", usd({ accountId: bank }))).status).toBe(400); // not a card
    expect((await call(a, "POST", "/movements", usd({ origCurrency: "EUR" }))).status).toBe(400);
    expect((await call(a, "POST", "/movements", usd({ origAmountCents: 0 }))).status).toBe(400);
    expect((await call(a, "POST", "/movements", usd({ amountCents: 5 }))).status).toBe(400); // both amounts
    expect((await call(a, "POST", "/movements", usd({ installments: 3 }))).status).toBe(400);
    expect((await call(b, "POST", "/movements", usd())).status).toBe(400); // someone else's card
  });

  it("editing keeps the USD amount editable and refuses a peso amount", async () => {
    const id = (await call(a, "POST", "/movements", usd())).body.ids[0];
    setRate(1_100_000_000);
    expect((await call(a, "PATCH", `/movements/${id}`, { origAmountCents: 1000 })).status).toBe(200);
    expect(row(id)).toMatchObject({ amount_cents: 1_100_000, orig_amount_cents: 1000, fx_rate_e6: 1_100_000_000 });
    expect((await call(a, "PATCH", `/movements/${id}`, { amountCents: 5 })).status).toBe(400);
    expect((await call(b, "PATCH", `/movements/${id}`, { origAmountCents: 1 })).status).toBe(404);
  });

  it("the cron re-values open statements and freezes paid or due ones", async () => {
    const open = (await call(a, "POST", "/movements", usd())).body.ids[0];
    const old = (await call(a, "POST", "/movements", usd({ date: "2026-01-05" }))).body.ids[0]; // statement long due
    db.prepare("UPDATE movements SET cash_date = '2999-01-10' WHERE id = ?").run(open);
    const paid = (await call(a, "POST", "/movements", usd())).body.ids[0];
    db.prepare("UPDATE movements SET cash_date = '2999-02-10' WHERE id = ?").run(paid);
    db.prepare("INSERT INTO movements (user_id, kind, status, date, cash_date, account_id, to_account_id, amount_cents, statement_due_date) VALUES (1, 'transfer', 'real', '2026-12-01', '2026-12-01', ?, ?, 1, '2999-02-10')").run(bank, card);
    setRate(1_200_000_000);
    const n = await refreshFxMovements(drizzle(env.DB, { schema }), "2026-12-07");
    expect(n).toBe(1);
    expect(row(open)).toMatchObject({ amount_cents: 2_400_000, fx_rate_e6: 1_200_000_000 });
    expect(row(paid).amount_cents).toBe(2_000_000);
    expect(row(old).amount_cents).toBe(2_000_000);
  });
});
