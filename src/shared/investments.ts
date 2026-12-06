// Investment positions: quantities, valuation, returns and the price-API parsers. Pure functions; the Worker reads
// positions and the global price cache from D1 and passes them in.
//
// Units: quantity is an integer scaled by 1e8 (exact to the satoshi, sums and compares like any integer). Prices are
// integer cents of the position's currency, per unit, except letras, which the market quotes per 100 VN.
// shortcut: prices keep 2 decimals, so a coin worth under a cent (or USDT's 0,9992) is rounded; add a scale if one matters.

export const POSITION_TYPES = ["cedear", "letra", "cripto", "otro"] as const;
export type PositionType = (typeof POSITION_TYPES)[number];
export const QTY_SCALE = 100_000_000;
export type PriceSource = "data912_cedears" | "data912_notes" | "coingecko";
/** The dollar MEP lives in the same cache: ARS cents per USD. */
export const MEP_KEY = { source: "dolarapi", ticker: "MEP" } as const;

/** Units the quoted price refers to: letras are quoted per 100 VN, everything else per unit. */
export const priceUnits = (type: PositionType) => (type === "letra" ? 100 : 1);

/** Where an automatic price comes from; "otro" has none (manual only). */
export const sourceFor = (type: PositionType): PriceSource | null =>
  type === "cedear" ? "data912_cedears" : type === "letra" ? "data912_notes" : type === "cripto" ? "coingecko" : null;

/** CoinGecko ids for the common tickers; anything else is tried as an id as typed (e.g. "render-token"). */
const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin", ETH: "ethereum", USDT: "tether", USDC: "usd-coin", DAI: "dai", SOL: "solana", ADA: "cardano",
  XRP: "ripple", BNB: "binancecoin", DOGE: "dogecoin", DOT: "polkadot", MATIC: "matic-network", POL: "polygon-ecosystem-token",
  AVAX: "avalanche-2", LTC: "litecoin", TRX: "tron", LINK: "chainlink",
};
export const coingeckoId = (ticker: string) => COINGECKO_IDS[ticker.toUpperCase()] ?? ticker.toLowerCase();

/**
 * "0,00012345" → 12345; "1.500" → 150000000000 (thousands); "1.5" or "0.001" → decimals. A comma is always the
 * decimal mark (es-AR); a lone dot is decimal unless it is followed by exactly three digits after a non-zero integer.
 * Up to 8 decimals. Null if invalid or zero.
 */
export function parseQuantity(input: string): number | null {
  let s = input.trim().replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if ((s.match(/\./g) ?? []).length > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(s)) s = s.replace(/\./g, "");
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * QTY_SCALE + Number((m[2] ?? "").padEnd(8, "0"));
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}

/** 12345 → "0,00012345"; 150000000000 → "1.500". */
export function formatQuantity(e8: number): string {
  const int = Math.floor(e8 / QTY_SCALE), dec = String(e8 % QTY_SCALE).padStart(8, "0").replace(/0+$/, "");
  return int.toLocaleString("es-AR") + (dec ? `,${dec}` : "");
}

/** a × b × c / d with BigInt (quantity × price overflows 2^53 for big letras), rounded half up; inputs ≥ 0. */
function mulDiv(a: number, b: number, c: number, d: number): number {
  const num = BigInt(a) * BigInt(b) * BigInt(c), den = BigInt(d);
  return Number((num * 2n + den) / (den * 2n));
}

/**
 * ARS cents of `qtyE8` units at `priceCents` (the position's currency). `mepCents` (ARS cents per USD) converts
 * USD; null when it is unknown, which makes a USD amount unknown too.
 */
export function arsCents(qtyE8: number, priceCents: number, type: PositionType, currency: "ARS" | "USD", mepCents: number | null): number | null {
  if (currency === "USD") return mepCents === null ? null : mulDiv(qtyE8, priceCents, mepCents, QTY_SCALE * priceUnits(type) * 100);
  return mulDiv(qtyE8, priceCents, 1, QTY_SCALE * priceUnits(type));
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
  avgPriceCents: number;
  refPriceCents: number | null;
  refDate: string | null;
  priceMode: "auto" | "manual";
  manualPriceCents: number | null;
  /** ARS cents taken out of the account's cash when it was bought "from an account"; null = "ya la tenía". */
  bookedCents: number | null;
}
export interface CachedPrice { priceCents: number; fetchedAt: string }
export const priceKey = (source: string, ticker: string) => `${source}:${ticker}`;

/**
 * The price a position is valued at. Manual mode: the user's own price, never touched by the refresh. Auto: the
 * cached price for its source and ticker; without one it falls back to the user's manual price, if any.
 */
export function currentPrice(p: Position, cache: Map<string, CachedPrice>): { priceCents: number | null; from: "auto" | "manual" | null; asOf: string | null } {
  const src = sourceFor(p.type);
  const cached = p.priceMode === "auto" && src ? cache.get(priceKey(src, src === "coingecko" ? coingeckoId(p.ticker) : p.ticker)) : undefined;
  if (cached) return { priceCents: cached.priceCents, from: "auto", asOf: cached.fetchedAt };
  return p.manualPriceCents !== null ? { priceCents: p.manualPriceCents, from: "manual", asOf: null } : { priceCents: null, from: null, asOf: null };
}

export interface Valued extends Position {
  priceCents: number | null;
  priceFrom: "auto" | "manual" | null;
  priceAsOf: string | null;
  /** Value now in ARS cents (USD at the MEP); null without a price or, for USD, without a MEP. */
  valueCents: number | null;
  costCents: number | null;
  resultCents: number | null;
  resultBp: number | null;
  refBp: number | null;
}

export function value(p: Position, cache: Map<string, CachedPrice>, mepCents: number | null): Valued {
  const { priceCents, from, asOf } = currentPrice(p, cache);
  const valueCents = priceCents === null ? null : arsCents(p.quantityE8, priceCents, p.type, p.currency, mepCents);
  const costCents = arsCents(p.quantityE8, p.avgPriceCents, p.type, p.currency, mepCents);
  return {
    ...p,
    priceCents,
    priceFrom: from,
    priceAsOf: asOf,
    valueCents,
    costCents,
    resultCents: valueCents !== null && costCents !== null ? valueCents - costCents : null,
    resultBp: priceCents === null ? null : changeBp(priceCents, p.avgPriceCents),
    refBp: priceCents === null ? null : changeBp(priceCents, p.refPriceCents),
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
export function rebook(p: Pick<Position, "bookedCents" | "type" | "currency" | "quantityE8" | "avgPriceCents">, next: { quantityE8: number; avgPriceCents: number }, mepCents: number | null): number | null {
  if (p.bookedCents === null) return null;
  const before = arsCents(p.quantityE8, p.avgPriceCents, p.type, p.currency, mepCents);
  const after = arsCents(next.quantityE8, next.avgPriceCents, p.type, p.currency, mepCents);
  if (before === null || after === null) return p.bookedCents;
  return Math.max(0, p.bookedCents + after - before);
}

/* ---- Price APIs (keyless). Each parser takes the raw JSON and returns ticker → price cents; bad rows are skipped. ---- */

const cents = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x * 100) : null);

/**
 * data912 /live/arg_cedears and /live/arg_notes: [{ symbol, c, px_bid, px_ask, … }]. `c` is the last trade; with no
 * trade today (c = 0) the bid/ask midpoint, if both sides exist. Notes (letras) come per 100 VN.
 */
export function parseData912(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(json)) throw new Error("data912 no devolvió una lista");
  for (const r of json as Record<string, unknown>[]) {
    if (typeof r?.symbol !== "string") continue;
    const bid = cents(r.px_bid), ask = cents(r.px_ask);
    const p = cents(r.c) ?? (bid && ask ? Math.round((bid + ask) / 2) : null);
    if (p) out.set(r.symbol.toUpperCase(), p);
  }
  return out;
}

/** CoinGecko /simple/price?ids=…&vs_currencies=usd: { bitcoin: { usd: 43594 } } → id → USD cents. */
export function parseCoinGecko(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!json || typeof json !== "object") throw new Error("CoinGecko no devolvió un objeto");
  for (const [id, v] of Object.entries(json as Record<string, { usd?: unknown }>)) {
    const p = cents(v?.usd);
    if (p) out.set(id, p);
  }
  return out;
}

/** dolarapi.com /v1/dolares/bolsa: { compra, venta, fechaActualizacion } → the MEP selling price, ARS cents per USD. */
export function parseDolarApi(json: unknown): { cents: number; asOf: string | null } {
  const j = json as { venta?: unknown; fechaActualizacion?: unknown } | null;
  const p = cents(j?.venta);
  if (!p) throw new Error("dolarapi no devolvió el precio de venta del MEP");
  return { cents: p, asOf: typeof j?.fechaActualizacion === "string" ? j.fechaActualizacion : null };
}
