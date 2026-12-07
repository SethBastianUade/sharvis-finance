import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  averagePrice,
  arsCents, currentPrice, formatPrice, formatQuantity, investedByAccount, parseCoinGecko, parseData912, parseDolarApi, parsePrice, parseQuantity,
  priceInput, priceKey, rebook, sourceFor, value, type CachedPrice, type Position,
} from "../src/shared/investments";

const fixture = (f: string) => JSON.parse(readFileSync(`test/fixtures/${f}`, "utf8"));
const pos = (o: Partial<Position>): Position => ({
  id: 1, accountId: 2, type: "cedear", ticker: "AAPL", currency: "ARS", quantityE8: 10 * 1e8, avgPriceE6: 25_000e6,
  refPriceE6: null, refDate: null, priceMode: "auto", manualPriceE6: null, bookedCents: null, ...o,
});
const MEP = 1_659.4e6; // $ 1.659,40 per USD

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

describe("prices", () => {
  it("parses es-AR prices with up to 6 decimals, exactly", () => {
    expect(parsePrice("0,9992")).toBe(999_200);
    expect(parsePrice("107,825")).toBe(107_825_000);
    expect(parsePrice("25.000")).toBe(25_000e6); // thousands
    expect(parsePrice("25.000,5")).toBe(25_000.5e6);
    expect(parsePrice("1.5")).toBe(1_500_000);
    expect(parsePrice("0,000001")).toBe(1);
    expect(parsePrice("0")).toBe(0); // a free position is valid; callers reject 0 where it is not
    expect([parsePrice("0,0000001"), parsePrice("abc"), parsePrice("")]).toEqual([null, null, null]);
  });

  it("shows as many decimals as the price has, at least 2, and round-trips through the form", () => {
    expect(formatPrice(999_200, "USD")).toBe("US$ 0,9992");
    expect(formatPrice(107_825_000)).toBe("$ 107,825");
    expect(formatPrice(25_000e6)).toBe("$ 25.000,00");
    expect([priceInput(107_825_000), priceInput(999_200), priceInput(25_000e6), priceInput(null)]).toEqual(["107,825", "0,9992", "25000", ""]);
    expect(parsePrice(priceInput(123_456_789)!)).toBe(123_456_789);
  });
});

describe("valuation", () => {
  const cache = new Map<string, CachedPrice>([
    [priceKey("data912_cedears", "AAPL"), { priceE6: 30_400e6, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("data912_notes", "S29E7"), { priceE6: 107.8e6, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("data912_notes", "S30A7"), { priceE6: 107_825_000, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("coingecko", "bitcoin"), { priceE6: 43_622e6, fetchedAt: "2026-12-05T13:00:00Z" }],
    [priceKey("coingecko", "tether"), { priceE6: 999_200, fetchedAt: "2026-12-05T13:00:00Z" }],
  ]);

  it("values a CEDEAR and its return against the average and the reference price", () => {
    const v = value(pos({ refPriceE6: 20_000e6, refDate: "2026-01-02" }), cache, MEP);
    expect([v.priceE6, v.priceFrom, v.valueCents, v.costCents, v.resultCents]).toEqual([30_400e6, "auto", 30_400_000, 25_000_000, 5_400_000]);
    expect(v.resultBp).toBe(2160); // +21,6%
    expect(v.refBp).toBe(5200); // +52%
  });

  it("quotes letras per 100 VN", () => {
    const v = value(pos({ type: "letra", ticker: "S29E7", quantityE8: 1_000_000 * 1e8, avgPriceE6: 100e6 }), cache, MEP);
    expect(v.valueCents).toBe(107_800_000); // 1.000.000 VN × 107,80 / 100 = $ 1.078.000
    expect(v.resultCents).toBe(7_800_000);
  });

  it("values a letra quoted with 3 decimals exactly, rounding half up once", () => {
    // 1.000 VN × 107,825 / 100 = $ 1.078,25; 333 VN = $ 359,05725 → $ 359,06
    expect(value(pos({ type: "letra", ticker: "S30A7", quantityE8: 1_000 * 1e8, avgPriceE6: 100e6 }), cache, MEP).valueCents).toBe(107_825);
    expect(value(pos({ type: "letra", ticker: "S30A7", quantityE8: 333 * 1e8, avgPriceE6: 100e6 }), cache, MEP).valueCents).toBe(35_906);
    expect(arsCents(1e8, 5, "letra", "ARS", null)).toBe(0); // $ 0,00000005 rounds to 0
    expect(arsCents(1e8, 5_000, "cedear", "ARS", null)).toBe(1); // $ 0,005 rounds half up to 1 cent
  });

  it("quotes bonos per 100 VN, priced from data912 arg_bonds", () => {
    const bonds = new Map([[priceKey("data912_bonds", "AE38"), { priceE6: 110_750e6, fetchedAt: "2026-12-05T13:00:00Z" }]]);
    // 30 VN × 110.750 / 100 = $ 33.225; cost 30 × 117.740 / 100 = $ 35.322
    const v = value(pos({ type: "bono", ticker: "AE38", quantityE8: 30 * 1e8, avgPriceE6: 117_740e6 }), bonds, MEP);
    expect([v.priceFrom, v.valueCents, v.costCents, v.resultCents]).toEqual(["auto", 3_322_500, 3_532_200, -209_700]);
    expect(sourceFor("bono")).toBe("data912_bonds");
  });

  it("prices acciones per unit in pesos, from data912 arg_stocks", () => {
    const stocks = new Map([[priceKey("data912_stocks", "GGAL"), { priceE6: 4_862.5e6, fetchedAt: "2026-12-07T13:00:00Z" }]]);
    const v = value(pos({ type: "accion", ticker: "GGAL", quantityE8: 10 * 1e8, avgPriceE6: 4_500e6 }), stocks, MEP);
    expect([v.priceFrom, v.valueCents, v.costCents]).toEqual(["auto", 4_862_500, 4_500_000]);
    expect(sourceFor("accion")).toBe("data912_stocks");
  });

  it("converts USD crypto at the MEP, with fractional quantities", () => {
    const v = value(pos({ type: "cripto", ticker: "BTC", currency: "USD", quantityE8: 1_234_567, avgPriceE6: 40_000e6 }), cache, MEP);
    // 0,01234567 BTC × US$ 43.622 × 1.659,40 = $ 893.648,19…
    expect(v.valueCents).toBe(Math.round((0.01234567 * 43_622 * 1659.4) * 100));
    expect(v.resultBp).toBe(905);
    expect(value(pos({ type: "cripto", ticker: "BTC", currency: "USD" }), cache, null).valueCents).toBeNull(); // no MEP, no ARS value
    expect(arsCents(100 * 1e8, 1e6, "cripto", "USD", MEP)).toBe(16_594_000); // 100 USDT at US$ 1 = $ 165.940
  });

  it("keeps USDT at 0,9992 instead of rounding it to 1", () => {
    const v = value(pos({ type: "cripto", ticker: "USDT", currency: "USD", quantityE8: 1_000 * 1e8, avgPriceE6: 1e6 }), cache, MEP);
    expect(v.priceE6).toBe(999_200);
    expect(v.valueCents).toBe(165_807_248); // 1.000 × 0,9992 × 1.659,40 = $ 1.658.072,48
    expect(v.resultBp).toBe(-8); // −0,08%
  });

  it("uses the manual price in manual mode, and falls back to it when there is no automatic one", () => {
    const manual = currentPrice(pos({ priceMode: "manual", manualPriceE6: 1 }), cache);
    expect(manual).toEqual({ priceE6: 1, from: "manual", asOf: null });
    expect(currentPrice(pos({ ticker: "NOPE", manualPriceE6: 7 }), cache).priceE6).toBe(7);
    expect(currentPrice(pos({ ticker: "NOPE" }), cache).priceE6).toBeNull();
    expect(currentPrice(pos({ type: "otro", ticker: "AAPL", manualPriceE6: 9 }), cache).priceE6).toBe(9); // "otro" has no source
  });
});

describe("Invertido total", () => {
  it("does not double count a buy paid from an account", () => {
    // Transfer of $ 250.000 to the broker (movement balance 250.000 + 50.000 left over from before), position
    // bought with that money (booked 250.000) now worth 304.000.
    const p = value(pos({ bookedCents: 25_000_000 }), new Map([[priceKey("data912_cedears", "AAPL"), { priceE6: 30_400e6, fetchedAt: "x" }]]), MEP);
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
    expect(rebook(p, { quantityE8: 12 * 1e8, avgPriceE6: 25_000e6 }, MEP)).toBe(30_000_000); // bought 2 more with broker cash
    expect(rebook(p, { quantityE8: 4 * 1e8, avgPriceE6: 25_000e6 }, MEP)).toBe(10_000_000); // sold 6: their cost back to cash
    expect(rebook({ ...p, bookedCents: null }, { quantityE8: 1, avgPriceE6: 1 }, MEP)).toBeNull();
  });
});

describe("price APIs", () => {
  it("parses data912 CEDEARs: last trade, else the bid/ask midpoint", () => {
    const m = parseData912(fixture("data912-cedears.json"));
    expect(m.get("AAPL")).toBe(30_400e6);
    expect(m.get("SPY")).toBe(21_340e6);
    expect(m.has("BMYC")).toBe(false); // no trade and no bid
    expect(m.get("XYZ")).toBe(11e6);
    expect(() => parseData912({ error: "x" })).toThrow();
  });

  it("parses data912 letras (per 100 VN)", () => {
    expect(Object.fromEntries(parseData912(fixture("data912-notes.json")))).toEqual({ S16F7: 100.65e6, S29E7: 107.8e6 });
  });

  it("parses data912 bonos (per 100 VN): last trade, else the bid/ask midpoint", () => {
    // T31Y7 has no trade today (c = 0): midpoint of 132,70 / 132,84; TZX28 has no bid, so no price.
    expect(Object.fromEntries(parseData912(fixture("data912-bonds.json")))).toEqual({ AE38: 110_750e6, T30A7: 141.45e6, T31Y7: 132.77e6 });
  });

  it("parses CoinGecko simple/price", () => {
    expect(Object.fromEntries(parseCoinGecko(fixture("coingecko.json")))).toEqual({ bitcoin: 43_622e6, tether: 999_170 }); // USDT keeps its 0,99917
  });

  it("parses dolarapi MEP (venta)", () => {
    expect(parseDolarApi(fixture("dolarapi-bolsa.json"))).toEqual({ e6: 1_659.4e6, asOf: "2026-12-04T21:00:00.000Z" });
    expect(() => parseDolarApi({})).toThrow();
  });
});

describe("averagePrice", () => {
  it("weights by quantity and rounds half up", () => {
    expect(averagePrice(10e8, 30000e6, 10e8, 40000e6)).toBe(35000e6);
    expect(averagePrice(1e8, 1, 2e8, 2)).toBe(2); // 5/3 → 1,67 → 2
    expect(averagePrice(3e8, 0, 1e8, 1)).toBe(0); // 1/4 → 0
  });
});
