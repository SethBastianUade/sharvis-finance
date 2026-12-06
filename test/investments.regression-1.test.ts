// Regression: ISSUE-002 — a new position in automatic mode showed "sin precio" (and counted $ 0) until someone
// tapped "Actualizar precios", because the cache only holds tickers that were already held at the last refresh
// Found by /qa on 2026-12-05
// Report: .gstack/qa-reports/run-20261206T023400Z/qa-report-localhost-2026-12-05.md
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { sha256Hex } from "../src/worker/auth/password";
import { app } from "../src/worker/index";
import { d1, migratedDb } from "./d1-shim";

afterEach(() => vi.unstubAllGlobals());

it("prices a new automatic position right away, and leaves manual ones alone", async () => {
  const db = migratedDb();
  const env = { DB: d1(db), AUTH_PEPPER: "pepper" };
  db.prepare("INSERT INTO users (id, email, password_hash, salt, iterations) VALUES (1, 'a@x.test', 'h', 's', 1)").run();
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, 1, '2999-01-01T00:00:00Z')").run(await sha256Hex("t"));
  db.prepare("INSERT INTO accounts (id, user_id, name, kind, bucket) VALUES (1, 1, 'Broker', 'broker', 'invertido')").run();
  const fixtures: Record<string, string> = { "dolarapi.com": "dolarapi-bolsa.json", "api.coingecko.com": "coingecko.json", "data912.com": "data912-cedears.json" };
  const fetchMock = vi.fn(async (url: string) => new Response(readFileSync(`test/fixtures/${fixtures[new URL(url).host]}`, "utf8"), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`http://app.test/api${path}`, { method, headers: { "content-type": "application/json", cookie: "sid=t" }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return (await res.json()) as any;
  };

  await call("POST", "/investments", { accountId: 1, type: "cripto", ticker: "BTC", quantityE8: 1e8, avgPriceE6: 1e6, priceMode: "manual", manualPriceE6: 5e6, funding: { mode: "none" } });
  expect(fetchMock).not.toHaveBeenCalled(); // manual: nothing to fetch

  const { id } = await call("POST", "/investments", { accountId: 1, type: "cedear", ticker: "AAPL", quantityE8: 1e8, avgPriceE6: 1e6, funding: { mode: "none" } });
  let p = (await call("GET", "/investments")).positions;
  expect(p.find((x: any) => x.id === id)).toEqual(expect.objectContaining({ priceE6: 30_400e6, priceFrom: "auto" }));
  expect(p.find((x: any) => x.ticker === "BTC").priceE6).toBe(5e6);

  // Switching the manual one to automatic prices it too.
  const btc = p.find((x: any) => x.ticker === "BTC").id;
  await call("PATCH", `/investments/${btc}`, { priceMode: "auto" });
  p = (await call("GET", "/investments")).positions;
  expect(p.find((x: any) => x.id === btc)).toEqual(expect.objectContaining({ priceE6: 43_622e6, priceFrom: "auto" }));
});
