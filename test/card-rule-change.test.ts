// Changing a card's closing rule only goes forward: earlier statements, their movements and payments stay as they were.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { d1, migratedDb } from "./d1-shim";

let db: DatabaseSync;
let env: { DB: D1Database; AUTH_PEPPER: string };

async function signIn(id: number, email: string) {
  db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (?, ?, 'h', 'AAAAAAAAAAAAAAAAAAAAAA==', 1)").run(id, email);
  const token = `token-${id}`;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00Z')").run(await sha256Hex(token), id);
  return token;
}

const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await app.request(
    `http://app.test/api${path}`,
    { method, headers: { "content-type": "application/json", cookie: `sid=${token}` }, body: body === undefined ? undefined : JSON.stringify(body) },
    env,
  );
  return { status: res.status, body: (await res.json()) as any };
};

const all = (sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

describe("card rule change", () => {
  let a: string, b: string;
  let bank: number, card: number, concept: number, form: Record<string, unknown>;

  const buy = async (date: string, amountCents: number, extra: object = {}) => {
    const res = await call(a, "POST", "/movements", { kind: "gasto", status: "real", date, accountId: card, conceptId: concept, amountCents, ...extra });
    expect(res.status).toBe(201);
    return res.body.ids as number[];
  };
  const cashDates = (ids: number[]) => ids.map((id) => db.prepare("SELECT cash_date FROM movements WHERE id = ?").get(id)!.cash_date);
  const patch = async (p: object) => {
    const res = await call(a, "PATCH", `/accounts/${card}`, { ...form, ...p });
    expect(res.status).toBe(200);
    Object.assign(form, p);
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T15:00:00Z"));
    db = migratedDb();
    env = { DB: d1(db), AUTH_PEPPER: "pepper" };
    a = await signIn(1, "a@x.test");
    b = await signIn(2, "b@x.test");
    bank = (await call(a, "POST", "/accounts", { name: "Banco", kind: "banco", bucket: "disponible" })).body.id;
    form = { name: "Visa", kind: "tarjeta", currency: "ARS", active: true, bucket: null, closingDay: 30, closingWeekday: 4, dueOffsetDays: 8, paysFromAccountId: bank };
    card = (await call(a, "POST", "/accounts", form)).body.id;
    const group = (await call(a, "POST", "/groups", { name: "Comida", essential: true })).body.id;
    concept = (await call(a, "POST", "/concepts", { name: "Super", groupId: group, kind: "gasto" })).body.id;
  });
  afterEach(() => vi.useRealTimers());

  it("keeps everything before the first new statement identical, twice in a row", async () => {
    const [old] = await buy("2026-10-10", 1000);
    expect((await call(a, "POST", "/agenda/confirm", { type: "statement", accountId: card, dueDate: "2026-11-06" })).status).toBeLessThan(300);
    // A real correction of an earlier statement and of a later one.
    await call(a, "PUT", `/accounts/${card}/statements/2026-11`, { closingDate: "2026-11-24", dueDate: "2026-12-03" });
    await call(a, "PUT", `/accounts/${card}/statements/2027-03`, { closingDate: "2027-03-05", dueDate: "2027-03-13" });
    const cuotas = await buy("2026-11-10", 6000, { installments: 6 });
    await buy("2026-10-20", 500, { repeat: { mode: "monthly" } });
    expect(cashDates(cuotas)).toEqual(["2026-12-03", "2027-01-08", "2027-02-05", "2027-03-05", "2027-03-13", "2027-05-07"]);

    const snapshot = async (before: string) => ({
      statements: (await call(a, "GET", `/accounts/${card}/statements?from=2026-09&count=12`)).body.filter((s: any) => s.dueDate < before),
      movements: all(`SELECT id, cash_date FROM movements WHERE account_id = ${card} AND cash_date < '${before}' ORDER BY id`),
      payments: all("SELECT id, statement_due_date FROM movements WHERE statement_due_date IS NOT NULL"),
      balances: (await call(a, "GET", "/balances")).body,
      due: (await call(a, "GET", "/agenda/due?until=2027-01-31")).body,
    });
    // Due lines before the boundary, paid state included.
    const past = (s: Awaited<ReturnType<typeof snapshot>>, before: string) => ({
      ...s,
      due: [...s.due.overdue, ...s.due.days.flatMap((d: any) => d.lines)].filter((l: any) => l.cashDate < before),
      statements: s.statements.map(({ overridden, ...rest }: any) => rest),
    });

    // Up to the due date of the last frozen statement (December).
    const before = await snapshot("2027-01-09");
    await patch({ closingDay: 7 });
    expect(past(await snapshot("2027-01-09"), "2027-01-09")).toEqual(past(before, "2027-01-09"));
    expect(cashDates([old!])).toEqual(["2026-11-06"]);
    // Jan closes Jan 7 (nearest 7); March keeps its real dates.
    expect(cashDates(cuotas)).toEqual(["2026-12-03", "2027-01-08", "2027-01-15", "2027-02-12", "2027-03-13", "2027-04-16"]);

    // A back-dated purchase into an old statement still gets the old due date.
    expect(cashDates(await buy("2026-10-15", 700))).toEqual(["2026-11-06"]);

    vi.setSystemTime(new Date("2027-01-20T15:00:00Z"));
    const second = await snapshot("2027-01-16");
    await patch({ closingDay: 20 });
    expect(past(await snapshot("2027-01-16"), "2027-01-16")).toEqual(past(second, "2027-01-16"));
    expect(cashDates(cuotas)).toEqual(["2026-12-03", "2027-01-08", "2027-01-15", "2027-02-26", "2027-03-13", "2027-04-30"]);
  });

  it("refuses a due date another statement already has, writing nothing", async () => {
    await buy("2026-12-10", 1000);
    const state = () => [all("SELECT * FROM card_statements"), all("SELECT * FROM movements")];
    const before = state();
    // November is due Dec 4, January Feb 5.
    for (const [closingDate, dueDate] of [["2026-11-30", "2026-12-04"], ["2026-12-31", "2027-02-05"]]) {
      const res = await call(a, "PUT", `/accounts/${card}/statements/2026-12`, { closingDate, dueDate });
      expect(res).toEqual({ status: 400, body: { error: "Otro resumen de esta tarjeta ya vence ese día" } });
    }
    expect(state()).toEqual(before);
  });

  it("writes no corrections on a rename", async () => {
    await buy("2026-10-10", 1000);
    await patch({ name: "Visa oro" });
    expect(all("SELECT * FROM card_statements")).toEqual([]);
  });

  it("also freezes when only the due offset changes", async () => {
    const ids = await buy("2026-11-10", 3000, { installments: 3 });
    await patch({ dueOffsetDays: 13 });
    expect(cashDates(ids)).toEqual(["2026-12-04", "2027-01-13", "2027-02-10"]);
  });

  it("never rewrites an older row that disagrees with the rule", async () => {
    const [odd] = await buy("2026-10-10", 1000);
    db.prepare("UPDATE movements SET cash_date = '2026-11-09' WHERE id = ?").run(odd!);
    await patch({ closingDay: 7 });
    await call(a, "PUT", `/accounts/${card}/statements/2027-02`, { closingDate: "2027-02-11", dueDate: "2027-02-19" });
    await call(a, "DELETE", `/accounts/${card}/statements/2027-02`);
    expect(cashDates([odd!])).toEqual(["2026-11-09"]);
  });

  it("refuses another user's rule change and writes nothing", async () => {
    await buy("2026-10-10", 1000);
    const state = () => [all("SELECT * FROM accounts"), all("SELECT * FROM card_statements"), all("SELECT * FROM movements")];
    const before = state();
    expect((await call(b, "PATCH", `/accounts/${card}`, { closingDay: 7, closingWeekday: 4, dueOffsetDays: 8 })).status).toBe(404);
    expect(state()).toEqual(before);
  });

  it("rolls the frozen statements back when the account update fails", async () => {
    await buy("2026-10-10", 1000);
    expect((await call(a, "PATCH", `/accounts/${card}`, { ...form, name: "Banco", closingDay: 7 })).status).toBe(409);
    expect(all("SELECT * FROM card_statements")).toEqual([]);
  });
});

describe("migration 0014", () => {
  it("resets the unused closing day of weekday rules only", () => {
    const db = new DatabaseSync(":memory:");
    const run = (file: string) => readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint").forEach((s) => db.exec(s));
    const files = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
    files.filter((f) => f < "0014").forEach(run);
    db.exec("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1)");
    db.exec("INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Banco', 'banco', 'disponible')");
    const card = db.prepare("INSERT INTO accounts (user_id, name, kind, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (1, ?, 'tarjeta', 7, ?, 8, 1)");
    card.run("Weekday", 4);
    card.run("Fixed", null);
    files.filter((f) => f >= "0014").forEach(run);
    expect(db.prepare("SELECT name, closing_day AS day FROM accounts WHERE kind = 'tarjeta' ORDER BY id").all()).toEqual([{ name: "Weekday", day: 30 }, { name: "Fixed", day: 7 }]);
    expect(migratedDb().prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
  });
});
