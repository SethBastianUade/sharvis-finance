// A D1Database over node:sqlite, just enough for drizzle-orm/d1, so route tests run the real Hono app and the real
// migrations without workerd. Batches run inside one transaction, like D1's.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function migratedDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")) db.exec(stmt);
  }
  return db;
}

type Param = null | number | bigint | string | Uint8Array;

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private params: Param[] = []) {}
  bind(...params: Param[]) {
    return new Stmt(this.db, this.sql, params);
  }
  async all() {
    return this.allSync();
  }
  allSync() {
    return { results: this.db.prepare(this.sql).all(...this.params) as Record<string, unknown>[], success: true, meta: {} };
  }
  async raw() {
    const st = this.db.prepare(this.sql);
    st.setReturnArrays(true);
    return st.all(...this.params) as unknown as unknown[][];
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async first() {
    return (this.allSync().results[0] ?? null) as unknown;
  }
}

export function d1(db: DatabaseSync) {
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.allSync());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
}
