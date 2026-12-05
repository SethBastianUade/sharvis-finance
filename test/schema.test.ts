import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";

// Applies the real migrations to an in-memory SQLite (same engine as D1) and checks the CHECK constraints.
function migratedDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")) db.exec(stmt);
  }
  return db;
}

describe("schema constraints", () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = migratedDb();
    db.exec(`
      INSERT INTO accounts (id, name, kind, bucket) VALUES (1, 'Banco', 'banco', 'disponible'), (2, 'Broker', 'broker', 'invertido');
      INSERT INTO accounts (id, name, kind, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (3, 'Visa', 'tarjeta', 30, 4, 8, 1);
      INSERT INTO groups (id, name) VALUES (1, 'Comida');
      INSERT INTO concepts (id, name, group_id, kind) VALUES (1, 'Supermercado', 1, 'gasto');
    `);
  });

  const insert = (cols: string, vals: string) => () => db.exec(`INSERT INTO movements (${cols}) VALUES (${vals})`);
  const base = "kind, date, cash_date, account_id, amount_cents";

  it("accepts a valid expense, shared expense, transfer and signed adjustment", () => {
    expect(insert(`${base}, concept_id, my_share_cents`, "'gasto', '2026-12-05', '2027-01-10', 3, 1850000, 1, 925000")).not.toThrow();
    expect(insert(`${base}, to_account_id`, "'transfer', '2026-12-05', '2026-12-05', 1, 30000000, 2")).not.toThrow();
    expect(insert(base, "'ajuste', '2026-12-05', '2026-12-05', 1, -150000")).not.toThrow();
  });

  it("rejects a card without closing/due days and a bank with a bucketless shape", () => {
    expect(() => db.exec("INSERT INTO accounts (name, kind) VALUES ('Amex', 'tarjeta')")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO accounts (name, kind) VALUES ('Efectivo', 'efectivo')")).toThrow(/CHECK/);
  });

  it("rejects a corrected card statement due before it closes", () => {
    expect(() => db.exec("INSERT INTO card_statements VALUES (3, '2026-12', '2026-12-31', '2027-01-08')")).not.toThrow();
    expect(() => db.exec("INSERT INTO card_statements VALUES (3, '2027-01', '2027-01-28', '2027-01-28')")).toThrow(/CHECK/);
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
