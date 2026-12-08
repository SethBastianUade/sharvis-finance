// Card purchases made in dollars: kept in USD, valued in pesos at the official rate (ARS per USD × 1e6, as prices are).

/** Pesos (cents) for a USD amount (cents) at `rateE6`, rounded to the nearest cent. */
export const arsFromUsd = (usdCents: number, rateE6: number): number => Math.round((usdCents * rateE6) / 1e6);

/**
 * A card purchase in USD follows the daily rate until its statement is due or paid, then freezes at the last rate.
 * The due day itself still refreshes: that day's cron sets the final value.
 */
export const followsRate = (m: { origCurrency: string | null; cashDate: string; paid: boolean }, today: string): boolean =>
  m.origCurrency === "USD" && !m.paid && m.cashDate >= today;

/** The user's part keeps its proportion when the total is re-valued. */
export const rescaleShare = (share: number | null, oldAmount: number, newAmount: number): number | null =>
  share === null ? null : oldAmount > 0 ? Math.min(newAmount, Math.round((share * newAmount) / oldAmount)) : newAmount;
