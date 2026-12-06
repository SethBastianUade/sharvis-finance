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

/** The four APIs, behaving like the real ones: CoinGecko refuses a request with no User-Agent. */
function fakeApis(down: string[] = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const host = new URL(url).host;
    if (down.includes(host)) return new Response("down", { status: 503 });
    if (host === "api.coingecko.com" && !new Headers(init?.headers).get("user-agent")) return new Response("{}", { status: 403 });
    const body = host === "dolarapi.com" ? fixture("dolarapi-bolsa.json")
      : url.endsWith("arg_cedears") ? fixture("data912-cedears.json")
      : url.endsWith("arg_notes") ? fixture("data912-notes.json")
      : fixture("coingecko.json");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  });
}

const priceRows = () => db.prepare("SELECT source, ticker, price_cents AS p FROM prices ORDER BY source, ticker").all();

describe("refreshPrices", () => {
  beforeEach(() => {
    db = migratedDb();
    db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1)").run();
    db.prepare("INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido')").run();
    const add = db.prepare("INSERT INTO positions (user_id, account_id, type, ticker, currency, quantity_e8, avg_price_cents) VALUES (1, 1, ?, ?, ?, 100000000, 100)");
    add.run("cedear", "AAPL", "ARS");
    add.run("letra", "S29E7", "ARS");
    add.run("cripto", "BTC", "USD");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("prices every held ticker and the MEP, crypto included", async () => {
    vi.stubGlobal("fetch", fakeApis());
    expect(await refreshPrices(drizzle(d1(db), { schema }))).toEqual({ ok: true });
    expect(priceRows()).toEqual([
      { source: "coingecko", ticker: "bitcoin", p: 4_362_200 },
      { source: "data912_cedears", ticker: "AAPL", p: 3_040_000 }, // only held tickers are stored
      { source: "data912_notes", ticker: "S29E7", p: 10_780 },
      { source: "dolarapi", ticker: "MEP", p: 165_940 },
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
    expect(priceRows()).toHaveLength(4);
    expect(db.prepare("SELECT value FROM app_state WHERE key = 'prices_error'").get()).toEqual({ value: r.error });
  });
});
