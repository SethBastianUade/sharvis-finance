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

const whole = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const cents2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1850050 → "$ 18.500,50", 150000 → "$ 1.500"; negative values get a minus sign. `round` drops the cents (lists and totals). */
export function formatMoney(cents: number, currency: "ARS" | "USD" = "ARS", round = false): string {
  const v = round ? Math.round(cents / 100) * 100 : cents;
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

/** Short form for big numerals: 124530025 → { value: "1,25", unit: "M" }; 41230000 → { value: "412", unit: "k" }. */
export function compactMoney(cents: number): { value: string; unit: string } {
  const pesos = Math.abs(cents) / 100;
  const sign = cents < 0 ? "−" : "";
  const n = (v: number, d: number) => v.toFixed(d).replace(".", ",");
  if (pesos >= 1_000_000) return { value: sign + n(pesos / 1_000_000, pesos >= 100_000_000 ? 0 : pesos >= 10_000_000 ? 1 : 2), unit: "M" };
  if (pesos >= 1_000) return { value: sign + n(pesos / 1_000, 0), unit: "k" };
  return { value: sign + n(pesos, 0), unit: "" };
}
