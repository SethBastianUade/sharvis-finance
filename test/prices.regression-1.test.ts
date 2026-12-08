// Regression: ISSUE-003 — CoinGecko answers 403 to requests without a User-Agent, so crypto never got a price
// Found by /qa on 2026-12-05
// Report: .gstack/qa-reports/run-20261206T023400Z/qa-report-localhost-2026-12-05.md
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../src/worker/db/schema";
import { refreshPrices } from "../src/worker/prices";
import { d1, migratedDb } from "./d1-shim";

const fixture = (f: string) => readFileSync(`test/fixtures/${f}`, "utf8");
let db: DatabaseSync;

/** The five endpoints, behaving like the real ones: CoinGecko refuses a request with no User-Agent. */
function fakeApis(down: string[] = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const host = new URL(url).host;
    if (down.includes(host)) return new Response("down", { status: 503 });
    if (host === "api.coingecko.com" && !new Headers(init?.headers).get("user-agent")) return new Response("{}", { status: 403 });
    const body = host === "dolarapi.com" ? fixture("dolarapi-bolsa.json")
      : url.endsWith("arg_cedears") ? fixture("data912-cedears.json")
      : url.endsWith("arg_stocks") ? fixture("data912-stocks.json")
      : url.endsWith("arg_notes") ? fixture("data912-notes.json")
      : url.endsWith("arg_bonds") ? fixture("data912-bonds.json")
      : fixture("coingecko.json");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  });
}

const priceRows = () => db.prepare("SELECT source, ticker, price_e6 AS p FROM prices ORDER BY source, ticker").all();

describe("refreshPrices", () => {
  beforeEach(() => {
    db = migratedDb();
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1)").run();
    db.prepare("INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido')").run();
    const add = db.prepare("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_e6) VALUES (1, 1, ?, ?, ?, 100000000, 1000000)");
    add.run("cedear", "AAPL", "ARS");
    add.run("accion", "GGAL", "ARS");
    add.run("letra", "S29E7", "ARS");
    add.run("bono", "AE38", "ARS");
    add.run("cripto", "BTC", "USD");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("prices every held ticker and the MEP, crypto included", async () => {
    vi.stubGlobal("fetch", fakeApis());
    expect(await refreshPrices(drizzle(d1(db), { schema }))).toEqual({ ok: true });
    expect(priceRows()).toEqual([
      { source: "coingecko", ticker: "bitcoin", p: 43_622e6 },
      { source: "data912_bonds", ticker: "AE38", p: 110_750e6 },
      { source: "data912_cedears", ticker: "AAPL", p: 30_400e6 }, // only held tickers are stored
      { source: "data912_notes", ticker: "S29E7", p: 107.8e6 },
      { source: "data912_stocks", ticker: "GGAL", p: 4_862.5e6 },
      { source: "dolarapi", ticker: "MEP", p: 1_659.4e6 },
      { source: "dolarapi", ticker: "OFICIAL", p: 1_659.4e6 }, // same fixture shape as /bolsa
    ]);
  });

  it("keeps the last price of a source that fails and records the error", async () => {
    const d = drizzle(d1(db), { schema });
    vi.stubGlobal("fetch", fakeApis());
    await refreshPrices(d);
    vi.stubGlobal("fetch", fakeApis(["data912.com"]));
    const r = await refreshPrices(d);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("data912.com respondió 503");
    expect(priceRows()).toHaveLength(7);
    expect(db.prepare("SELECT value FROM app_state WHERE key = 'prices_error'").get()).toEqual({ value: r.error });
  });
});
