import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";

// Applies the real migrations to an in-memory SQLite (same engine as D1) and checks the CHECK constraints.
const MIGRATIONS = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
function apply(db: DatabaseSync, files: string[]) {
  for (const file of files) for (const stmt of readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")) db.exec(stmt);
}
function migratedDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  apply(db, MIGRATIONS);
  return db;
}

describe("multi-tenant migration (0004)", () => {
  it("gives every existing row to the first user and refuses rows without an owner afterwards", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const at = MIGRATIONS.indexOf("0004_multi_tenant.sql");
    apply(db, MIGRATIONS.slice(0, at));
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (7, 'owner@x.test', 'h', 's', 1), (9, 'other@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, name, kind, bucket) VALUES (1, 'Banco', 'banco', 'disponible');
      INSERT INTO accounts (id, name, kind, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (2, 'Visa', 'tarjeta', 30, 4, 8, 1);
      INSERT INTO card_statements VALUES (2, '2026-12', '2026-12-31', '2027-01-08');
      INSERT INTO groups (id, name) VALUES (1, 'Comida');
      INSERT INTO concepts (id, name, group_id, kind) VALUES (1, 'Super', 1, 'gasto');
      INSERT INTO series (id, kind, total) VALUES (1, 'repeticion', NULL);
      INSERT INTO movements (kind, date, cash_date, account_id, concept_id, amount_cents, my_share_cents, series_id, series_index)
        VALUES ('gasto', '2026-12-01', '2026-12-01', 1, 1, 100, 100, 1, 1);
      INSERT INTO series_skips (series_id, series_index) VALUES (1, 2);
    `);
    apply(db, MIGRATIONS.slice(at));
    for (const table of ["accounts", "card_statements", "groups", "concepts", "series", "movements", "series_skips"]) {
      expect(db.prepare(`SELECT DISTINCT user_id AS u FROM ${table}`).all(), table).toEqual([{ u: 7 }]);
    }
    expect(() => db.exec("INSERT INTO groups (name) VALUES ('Sin dueño')")).toThrow(/user_id required/);
    expect(() => db.exec("UPDATE accounts SET user_id = NULL WHERE id = 1")).toThrow(/user_id required/);
    // Names are unique per user now, not globally.
    expect(() => db.exec("INSERT INTO groups (user_id, name) VALUES (9, 'Comida')")).not.toThrow();
    expect(() => db.exec("INSERT INTO groups (user_id, name) VALUES (7, 'Comida')")).toThrow(/UNIQUE/);
  });
});

describe("card payments migration (0005)", () => {
  it("pays every past statement from its paying account once, so balances do not move", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const at = MIGRATIONS.indexOf("0005_card_payments.sql");
    apply(db, MIGRATIONS.slice(0, at));
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Banco', 'banco', 'disponible');
      INSERT INTO accounts (id, user_id, name, kind, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (2, 1, 'Visa', 'tarjeta', 30, 4, 8, 1);
      INSERT INTO groups (id, user_id, name) VALUES (1, 1, 'Comida');
      INSERT INTO concepts (id, user_id, name, group_id, kind) VALUES (1, 1, 'Super', 1, 'gasto'), (2, 1, 'Devolución', 1, 'reintegro');
      INSERT INTO movements (user_id, kind, status, date, cash_date, account_id, concept_id, amount_cents, my_share_cents, source) VALUES
        (1, 'gasto',   'real',     '2026-10-20', '2026-11-05', 2, 1, 3000, 3000, 'import'),
        (1, 'gasto',   'real',     '2026-10-21', '2026-11-05', 2, 1, 2000, 2000, 'import'),
        (1, 'ingreso', 'real',     '2026-10-22', '2026-11-05', 2, 2,  500, NULL, 'import'),
        (1, 'gasto',   'real',     '2026-11-20', '2026-12-08', 2, 1, 4000, 4000, 'manual'),
        (1, 'gasto',   'previsto', '2026-11-21', '2026-11-05', 2, 1, 9999, 9999, 'manual');
    `);
    apply(db, MIGRATIONS.slice(at));
    const pays = () => db.prepare("SELECT account_id AS f, to_account_id AS t, amount_cents AS c, date, statement_due_date AS due, source FROM movements WHERE kind = 'transfer'").all();
    // Due on or before the cutoff: paid for the real total (refund netted); December's stays unpaid.
    expect(pays()).toEqual([{ f: 1, t: 2, c: 4500, date: "2026-11-05", due: "2026-11-05", source: "import" }]);
    // Idempotent: running the backfill again adds nothing.
    db.exec(readFileSync("migrations/0005_card_payments.sql", "utf8").split("--> statement-breakpoint")[2]!);
    expect(pays()).toHaveLength(1);
  });
});

describe("schema constraints", () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = migratedDb();
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'u@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Banco', 'banco', 'disponible'), (2, 1, 'Broker', 'broker', 'invertido');
      INSERT INTO accounts (id, user_id, name, kind, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (3, 1, 'Visa', 'tarjeta', 30, 4, 8, 1);
      INSERT INTO groups (id, user_id, name) VALUES (1, 1, 'Comida');
      INSERT INTO concepts (id, user_id, name, group_id, kind) VALUES (1, 1, 'Supermercado', 1, 'gasto');
    `);
  });

  const insert = (cols: string, vals: string) => () => db.exec(`INSERT INTO movements (user_id, ${cols}) VALUES (1, ${vals})`);
  const base = "kind, date, cash_date, account_id, amount_cents";

  it("accepts a valid expense, shared expense, transfer and signed adjustment", () => {
    expect(insert(`${base}, concept_id, my_share_cents`, "'gasto', '2026-12-05', '2027-01-10', 3, 1850000, 1, 925000")).not.toThrow();
    expect(insert(`${base}, to_account_id`, "'transfer', '2026-12-05', '2026-12-05', 1, 30000000, 2")).not.toThrow();
    expect(insert(base, "'ajuste', '2026-12-05', '2026-12-05', 1, -150000")).not.toThrow();
  });

  it("rejects a card without closing/due days and a bank with a bucketless shape", () => {
    expect(() => db.exec("INSERT INTO accounts (user_id, name, kind) VALUES (1, 'Amex', 'tarjeta')")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO accounts (user_id, name, kind) VALUES (1, 'Efectivo', 'efectivo')")).toThrow(/CHECK/);
  });

  it("rejects a corrected card statement due before it closes", () => {
    expect(() => db.exec("INSERT INTO card_statements (account_id, month, closing_date, due_date, user_id) VALUES (3, '2026-12', '2026-12-31', '2027-01-08', 1)")).not.toThrow();
    expect(() => db.exec("INSERT INTO card_statements (account_id, month, closing_date, due_date, user_id) VALUES (3, '2027-01', '2027-01-28', '2027-01-28', 1)")).toThrow(/CHECK/);
  });

  it("rejects an expense whose share exceeds the amount or is missing", () => {
    expect(insert(`${base}, concept_id, my_share_cents`, "'gasto', '2026-12-05', '2026-12-05', 1, 1000, 1, 2000")).toThrow(/CHECK/);
    expect(insert(`${base}, concept_id`, "'gasto', '2026-12-05', '2026-12-05', 1, 1000, 1")).toThrow(/CHECK/);
  });

  it("rejects transfers to the same account, non-positive amounts and half-set series", () => {
    expect(insert(`${base}, to_account_id`, "'transfer', '2026-12-05', '2026-12-05', 1, 1000, 1")).toThrow(/CHECK/);
    expect(insert(`${base}, concept_id, my_share_cents`, "'gasto', '2026-12-05', '2026-12-05', 1, 0, 1, 0")).toThrow(/CHECK/);
    expect(insert(`${base}, concept_id, series_index`, "'ingreso', '2026-12-05', '2026-12-05', 1, 1000, 1, 2")).toThrow(/CHECK/);
  });
});

describe("prices with 6 decimals (0009)", () => {
  it("scales existing prices by 10^4, keeps booked cents and the CHECKs on the renamed columns", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const at = MIGRATIONS.indexOf("0009_price_e6.sql");
    apply(db, MIGRATIONS.slice(0, at));
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido');
      INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_cents, ref_price_cents, price_mode, manual_price_cents, booked_cents)
        VALUES (1, 1, 'letra', 'S29E7', 'ARS', 100000000, 10780, NULL, 'manual', 10790, 10780);
      INSERT INTO prices VALUES ('dolarapi', 'MEP', 165940, 'ARS', '2026-12-05T13:00:00Z');
    `);
    apply(db, MIGRATIONS.slice(at));
    expect(db.prepare("SELECT avg_price_e6 AS a, ref_price_e6 AS r, manual_price_e6 AS m, booked_cents AS b FROM positions").get()).toEqual({ a: 107_800_000, r: null, m: 107_900_000, b: 10780 });
    expect(db.prepare("SELECT price_e6 AS p FROM prices").get()).toEqual({ p: 1_659_400_000 });
    expect(() => db.exec("UPDATE positions SET manual_price_e6 = NULL")).toThrow(/CHECK/); // manual needs a price
    expect(() => db.exec("UPDATE positions SET avg_price_e6 = -1")).toThrow(/CHECK/);
  });
});

describe("bono type (0010)", () => {
  it("rebuilds positions keeping every row and id, accepts bono and still enforces the CHECKs", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const at = MIGRATIONS.indexOf("0010_bono.sql");
    apply(db, MIGRATIONS.slice(0, at));
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido');
      INSERT INTO positions (id, user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6, booked_cents, created_at)
        VALUES (7, 1, 1, 'letra', 'S29E7', 'ARS', 100000000, 107800000, 10780, '2026-12-01T00:00:00Z');
    `);
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'bono', 'AE38', 'ARS', 1, 1)")).toThrow(/CHECK/);
    apply(db, MIGRATIONS.slice(at));
    expect(db.prepare("SELECT id, type, avg_price_e6 AS a, booked_cents AS b, created_at AS c FROM positions").all()).toEqual([{ id: 7, type: "letra", a: 107_800_000, b: 10780, c: "2026-12-01T00:00:00Z" }]);
    db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'bono', 'AE38', 'ARS', 3000000000, 117740000000)");
    expect(db.prepare("SELECT max(id) AS id FROM positions").get()).toEqual({ id: 8 }); // autoincrement continues
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'fondo', 'X', 'ARS', 1, 1)")).toThrow(/CHECK/);
    expect(() => db.exec("UPDATE positions SET quantity_e8 = 0")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 99, 'bono', 'X', 'ARS', 1, 1)")).toThrow(/FOREIGN KEY/);
  });
});

describe("accion type (0012)", () => {
  it("rebuilds positions keeping every row and id, accepts accion and still enforces the CHECKs", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const at = MIGRATIONS.indexOf("0012_accion.sql");
    apply(db, MIGRATIONS.slice(0, at));
    db.exec(`
      INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1);
      INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido');
      INSERT INTO positions (id, user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6, booked_cents, created_at)
        VALUES (7, 1, 1, 'bono', 'AE38', 'ARS', 100000000, 107800000, 10780, '2026-12-01T00:00:00Z');
    `);
    const before = db.prepare("SELECT * FROM positions").all();
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'accion', 'GGAL', 'ARS', 1, 1)")).toThrow(/CHECK/);
    apply(db, MIGRATIONS.slice(at));
    expect(db.prepare("SELECT * FROM positions").all()).toEqual(before);
    db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'accion', 'GGAL', 'ARS', 1000000000, 4500000000)");
    expect(db.prepare("SELECT max(id) AS id FROM positions").get()).toEqual({ id: 8 });
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, 'fondo', 'X', 'ARS', 1, 1)")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 99, 'accion', 'X', 'ARS', 1, 1)")).toThrow(/FOREIGN KEY/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'positions' AND name NOT LIKE 'sqlite_%'").all()).toEqual([{ name: "positions_user_idx" }]);
  });
});
