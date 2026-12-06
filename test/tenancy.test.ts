// Two users on the real Hono app over the real migrations: neither can see, change or point at the other's data.
import type { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { templateSql } from "../scripts/lib/template.ts";
import { addMonth, todayAR } from "../src/shared/dates";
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
    const buy = (await call(a, "POST", "/movements", { kind: "gasto", date: "2026-11-20", accountId: card, conceptId: concept, amountCents: 30000 })).body.ids[0];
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
});
