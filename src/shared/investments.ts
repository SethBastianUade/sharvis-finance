// Investment positions: quantities, valuation, returns and the price-API parsers. Pure functions; the Worker reads
// positions and the global price cache from D1 and passes them in.
//
// Units: quantity is an integer scaled by 1e8 (exact to the satoshi, sums and compares like any integer). Prices are
// integers scaled by 1e6 in the position's currency, per unit, except letras and bonos, which the market quotes per 100 VN
// (USDT 0,9992 → 999_200; a letra at 107,825 → 107_825_000). Money results (value, cost, booked) are ARS cents.

export const POSITION_TYPES = ["cedear", "accion", "letra", "bono", "cripto", "otro"] as const;
export type PositionType = (typeof POSITION_TYPES)[number];
export const QTY_SCALE = 100_000_000;
export const PRICE_SCALE = 1_000_000;
export type PriceSource = "data912_cedears" | "data912_stocks" | "data912_notes" | "data912_bonds" | "coingecko";
/** The dollar MEP lives in the same cache: ARS per USD × 1e6. */
export const MEP_KEY = { source: "dolarapi", ticker: "MEP" } as const;
/** The official (retail "venta") dollar, same cache and unit: used to convert card purchases made in USD. */
export const OFICIAL_KEY = { source: "dolarapi", ticker: "OFICIAL" } as const;

/** Units the quoted price refers to: letras and bonos are quoted per 100 VN, everything else per unit. */
export const priceUnits = (type: PositionType) => (type === "letra" || type === "bono" ? 100 : 1);

/** Where an automatic price comes from; "otro" has none (manual only). */
export const sourceFor = (type: PositionType): PriceSource | null =>
  type === "cedear" ? "data912_cedears" : type === "accion" ? "data912_stocks" : type === "letra" ? "data912_notes" : type === "bono" ? "data912_bonds" : type === "cripto" ? "coingecko" : null;

/** CoinGecko ids for the common tickers; anything else is tried as an id as typed (e.g. "render-token"). */
const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin", ETH: "ethereum", USDT: "tether", USDC: "usd-coin", DAI: "dai", SOL: "solana", ADA: "cardano",
  XRP: "ripple", BNB: "binancecoin", DOGE: "dogecoin", DOT: "polkadot", MATIC: "matic-network", POL: "polygon-ecosystem-token",
  AVAX: "avalanche-2", LTC: "litecoin", TRX: "tron", LINK: "chainlink",
};
/** Tickers offered in the instrument search for crypto (any other id can still be typed). */
export const CRYPTO_TICKERS = Object.keys(COINGECKO_IDS);
export const coingeckoId = (ticker: string) => COINGECKO_IDS[ticker.toUpperCase()] ?? ticker.toLowerCase();

/**
 * es-AR decimal text → integer scaled by 10^`decimals`. A comma is always the decimal mark; a lone dot is decimal
 * unless it is followed by exactly three digits after a non-zero integer ("1.500" is thousands). Null if invalid.
 */
function parseScaled(input: string, decimals: number): number | null {
  let s = input.trim().replace(/\s|\$/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if ((s.match(/\./g) ?? []).length > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(s)) s = s.replace(/\./g, "");
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${decimals}}))?$`).exec(s);
  if (!m) return null;
  const n = Number(m[1]) * 10 ** decimals + Number((m[2] ?? "").padEnd(decimals, "0"));
  return Number.isSafeInteger(n) ? n : null;
}

/** "0,00012345" → 12345; "1.500" → 150000000000 (thousands); "1.5" or "0.001" → decimals. Up to 8 decimals; null if invalid or zero. */
export const parseQuantity = (input: string) => parseScaled(input, 8) || null;

/** "0,9992" → 999200; "107,825" → 107825000; "25.000" → 25000000000. Up to 6 decimals; 0 is valid, null if invalid. */
export const parsePrice = (input: string) => parseScaled(input, 6);

const priceFmt = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
/** 999200 → "US$ 0,9992", 25000000000 → "$ 25.000,00": as many decimals as the price has, at least 2. */
export const formatPrice = (e6: number, currency: "ARS" | "USD" = "ARS") => `${currency === "USD" ? "US$" : "$"} ${priceFmt.format(e6 / PRICE_SCALE)}`;

/** 107825000 → "107,825" (what the user would type: no thousands dots, no trailing zeros). */
export const priceInput = (e6: number | null) =>
  e6 === null ? "" : `${Math.floor(e6 / PRICE_SCALE)}${e6 % PRICE_SCALE ? "," + String(e6 % PRICE_SCALE).padStart(6, "0").replace(/0+$/, "") : ""}`;

/** 12345 → "0,00012345"; 150000000000 → "1.500". */
export function formatQuantity(e8: number): string {
  const int = Math.floor(e8 / QTY_SCALE), dec = String(e8 % QTY_SCALE).padStart(8, "0").replace(/0+$/, "");
  return int.toLocaleString("es-AR") + (dec ? `,${dec}` : "");
}

/** Product of `factors` / `den` with BigInt (quantity × price overflows 2^53), rounded half up once; inputs ≥ 0. */
function mulDiv(factors: number[], den: bigint): number {
  const num = factors.reduce((n, f) => n * BigInt(f), 1n);
  return Number((num * 2n + den) / (den * 2n));
}

/**
 * ARS cents of `qtyE8` units at `priceE6` (the position's currency). `mepE6` (ARS per USD × 1e6) converts USD;
 * null when it is unknown, which makes a USD amount unknown too.
 */
export function arsCents(qtyE8: number, priceE6: number, type: PositionType, currency: "ARS" | "USD", mepE6: number | null): number | null {
  const den = BigInt(QTY_SCALE) * BigInt(PRICE_SCALE) * BigInt(priceUnits(type));
  if (currency === "USD") return mepE6 === null ? null : mulDiv([qtyE8, priceE6, mepE6, 100], den * BigInt(PRICE_SCALE));
  return mulDiv([qtyE8, priceE6, 100], den);
}

/** Percent change in basis points, null when the base is missing or zero. */
export const changeBp = (now: number, base: number | null) => (base ? Math.round((now / base - 1) * 10_000) : null);

export interface Position {
  id: number;
  accountId: number;
  type: PositionType;
  ticker: string;
  currency: "ARS" | "USD";
  quantityE8: number;
  avgPriceE6: number;
  refPriceE6: number | null;
  refDate: string | null;
  priceMode: "auto" | "manual";
  manualPriceE6: number | null;
  /** ARS cents taken out of the account's cash when it was bought "from an account"; null = "ya la tenía". */
  bookedCents: number | null;
}
export interface CachedPrice { priceE6: number; fetchedAt: string }
export const priceKey = (source: string, ticker: string) => `${source}:${ticker}`;

/**
 * The price a position is valued at. Manual mode: the user's own price, never touched by the refresh. Auto: the
 * cached price for its source and ticker; without one it falls back to the user's manual price, if any.
 */
export function currentPrice(p: Position, cache: Map<string, CachedPrice>): { priceE6: number | null; from: "auto" | "manual" | null; asOf: string | null } {
  const src = sourceFor(p.type);
  const cached = p.priceMode === "auto" && src ? cache.get(priceKey(src, src === "coingecko" ? coingeckoId(p.ticker) : p.ticker)) : undefined;
  if (cached) return { priceE6: cached.priceE6, from: "auto", asOf: cached.fetchedAt };
  return p.manualPriceE6 !== null ? { priceE6: p.manualPriceE6, from: "manual", asOf: null } : { priceE6: null, from: null, asOf: null };
}

export interface Valued extends Position {
  priceE6: number | null;
  priceFrom: "auto" | "manual" | null;
  priceAsOf: string | null;
  /** Value now in ARS cents (USD at the MEP); null without a price or, for USD, without a MEP. */
  valueCents: number | null;
  costCents: number | null;
  resultCents: number | null;
  resultBp: number | null;
  refBp: number | null;
}

export function value(p: Position, cache: Map<string, CachedPrice>, mepE6: number | null): Valued {
  const { priceE6, from, asOf } = currentPrice(p, cache);
  const valueCents = priceE6 === null ? null : arsCents(p.quantityE8, priceE6, p.type, p.currency, mepE6);
  const costCents = arsCents(p.quantityE8, p.avgPriceE6, p.type, p.currency, mepE6);
  return {
    ...p,
    priceE6,
    priceFrom: from,
    priceAsOf: asOf,
    valueCents,
    costCents,
    resultCents: valueCents !== null && costCents !== null ? valueCents - costCents : null,
    resultBp: priceE6 === null ? null : changeBp(priceE6, p.avgPriceE6),
    refBp: priceE6 === null ? null : changeBp(priceE6, p.refPriceE6),
  };
}

/**
 * The Invertido bucket without double counting. A buy "from an account" is a transfer into the broker (its cash goes
 * up) plus the position, whose cost (`bookedCents`) comes back out of that cash: cash = movements − booked, so it
 * stays the uninvested remainder. Each invertido account is then its cash plus the market value of its positions.
 * A position without a value (no price, or USD without a MEP) counts at its booked cost, so buying never makes money vanish.
 */
export function investedByAccount(movementBalance: Record<number, number>, invertidoIds: number[], positions: Valued[]) {
  const cash: Record<number, number> = {}, total: Record<number, number> = {};
  const held: Record<number, number> = {};
  for (const id of invertidoIds) (cash[id] = movementBalance[id] ?? 0), (held[id] = 0);
  for (const p of positions) {
    if (!(p.accountId in cash)) continue;
    cash[p.accountId]! -= p.bookedCents ?? 0;
    held[p.accountId]! += p.valueCents ?? p.bookedCents ?? 0;
  }
  for (const id of invertidoIds) total[id] = cash[id]! + held[id]!;
  return { cash, total, sum: invertidoIds.reduce((n, id) => n + total[id]!, 0) };
}

/**
 * Editing quantity or average price of a position bought "from an account": the change in cost moves money between
 * the broker's cash and the position (a later buy is paid with the broker's cash, a partial sale returns its cost).
 * USD costs convert at today's MEP. "Ya la tenía" positions (null) stay null.
 */
export function rebook(p: Pick<Position, "bookedCents" | "type" | "currency" | "quantityE8" | "avgPriceE6">, next: { quantityE8: number; avgPriceE6: number }, mepE6: number | null): number | null {
  if (p.bookedCents === null) return null;
  const before = arsCents(p.quantityE8, p.avgPriceE6, p.type, p.currency, mepE6);
  const after = arsCents(next.quantityE8, next.avgPriceE6, p.type, p.currency, mepE6);
  if (before === null || after === null) return p.bookedCents;
  return Math.max(0, p.bookedCents + after - before);
}

/* ---- Price APIs (keyless). Each parser takes the raw JSON and returns ticker → price × 1e6; bad rows are skipped. ---- */

const e6 = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x * PRICE_SCALE) || null : null);

/**
 * data912 /live/arg_cedears, /live/arg_stocks, /live/arg_notes and /live/arg_bonds: [{ symbol, c, px_bid, px_ask, … }]. `c` is the last
 * trade; with no trade today (c = 0) the bid/ask midpoint, if both sides exist. Notes (letras) and bonds come per 100 VN.
 */
export function parseData912(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(json)) throw new Error("data912 no devolvió una lista");
  for (const r of json as Record<string, unknown>[]) {
    if (typeof r?.symbol !== "string") continue;
    const bid = e6(r.px_bid), ask = e6(r.px_ask);
    const p = e6(r.c) ?? (bid && ask ? Math.round((bid + ask) / 2) : null);
    if (p) out.set(r.symbol.toUpperCase(), p);
  }
  return out;
}

/** CoinGecko /simple/price?ids=…&vs_currencies=usd: { bitcoin: { usd: 43594 } } → id → USD × 1e6. */
export function parseCoinGecko(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!json || typeof json !== "object") throw new Error("CoinGecko no devolvió un objeto");
  for (const [id, v] of Object.entries(json as Record<string, { usd?: unknown }>)) {
    const p = e6(v?.usd);
    if (p) out.set(id, p);
  }
  return out;
}

/** dolarapi.com /v1/dolares/bolsa: { compra, venta, fechaActualizacion } → the MEP selling price, ARS per USD × 1e6. */
export function parseDolarApi(json: unknown): { e6: number; asOf: string | null } {
  const j = json as { venta?: unknown; fechaActualizacion?: unknown } | null;
  const p = e6(j?.venta);
  if (!p) throw new Error("dolarapi no devolvió el precio de venta del MEP");
  return { e6: p, asOf: typeof j?.fechaActualizacion === "string" ? j.fechaActualizacion : null };
}

/** Average price after buying `addE8` more units at `addPriceE6` (weighted by quantity, BigInt, rounded half up). */
export function averagePrice(qtyE8: number, avgE6: number, addE8: number, addPriceE6: number): number {
  const num = BigInt(qtyE8) * BigInt(avgE6) + BigInt(addE8) * BigInt(addPriceE6);
  const den = BigInt(qtyE8 + addE8);
  return Number((num * 2n + den) / (den * 2n));
}
