// Two users on the real Hono app over the real migrations: neither can see, change or point at the other's data.
import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { templateSql } from "../scripts/lib/template.ts";
import { addMonth, monthRange, todayAR } from "../src/shared/dates";
import { d1, migratedDb } from "./d1-shim";

let db: DatabaseSync;
let env: { DB: D1Database; AUTH_PEPPER: string };

async function signIn(id: number, email: string) {
  db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (?, ?, 'h', 'AAAAAAAAAAAAAAAAAAAAAA==', 1)").run(id, email);
  const token = `token-${id}`;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00Z')").run(await sha256Hex(token), id);
  return token;
}

const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await app.request(
    `http://app.test/api${path}`,
    {
      method,
      headers: { "content-type": "application/json", ...(token ? { cookie: `sid=${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: res.status, body: (await res.json()) as any };
};

describe("multi-tenant isolation", () => {
  let a: string, b: string;
  let bank: number, card: number, group: number, concept: number, mov: number;

  beforeEach(async () => {
    db = migratedDb();
    env = { DB: d1(db), AUTH_PEPPER: "pepper" };
    a = await signIn(1, "a@x.test");
    b = await signIn(2, "b@x.test");
    bank = (await call(a, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    card = (await call(a, "POST", "/accounts", { name: "Visa", kind: "tarjeta", closingDay: 30, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: bank })).body.id;
    group = (await call(a, "POST", "/groups", { name: "Comida", essential: true })).body.id;
    concept = (await call(a, "POST", "/concepts", { name: "Super", groupId: group, kind: "gasto" })).body.id;
    const created = await call(a, "POST", "/movements", { kind: "ajuste", date: "2026-12-01", accountId: bank, amountCents: 500000 });
    expect(created.status).toBe(201);
    mov = (await call(a, "POST", "/movements", { kind: "gasto", status: "previsto", date: "2026-12-02", accountId: bank, conceptId: concept, amountCents: 1000 })).body.ids[0];
  });

  it("confirm rejects a date after today and accepts today", async () => {
    const future = await call(a, "POST", "/agenda/confirm", { type: "row", id: mov, date: "2099-01-01" });
    expect(future.status).toBe(400);
    expect(future.body.error).toMatch(/posterior a hoy/);
    const today = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    expect((await call(a, "POST", "/agenda/confirm", { type: "row", id: mov, date: today })).status).toBe(200);
  });

  it("lists only the caller's own rows", async () => {
    for (const path of ["/accounts", "/groups", "/concepts", "/movements?month=2026-12"]) {
      expect((await call(b, "GET", path)).body, path).toEqual([]);
      expect((await call(a, "GET", path)).body.length, path).toBeGreaterThan(0);
    }
    const summaryA = (await call(a, "GET", "/summary?month=2026-12")).body;
    const summaryB = (await call(b, "GET", "/summary?month=2026-12")).body;
    expect(summaryB.kpis.disponibleCents).toBe(0);
    expect(summaryA.kpis.disponibleCents).not.toBe(0);
    expect((await call(b, "GET", "/agenda/due")).body.overdue ?? []).toEqual([]);
  });

  it("shows a dollar account's balance in dollars and keeps it out of the peso totals", async () => {
    const before = (await call(a, "GET", "/balances")).body;
    const usd = (await call(a, "POST", "/accounts", { name: "Dólares", kind: "banco", bucket: "disponible", currency: "USD" })).body.id;
    expect((await call(a, "POST", "/movements", { kind: "ajuste", date: "2026-12-01", accountId: usd, amountCents: 12_300 })).status).toBe(201);
    const after = (await call(a, "GET", "/balances")).body;
    expect(after.accounts.find((x: { id: number }) => x.id === usd).balanceCents).toBe(12_300);
    expect(after.totalDisponibleCents).toBe(before.totalDisponibleCents);
  });

  it("reports a dollar account's positions in pesos, apart from its dollars", async () => {
    const usd = (await call(a, "POST", "/accounts", { name: "Broker USD", kind: "broker", bucket: "invertido", currency: "USD" })).body.id;
    const pos = { accountId: usd, type: "otro", ticker: "ABC", quantityE8: 100_000_000, avgPriceE6: 500_000_000, priceMode: "manual", manualPriceE6: 500_000_000, funding: { mode: "none" } };
    expect((await call(a, "POST", "/investments", pos)).status).toBe(201);
    const row = (await call(a, "GET", "/balances")).body.accounts.find((x: { id: number }) => x.id === usd);
    expect(row).toMatchObject({ balanceCents: 0, investedCents: 50_000 });
  });

  it("filters movements by group and by cash month, like the summary's drill-down", async () => {
    // A card purchase on Dec 5 is paid in January: by date it is December, by cash date January.
    await call(a, "POST", "/movements", { kind: "gasto", status: "real", date: "2026-12-05", accountId: card, conceptId: concept, amountCents: 700 });
    const ids = (r: { body: { amountCents: number }[] }) => r.body.map((m) => m.amountCents).sort();
    expect(ids(await call(a, "GET", `/movements?month=2026-12&kind=gasto&groupId=${group}`))).toEqual([1000, 700].sort());
    expect(ids(await call(a, "GET", `/movements?month=2026-12&kind=gasto&groupId=${group}&by=cash`))).toEqual([1000]);
    expect(ids(await call(a, "GET", `/movements?month=2027-01&groupId=${group}&by=cash`))).toEqual([700]);
    expect((await call(b, "GET", `/movements?month=2026-12&groupId=${group}`)).body).toEqual([]);
  });

  it("refuses to read, change or delete another user's rows", async () => {
    expect((await call(b, "PATCH", `/accounts/${bank}`, { name: "Mío" })).status).toBe(404);
    expect((await call(b, "PATCH", `/groups/${group}`, { name: "Mío" })).status).toBe(404);
    expect((await call(b, "PATCH", `/concepts/${concept}`, { name: "Mío" })).status).toBe(404);
    expect((await call(b, "PATCH", `/movements/${mov}`, { amountCents: 1 })).status).toBe(404);
    expect((await call(b, "DELETE", `/movements/${mov}`)).status).toBe(404);
    expect((await call(b, "GET", `/accounts/${card}/statements`)).status).toBe(404);
    expect((await call(b, "PUT", `/accounts/${card}/statements/2026-12`, { closingDate: "2026-12-31", dueDate: "2027-01-08" })).status).toBe(404);
    expect((await call(b, "POST", "/agenda/confirm", { type: "row", id: mov })).status).toBe(404);
    expect((await call(b, "POST", "/agenda/skip", { type: "row", id: mov })).status).toBe(404);
    // Nothing of A's changed.
    expect((await call(a, "GET", "/movements?month=2026-12")).body.find((m: { id: number }) => m.id === mov).amountCents).toBe(1000);
  });

  it("refuses references to another user's accounts, groups and concepts", async () => {
    const bBank = (await call(b, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id; // same name is fine per user
    const bGroup = (await call(b, "POST", "/groups", { name: "Comida" })).body.id;
    const bConcept = (await call(b, "POST", "/concepts", { name: "Super", groupId: bGroup, kind: "gasto" })).body.id;
    expect([bBank, bGroup, bConcept].every(Number.isInteger)).toBe(true);

    expect((await call(b, "POST", "/movements", { kind: "ajuste", date: "2026-12-01", accountId: bank, amountCents: 1 })).status).toBe(400);
    expect((await call(b, "POST", "/movements", { kind: "gasto", date: "2026-12-01", accountId: bBank, conceptId: concept, amountCents: 1 })).status).toBe(400);
    expect((await call(b, "POST", "/movements", { kind: "transfer", date: "2026-12-01", accountId: bBank, toAccountId: bank, amountCents: 1 })).status).toBe(400);
    expect((await call(b, "POST", "/concepts", { name: "Otro", groupId: group, kind: "gasto" })).status).toBe(400);
    expect((await call(b, "POST", "/accounts", { name: "Amex", kind: "tarjeta", closingDay: 30, dueOffsetDays: 8, paysFromAccountId: bank })).status).toBe(400);
  });

  it("pays a card statement from the chosen account, in parts, and only through Agenda", async () => {
    const buy = (await call(a, "POST", "/movements", { kind: "gasto", date: todayAR(), accountId: card, conceptId: concept, amountCents: 30000 })).body.ids[0];
    const { cash_date: due } = db.prepare("SELECT cash_date FROM movements WHERE id = ?").get(buy) as { cash_date: string };
    const savings = (await call(a, "POST", "/accounts", { name: "Billetera", kind: "billetera", bucket: "disponible" })).body.id;
    await call(a, "POST", "/movements", { kind: "transfer", date: "2026-12-01", accountId: bank, toAccountId: savings, amountCents: 100000 });

    let bal = (await call(a, "GET", "/balances")).body;
    expect(bal.cards).toEqual([expect.objectContaining({ id: card, debtCents: 30000, nextDueDate: due, nextDueCents: 30000, paysFromAccountId: bank })]);
    expect(bal.totalDisponibleCents).toBe(500000); // the purchase does not touch any account
    expect(bal.availableAfterCardsCents).toBe(bal.totalDisponibleCents - bal.cardsPendingCents);

    // A transfer to a card outside a statement payment is refused.
    expect((await call(a, "POST", "/movements", { kind: "transfer", date: "2026-12-01", accountId: bank, toAccountId: card, amountCents: 1 })).status).toBe(400);
    // Someone else's account cannot pay it, nor can someone else pay A's card.
    const bBank = (await call(b, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    expect((await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due, fromAccountId: bBank })).status).toBe(400);
    expect((await call(b, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due, fromAccountId: bBank })).status).toBe(400);
    expect((await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due, fromAccountId: card })).status).toBe(400);

    // Part from the wallet, the rest from the default account.
    const part = await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due, fromAccountId: savings, amountCents: 10000 });
    expect([part.status, part.body.outstandingCents]).toEqual([201, 20000]);
    let item = (await call(a, "GET", `/agenda/due?until=${due}`)).body.days.flatMap((d: any) => d.lines).find((l: any) => l.type === "statement");
    expect([item.outstandingCents, item.paid]).toEqual([20000, false]);
    const rest = await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due });
    expect([rest.status, rest.body.outstandingCents]).toEqual([201, 0]);
    expect((await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: due })).status).toBe(409);

    bal = (await call(a, "GET", "/balances")).body;
    const byId = Object.fromEntries(bal.accounts.map((x: any) => [x.id, x.balanceCents]));
    expect([byId[bank], byId[savings], bal.cards[0].debtCents, bal.cards[0].nextDueDate]).toEqual([500000 - 100000 - 20000, 100000 - 10000, 0, null]);
    expect((await call(b, "GET", "/balances")).body.cards).toEqual([]);
  });

  it("lists a skipped month in Agenda until it is undone, only for its owner", async () => {
    const start = `${addMonth(todayAR().slice(0, 7), -2)}-01`;
    await call(a, "POST", "/movements", { kind: "gasto", status: "previsto", date: start, accountId: bank, conceptId: concept, amountCents: 2000, repeat: { mode: "monthly" } });
    const seriesId = (db.prepare("SELECT series_id AS s FROM movements WHERE date = ?").get(start) as { s: number }).s;
    const lastMonth = { seriesId, seriesIndex: 2 };
    const overdueKeys = (body: any) => body.overdue.map((l: any) => l.key);
    expect(overdueKeys((await call(a, "GET", "/agenda/due")).body)).toContain(`v:${seriesId}:2`);

    expect((await call(a, "POST", "/agenda/skip", { type: "virtual", ...lastMonth })).body.undo).toEqual(lastMonth);
    let due = (await call(a, "GET", "/agenda/due")).body;
    expect(due.skipped).toEqual([{ ...lastMonth, date: `${addMonth(start.slice(0, 7), 1)}-01`, cashDate: `${addMonth(start.slice(0, 7), 1)}-01`, conceptName: "Super", note: null, amountCents: 2000, kind: "gasto" }]);
    expect(overdueKeys(due)).not.toContain(`v:${seriesId}:2`);

    // Another user neither sees nor undoes it.
    expect((await call(b, "GET", "/agenda/due")).body.skipped).toEqual([]);
    expect((await call(b, "DELETE", `/agenda/skip?seriesId=${seriesId}&seriesIndex=2`)).body.deleted).toBe(0);
    expect((await call(a, "GET", "/agenda/due")).body.skipped).toHaveLength(1);

    expect((await call(a, "DELETE", `/agenda/skip?seriesId=${seriesId}&seriesIndex=2`)).body.deleted).toBe(1);
    due = (await call(a, "GET", "/agenda/due")).body;
    expect(due.skipped).toEqual([]);
    expect(overdueKeys(due)).toContain(`v:${seriesId}:2`);
  });

  it("searches all months ignoring case, accents and ñ, taking % literally, never across users", async () => {
    const cafe = (await call(a, "POST", "/concepts", { name: "Café", groupId: group, kind: "gasto" })).body.id;
    await call(a, "POST", "/movements", { kind: "gasto", date: "2020-03-05", accountId: bank, conceptId: cafe, amountCents: 111 });
    await call(a, "POST", "/movements", { kind: "gasto", date: "2026-12-02", accountId: bank, conceptId: concept, amountCents: 222, note: "Cena de AÑO nuevo" });
    await call(a, "POST", "/movements", { kind: "gasto", date: "2026-12-03", accountId: bank, conceptId: concept, amountCents: 333, note: "50% off" });
    const found = async (who: string, qs: string) => (await call(who, "GET", `/movements?${qs}`)).body.map((m: any) => m.amountCents);
    expect(await found(a, "q=cafe")).toEqual([111]);
    expect(await found(a, "q=CAF%C3%89")).toEqual([111]);
    expect(await found(a, "q=ano")).toEqual([222]);
    await call(a, "POST", "/movements", { kind: "gasto", date: "2020-03-06", accountId: bank, conceptId: concept, amountCents: 444, note: "Repuesto Citroën, FAÇADE" });
    expect(await found(a, "q=Citro%C3%ABn")).toEqual([444]);
    expect(await found(a, "q=facade")).toEqual([444]);
    expect(await found(a, "q=%25")).toEqual([333]);
    expect(await found(a, "q=_")).toEqual([]);
    expect(await found(a, "q=cafe&month=2026-12")).toEqual([]);
    expect(await found(a, "q=e&limit=2")).toEqual([333, 222]);
    expect((await call(a, "GET", "/movements?q=cafe")).body[0].groupName).toBe("Comida");
    expect(await found(b, "q=cafe")).toEqual([]);
  });

  it("corrects a balance with an ajuste for the difference, only on the caller's money accounts", async () => {
    const path = `/accounts/${bank}/balance`;
    expect((await call(b, "POST", path, { balanceCents: 1 })).status).toBe(404);
    expect((await call(a, "POST", `/accounts/${card}/balance`, { balanceCents: 1 })).status).toBe(400);
    const up = await call(a, "POST", path, { balanceCents: 700_000 });
    expect([up.status, up.body.diffCents]).toEqual([201, 200_000]);
    const down = await call(a, "POST", path, { balanceCents: -5_000 });
    expect([down.status, down.body.diffCents]).toEqual([201, -705_000]);
    expect((await call(a, "POST", path, { balanceCents: -5_000 })).body).toEqual({ id: null, diffCents: 0 });
    expect(db.prepare("SELECT kind, status, date, note, amount_cents AS cents FROM movements WHERE id = ?").get(down.body.id))
      .toEqual({ kind: "ajuste", status: "real", date: todayAR(), note: "Corrección de saldo", cents: -705_000 });
    await call(a, "PATCH", `/accounts/${bank}`, { active: false });
    expect((await call(a, "POST", path, { balanceCents: 0 })).status).toBe(400);
  });

  it("corrects the cash of an investment account apart from its positions, in its own currency", async () => {
    const account = async (name: string, currency: string) => (await call(a, "POST", "/accounts", { name, kind: "broker", bucket: "invertido", currency })).body.id;
    const ars = await account("Broker", "ARS"), usd = await account("Broker USD", "USD");
    const manual = { type: "otro", ticker: "ABC", quantityE8: 1e8, avgPriceE6: 500e6, priceMode: "manual", manualPriceE6: 500e6 };
    await call(a, "POST", "/investments", { ...manual, accountId: ars, funding: { mode: "cash" } });
    await call(a, "POST", "/investments", { ...manual, accountId: usd, funding: { mode: "none" } });
    const rows = async () => Object.fromEntries((await call(a, "GET", "/balances")).body.accounts.map((x: any) => [x.id, x]));
    expect((await rows())[ars]).toMatchObject({ cashCents: -50_000, balanceCents: 0 });
    expect((await call(a, "POST", `/accounts/${ars}/balance`, { balanceCents: 10_000 })).body.diffCents).toBe(60_000);
    expect((await call(a, "POST", `/accounts/${usd}/balance`, { balanceCents: 12_300 })).body.diffCents).toBe(12_300);
    const after = await rows();
    expect(after[ars]).toMatchObject({ cashCents: 10_000, balanceCents: 60_000 });
    expect(after[usd]).toMatchObject({ cashCents: 12_300, balanceCents: 12_300, investedCents: 50_000 });
    expect(after[bank].cashCents).toBeUndefined();
    const inv = (await call(a, "GET", "/investments")).body;
    expect(inv.accounts.find((x: any) => x.id === usd)).toMatchObject({ cashCents: 12_300, totalCents: 50_000 });
    expect(inv.totalCents).toBe(110_000);
  });

  it("flags as skipFinal exactly the pending rows whose omission returns no undo", async () => {
    const month = todayAR().slice(0, 7);
    const add = async (offset: number, repeat?: object) =>
      (await call(a, "POST", "/movements", { kind: "gasto", status: "previsto", date: `${addMonth(month, offset)}-01`, accountId: bank, conceptId: concept, amountCents: 100, ...(repeat && { repeat }) })).body.ids as number[];
    const [oneOff] = await add(0);
    const [first, later] = await add(0, { mode: "months", months: 2 });
    const [endless] = await add(0, { mode: "monthly" });
    const lines = async () => {
      const due = (await call(a, "GET", "/agenda/due")).body;
      return [...due.overdue, ...due.days.flatMap((d: any) => d.lines)].flatMap((l: any) => l.rows);
    };
    const flags = new Map((await lines()).map((r: any) => [r.id, !!r.skipFinal]));
    const weeks = (await call(a, "GET", `/agenda/weeks?month=${month}`)).body.blocks.flatMap((w: any) => w.lines).flatMap((l: any) => l.rows);
    expect(weeks.find((r: any) => r.id === oneOff).skipFinal).toBe(true);
    const virtual = (await lines()).find((r: any) => r.id === null);
    expect(virtual.skipFinal).toBeUndefined();
    // The later stored row goes first, while the first one is still there.
    for (const [rowId, final] of [[oneOff, true], [later, false], [first, true], [endless, true]] as const) {
      expect(flags.get(rowId!), `flag ${rowId}`).toBe(final);
      expect((await call(a, "POST", "/agenda/skip", { type: "row", id: rowId })).body.undo === null, `undo ${rowId}`).toBe(final);
    }
    const undo = (await call(a, "POST", "/agenda/skip", { type: "virtual", seriesId: virtual.seriesId, seriesIndex: virtual.seriesIndex })).body.undo;
    expect(undo).not.toBeNull();
  });

  it("moves the first stored month forward instead of dropping the unstored months after it", async () => {
    const month = todayAR().slice(0, 7);
    const [first] = (await call(a, "POST", "/movements", { kind: "gasto", status: "previsto", date: `${month}-01`, accountId: bank, conceptId: concept, amountCents: 100, repeat: { mode: "monthly" } })).body.ids;
    const seriesId = (db.prepare("SELECT series_id AS s FROM movements WHERE id = ?").get(first) as { s: number }).s;
    await call(a, "POST", "/agenda/confirm", { type: "virtual", seriesId, seriesIndex: 3 });
    expect((await call(a, "POST", "/agenda/skip", { type: "row", id: first })).body.undo).toBeNull();
    expect(db.prepare("SELECT series_index AS i, date FROM movements WHERE id = ?").get(first)).toEqual({ i: 2, date: `${addMonth(month, 1)}-01` });
  });

  it("compares the month in progress up to the same day, and a past month whole", async () => {
    const today = todayAR(), month = today.slice(0, 7), last = addMonth(month, -1);
    const gasto = (date: string, amountCents: number, status = "real") => call(a, "POST", "/movements", { kind: "gasto", status, date, accountId: bank, conceptId: concept, amountCents });
    const user = (await signIn(3, "c@x.test"));
    bank = (await call(user, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    const g = (await call(user, "POST", "/groups", { name: "Comida" })).body.id;
    concept = (await call(user, "POST", "/concepts", { name: "Super", groupId: g, kind: "gasto" })).body.id;
    a = user;
    await gasto(today, 300);
    await gasto(`${last}-01`, 200);
    // Later in the month than today, when the month still has such a day: out of the to-date comparison only.
    const end = monthRange(month).to;
    if (end > today) await gasto(end, 1000, "previsto");
    const now = (await call(a, "GET", `/summary?month=${month}`)).body.kpis;
    expect(now.toDate).toMatchObject({ day: today, consumisteCents: 300, consumistePrevCents: 200, gastoCents: 300, gastoPrevCents: 200 });
    expect([now.consumoChangeBp, now.gastoChangeBp]).toEqual([5000, 5000]);
    const before = (await call(a, "GET", `/summary?month=${last}`)).body.kpis;
    expect(before.toDate).toBeNull();
    expect(before.consumisteCents).toBe(200);
    await gasto(`${addMonth(month, -2)}-28`, 400);
    expect((await call(a, "GET", `/summary?month=${last}`)).body.kpis.consumoChangeBp).toBe(-5000);
  });

  it("keeps investment positions private and books a funded buy without double counting", async () => {
    const broker = (await call(a, "POST", "/accounts", { name: "Broker", kind: "broker", bucket: "invertido" })).body.id;
    db.prepare("INSERT INTO prices (source, ticker, price_e6, currency, fetched_at) VALUES ('data912_cedears', 'AAPL', 30400000000, 'ARS', '2026-12-05T13:00:00Z'), ('dolarapi', 'MEP', 1659400000, 'ARS', '2026-12-05T13:00:00Z'), ('coingecko', 'tether', 1000000, 'USD', '2026-12-05T13:00:00Z')").run();
    // 10 AAPL at $ 25.000 paid from the bank: transfer of $ 250.000 to the broker.
    const buy = await call(a, "POST", "/investments", { accountId: broker, type: "cedear", ticker: "aapl", quantityE8: 10e8, avgPriceE6: 25000e6, funding: { mode: "account", fromAccountId: bank, date: "2026-12-01" } });
    expect([buy.status, buy.body.amountCents]).toEqual([201, 25000000]);
    // 100 USDT she already had: no movement, valued at the MEP.
    const had = await call(a, "POST", "/investments", { accountId: broker, type: "cripto", ticker: "USDT", quantityE8: 100e8, avgPriceE6: 1e6, funding: { mode: "none" } });
    expect(had.status).toBe(201);

    const inv = (await call(a, "GET", "/investments")).body;
    expect(inv.accounts).toEqual([expect.objectContaining({ id: broker, cashCents: 0, totalCents: 30400000 + 16594000 })]);
    expect(inv.totalCents).toBe(30400000 + 16594000);
    expect(inv.totalUsdCents).toBe(Math.round(((30400000 + 16594000) * 100) / 165940)); // MEP 1.659,40
    expect(inv.positions.map((p: any) => [p.ticker, p.currency, p.valueCents])).toEqual([["AAPL", "ARS", 30400000], ["USDT", "USD", 16594000]]);
    const bal = (await call(a, "GET", "/balances")).body;
    expect(bal.buckets.invertido).toBe(30400000 + 16594000); // not + the 250.000 transferred
    expect(bal.totalDisponibleCents).toBe(500000 - 25000000);
    expect((await call(a, "GET", "/summary?month=2026-12")).body.kpis.invertidoCents).toBe(30400000 + 16594000);

    // Selling half returns its cost to the broker's cash; the total moves only by the position's value.
    await call(a, "PATCH", `/investments/${buy.body.id}`, { quantityE8: 5e8 });
    const after = (await call(a, "GET", "/investments")).body;
    expect(after.accounts[0].cashCents).toBe(12500000);
    expect(after.totalCents).toBe(12500000 + 15200000 + 16594000);
    // Manual price wins over the cache.
    await call(a, "PATCH", `/investments/${buy.body.id}`, { priceMode: "manual", manualPriceE6: 1e6 });
    expect((await call(a, "GET", "/investments")).body.positions.find((p: any) => p.ticker === "AAPL").priceE6).toBe(1e6);

    // B sees nothing, and can neither change, delete nor buy into A's accounts.
    expect((await call(b, "GET", "/investments")).body).toEqual(expect.objectContaining({ positions: [], accounts: [], totalCents: 0 }));
    expect((await call(b, "PATCH", `/investments/${buy.body.id}`, { quantityE8: 1 })).status).toBe(404);
    expect((await call(b, "DELETE", `/investments/${buy.body.id}`)).status).toBe(404);
    const bBank = (await call(b, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    const bBroker = (await call(b, "POST", "/accounts", { name: "Broker", kind: "broker", bucket: "invertido" })).body.id;
    const order = { type: "cedear", ticker: "AAPL", quantityE8: 1e8, avgPriceE6: 1e6 };
    expect((await call(b, "POST", "/investments", { ...order, accountId: broker, funding: { mode: "none" } })).status).toBe(400);
    expect((await call(b, "POST", "/investments", { ...order, accountId: bBroker, funding: { mode: "account", fromAccountId: bank, date: "2026-12-01" } })).status).toBe(400);
    expect((await call(a, "POST", "/investments", { ...order, accountId: bank, funding: { mode: "none" } })).status).toBe(400); // not invertido
    expect(bBank).toBeGreaterThan(0);
    expect((await call(a, "GET", "/investments")).body.positions).toHaveLength(2);
    expect((await call(a, "DELETE", `/investments/${had.body.id}`)).status).toBe(200);
  });

  it("limits failed logins per email and per IP, not globally", async () => {
    const fail = db.prepare("INSERT INTO login_attempts (ip, email, success) VALUES (?, ?, 0)");
    for (let i = 0; i < 5; i++) fail.run("1.1.1.1", "a@x.test");
    const login = (email: string, ip: string) => call(null, "POST", "/login", { email, password: "wrong" }, { "cf-connecting-ip": ip });
    expect((await login("a@x.test", "2.2.2.2")).status).toBe(429); // that email is locked from anywhere
    expect((await login("b@x.test", "2.2.2.2")).status).toBe(401); // another user from another IP is not
    expect((await login("b@x.test", "1.1.1.1")).status).toBe(429); // that IP is locked for every email
  });

  it("seeds the starter template once for a new user", () => {
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (3, 'c@x.test', 'h', 's', 1)").run();
    const seed = () => templateSql("c@x.test").forEach((s) => db.exec(s));
    seed();
    seed();
    const count = (t: string) => (db.prepare(`SELECT count(*) AS n FROM ${t} WHERE user_id = 3`).get() as { n: number }).n;
    expect([count("groups"), count("concepts"), count("accounts")]).toEqual([10, 22, 1]);
    expect(db.prepare("SELECT applies_next_month AS n FROM concepts WHERE user_id = 3 AND name = 'Sueldo'").get()).toEqual({ n: 1 });
    // The owner's data is left alone.
    templateSql("a@x.test").forEach((s) => db.exec(s));
    expect((db.prepare("SELECT count(*) AS n FROM groups WHERE user_id = 1").get() as { n: number }).n).toBe(1);
  });
  it("links concepts only to the caller's own accounts", async () => {
    const amex = (await call(a, "POST", "/accounts", { name: "Amex", kind: "tarjeta", closingDay: 30, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: bank })).body.id;
    const linked = await call(a, "POST", "/concepts", { name: "Gastos de tarjeta", groupId: group, kind: "gasto", accountIds: [amex, card, amex] });
    expect([linked.status, linked.body.accountIds]).toEqual([201, [amex, card]]);
    const patched = await call(a, "PATCH", `/concepts/${linked.body.id}`, { accountIds: [amex] });
    expect(patched.body.accountIds).toEqual([amex]);
    const list = (await call(a, "GET", "/concepts")).body;
    expect(list.find((c: any) => c.id === concept).accountIds).toEqual([]);
    expect(list.find((c: any) => c.id === linked.body.id).accountIds).toEqual([amex]);
    // B can neither link its concept to A's account nor touch A's links.
    const bGroup = (await call(b, "POST", "/groups", { name: "G", essential: false })).body.id;
    expect((await call(b, "POST", "/concepts", { name: "X", groupId: bGroup, kind: "gasto", accountIds: [amex] })).status).toBe(400);
    expect((await call(b, "PATCH", `/concepts/${linked.body.id}`, { accountIds: [] })).status).toBe(404);
    expect((await call(a, "PATCH", `/concepts/${linked.body.id}`, { accountIds: [] })).body.accountIds).toEqual([]);
  });

  it("adds a second buy of the same instrument to its position, paid from the broker's cash", async () => {
    const broker = (await call(a, "POST", "/accounts", { name: "IOL", kind: "broker", bucket: "invertido" })).body.id;
    db.prepare("INSERT INTO prices (source, ticker, price_e6, currency, fetched_at) VALUES ('data912_cedears', 'SPY', 40000000000, 'ARS', '2026-12-05T13:00:00Z')").run();
    // $ 600.000 moved into the broker first, then 10 SPY at $ 30.000 with that cash, then 10 more at $ 40.000.
    await call(a, "POST", "/movements", { kind: "transfer", date: "2026-12-01", accountId: bank, toAccountId: broker, amountCents: 60000000 });
    const first = await call(a, "POST", "/investments", { accountId: broker, type: "cedear", ticker: "SPY", quantityE8: 10e8, avgPriceE6: 30000e6, funding: { mode: "cash" } });
    expect([first.status, first.body.transferId, first.body.amountCents]).toEqual([201, null, 30000000]);
    const second = await call(a, "POST", "/investments", { accountId: broker, type: "cedear", ticker: "spy", quantityE8: 10e8, avgPriceE6: 40000e6, funding: { mode: "cash" } });
    expect([second.status, second.body.id, second.body.merged]).toEqual([200, first.body.id, true]);
    const inv = (await call(a, "GET", "/investments")).body;
    expect(inv.positions).toHaveLength(1);
    expect(inv.positions[0]).toEqual(expect.objectContaining({ quantityE8: 20e8, avgPriceE6: 35000e6, bookedCents: 70000000, valueCents: 80000000 }));
    // Cash left: 600.000 − 700.000 spent = −100.000; the broker is worth cash + 800.000 of SPY, never the transfer twice.
    expect(inv.accounts[0]).toEqual(expect.objectContaining({ cashCents: -10000000, totalCents: 70000000 }));
  });
});
