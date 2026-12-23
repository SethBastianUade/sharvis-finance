// Money is always integer cents. Parsing accepts the Argentine format ("18.500,50") typed on a phone.

/** "18.500,50" → 1850050. Also accepts "18500.5" (one dot followed by 1–2 digits reads as decimals). Null if invalid. */
export function parseMoney(input: string): number | null {
  let s = input.trim().replace(/\s|\$/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [int, dec = ""] = s.split(".");
  return Number(int) * 100 + Number(dec.padEnd(2, "0"));
}

/**
 * Live formatting of a typed amount: "1234567,5" → "1.234.567,5". Comma is the decimal separator (max 2 decimals).
 * A dot is read as decimal when it is last ("12.") or has 1–2 digits after it ("12.5"); `dotIsDecimal=false` (deleting)
 * always reads dots as thousands, so erasing a digit of "1.000" gives "100", not "1,00".
 */
export function formatAmountInput(raw: string, dotIsDecimal = true): string {
  const s = raw.replace(/[^\d.,]/g, "");
  let int: string;
  let dec: string | null = null;
  const comma = s.indexOf(",");
  const dots = s.split(".").length - 1;
  const lastDot = s.lastIndexOf(".");
  if (comma >= 0) {
    int = s.slice(0, comma);
    dec = s.slice(comma + 1);
  } else if (dotIsDecimal && dots === 1 && s.length - lastDot - 1 <= 2) {
    int = s.slice(0, lastDot);
    dec = s.slice(lastDot + 1);
  } else int = s;
  int = int.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  if (dec === null && !int) return "";
  if (!int) int = "0";
  const grouped = int.replace(/\B(?=(\d{3})+$)/g, ".");
  return dec === null ? grouped : `${grouped},${dec.replace(/\D/g, "").slice(0, 2)}`;
}

const whole = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const cents2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1850050 → "$ 18.500,50", 150000 → "$ 1.500"; negative values get a minus sign. `round` drops the cents (lists and totals). */
export function formatMoney(cents: number, currency: "ARS" | "USD" = "ARS", round = false): string {
  // half a peso rounds away from zero, so a debt and its negation read the same
  const v = round ? Math.sign(cents) * Math.round(Math.abs(cents) / 100) * 100 : cents;
  const sign = v < 0 ? "− " : "";
  return `${sign}${currency === "USD" ? "US$" : "$"} ${(v % 100 ? cents2 : whole).format(Math.abs(v) / 100)}`;
}

/** Splits `total` into `n` integer parts that add up exactly; the leftover cents go to the first part. */
export function splitCents(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const parts = Array.from({ length: n }, () => base);
  parts[0]! += total - base * n;
  return parts;
}

/** The user's part of an expense, from a percentage (0–100) or an amount, clamped to [0, amount]. */
export function shareCents(amount: number, share: { mode: "pct" | "amount"; value: number } | undefined): number {
  if (!share) return amount;
  const v = share.mode === "pct" ? Math.round((amount * share.value) / 100) : share.value;
  return Math.max(0, Math.min(amount, v));
}

