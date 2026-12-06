import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  arsCents, currentPrice, formatQuantity, investedByAccount, parseCoinGecko, parseData912, parseDolarApi, parseQuantity,
  priceKey, rebook, value, type CachedPrice, type Position,
} from "../src/shared/investments";

const fixture = (f: string) => JSON.parse(readFileSync(`test/fixtures/${f}`, "utf8"));
const pos = (o: Partial<Position>): Position => ({
  id: 1, accountId: 2, type: "cedear", ticker: "AAPL", currency: "ARS", quantityE8: 10 * 1e8, avgPriceCents: 2_500_000,
  refPriceCents: null, refDate: null, priceMode: "auto", manualPriceCents: null, bookedCents: null, ...o,
});
const MEP = 165_940; // $ 1.659,40 per USD

describe("quantities", () => {
  it("parses es-AR quantities exactly, fractional crypto included", () => {
    expect(parseQuantity("0,00012345")).toBe(12_345);
    expect(parseQuantity("0.001")).toBe(100_000);
    expect(parseQuantity("1.5")).toBe(150_000_000);
    expect(parseQuantity("1.500")).toBe(1500 * 1e8); // thousands
    expect(parseQuantity("1.000.000")).toBe(1e6 * 1e8);
    expect(parseQuantity("10")).toBe(10 * 1e8);
    expect([parseQuantity("0"), parseQuantity("abc"), parseQuantity("0,000000001")]).toEqual([null, null, null]);
    expect(formatQuantity(12_345)).toBe("0,00012345");
    expect(formatQuantity(1500 * 1e8)).toBe("1.500");
  });
});

describe("valuation", () => {
  const cache = new Map<string, CachedPrice>([
    [priceKey("data912_cedears", "AAPL"), { priceCents: 3_040_000, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("data912_notes", "S29E7"), { priceCents: 10_780, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("coingecko", "bitcoin"), { priceCents: 4_362_200, fetchedAt: "2026-12-05T13:00:00Z" }],
  ]);

  it("values a CEDEAR and its return against the average and the reference price", () => {
    const v = value(pos({ refPriceCents: 2_000_000, refDate: "2026-01-02" }), cache, MEP);
    expect([v.priceCents, v.priceFrom, v.valueCents, v.costCents, v.resultCents]).toEqual([3_040_000, "auto", 30_400_000, 25_000_000, 5_400_000]);
    expect(v.resultBp).toBe(2160); // +21,6%
    expect(v.refBp).toBe(5200); // +52%
  });

  it("quotes letras per 100 VN", () => {
    const v = value(pos({ type: "letra", ticker: "S29E7", quantityE8: 1_000_000 * 1e8, avgPriceCents: 10_000 }), cache, MEP);
    expect(v.valueCents).toBe(107_800_000); // 1.000.000 VN × 107,80 / 100 = $ 1.078.000
    expect(v.resultCents).toBe(7_800_000);
  });

  it("converts USD crypto at the MEP, with fractional quantities", () => {
    const v = value(pos({ type: "cripto", ticker: "BTC", currency: "USD", quantityE8: 1_234_567, avgPriceCents: 4_000_000 }), cache, MEP);
    // 0,01234567 BTC × US$ 43.622 × 1.659,40 = $ 893.648,19…
    expect(v.valueCents).toBe(Math.round((0.01234567 * 43_622 * 1659.4) * 100));
    expect(v.resultBp).toBe(905);
    expect(value(pos({ type: "cripto", ticker: "BTC", currency: "USD" }), cache, null).valueCents).toBeNull(); // no MEP, no ARS value
    expect(arsCents(100 * 1e8, 100, "cripto", "USD", MEP)).toBe(16_594_000); // 100 USDT at US$ 1 = $ 165.940
  });

  it("uses the manual price in manual mode, and falls back to it when there is no automatic one", () => {
    const manual = currentPrice(pos({ priceMode: "manual", manualPriceCents: 1 }), cache);
    expect(manual).toEqual({ priceCents: 1, from: "manual", asOf: null });
    expect(currentPrice(pos({ ticker: "NOPE", manualPriceCents: 7 }), cache).priceCents).toBe(7);
    expect(currentPrice(pos({ ticker: "NOPE" }), cache).priceCents).toBeNull();
    expect(currentPrice(pos({ type: "otro", ticker: "AAPL", manualPriceCents: 9 }), cache).priceCents).toBe(9); // "otro" has no source
  });
});

describe("Invertido total", () => {
  it("does not double count a buy paid from an account", () => {
    // Transfer of $ 250.000 to the broker (movement balance 250.000 + 50.000 left over from before), position
    // bought with that money (booked 250.000) now worth 304.000.
    const p = value(pos({ bookedCents: 25_000_000 }), new Map([[priceKey("data912_cedears", "AAPL"), { priceCents: 3_040_000, fetchedAt: "x" }]]), MEP);
    const r = investedByAccount({ 2: 30_000_000 }, [2], [p]);
    expect(r.cash[2]).toBe(5_000_000);
    expect(r.total[2]).toBe(5_000_000 + 30_400_000);
    expect(r.sum).toBe(35_400_000);
  });

  it("adds a position the user already had at its value, without touching cash", () => {
    const p = { ...value(pos({}), new Map(), MEP), valueCents: 1_000 };
    expect(investedByAccount({ 2: 500 }, [2], [p])).toEqual({ cash: { 2: 500 }, total: { 2: 1_500 }, sum: 1_500 });
  });

  it("keeps a bought position at its cost while it has no price, and ignores other accounts", () => {
    const p = value(pos({ ticker: "NOPE", bookedCents: 900 }), new Map(), MEP);
    expect(investedByAccount({ 2: 900, 7: 1 }, [2], [p, { ...p, accountId: 7 }])).toEqual({ cash: { 2: 0 }, total: { 2: 900 }, sum: 900 });
  });

  it("moves the change in cost between cash and the position when quantity or price is edited", () => {
    const p = pos({ bookedCents: 25_000_000 });
    expect(rebook(p, { quantityE8: 12 * 1e8, avgPriceCents: 2_500_000 }, MEP)).toBe(30_000_000); // bought 2 more with broker cash
    expect(rebook(p, { quantityE8: 4 * 1e8, avgPriceCents: 2_500_000 }, MEP)).toBe(10_000_000); // sold 6: their cost back to cash
    expect(rebook({ ...p, bookedCents: null }, { quantityE8: 1, avgPriceCents: 1 }, MEP)).toBeNull();
  });
});

describe("price APIs", () => {
  it("parses data912 CEDEARs: last trade, else the bid/ask midpoint", () => {
    const m = parseData912(fixture("data912-cedears.json"));
    expect(m.get("AAPL")).toBe(3_040_000);
    expect(m.get("SPY")).toBe(2_134_000);
    expect(m.has("BMYC")).toBe(false); // no trade and no bid
    expect(m.get("XYZ")).toBe(1_100);
    expect(() => parseData912({ error: "x" })).toThrow();
  });

  it("parses data912 letras (per 100 VN)", () => {
    expect(Object.fromEntries(parseData912(fixture("data912-notes.json")))).toEqual({ S16F7: 10_065, S29E7: 10_780 });
  });

  it("parses CoinGecko simple/price", () => {
    expect(Object.fromEntries(parseCoinGecko(fixture("coingecko.json")))).toEqual({ bitcoin: 4_362_200, tether: 100 });
  });

  it("parses dolarapi MEP (venta)", () => {
    expect(parseDolarApi(fixture("dolarapi-bolsa.json"))).toEqual({ cents: 165_940, asOf: "2026-12-04T21:00:00.000Z" });
    expect(() => parseDolarApi({})).toThrow();
  });
});
