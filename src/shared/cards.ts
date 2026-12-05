// Credit card statements: when each one closes and is due, by rule or as corrected from the real statement.
import { addDays, addMonth, daysInMonth, parseIso, toIso, weekday, type IsoDate } from "./dates.ts";

export interface CardRule {
  closingDay: number;
  /** 0 = Sunday … 6 = Saturday: close on this weekday nearest `closingDay`. null = close on `closingDay` itself. */
  closingWeekday: number | null;
  dueOffsetDays: number;
}

/** Real dates of a statement, keyed by its month ("YYYY-MM"), when the bank's differ from the rule. */
export type Overrides = Record<string, { closing: IsoDate; due: IsoDate }>;

export function statementDates(card: CardRule, month: string, overrides: Overrides = {}): { closing: IsoDate; due: IsoDate } {
  const real = overrides[month];
  if (real) return real;
  const [y, m] = parseIso(`${month}-01`);
  let closing: IsoDate;
  if (card.closingWeekday === null) {
    closing = toIso(y, m, Math.min(card.closingDay, daysInMonth(y, m)));
  } else {
    // Target = month start + (closingDay − 1) days, so "the 30th" of February is Mar 1 or 2; overrides fix any mismatch.
    const target = addDays(`${month}-01`, card.closingDay - 1);
    let diff = (card.closingWeekday - weekday(target) + 7) % 7;
    if (diff > 3) diff -= 7; // nearest weekday is at most 3 days away, before or after
    closing = addDays(target, diff);
  }
  return { closing, due: addDays(closing, card.dueOffsetDays) };
}

/** Month of the statement a purchase enters: the first one closing on or after the purchase date. */
export function statementFor(purchase: IsoDate, card: CardRule, overrides: Overrides = {}): string {
  let month = addMonth(purchase.slice(0, 7), -1); // a statement of the previous month can close early this month
  while (statementDates(card, month, overrides).closing < purchase) month = addMonth(month, 1);
  return month;
}

/** Due date of installment `k` (0 = first) of a purchase. */
export function installmentDue(purchase: IsoDate, card: CardRule, overrides: Overrides, k = 0): IsoDate {
  return statementDates(card, addMonth(statementFor(purchase, card, overrides), k), overrides).due;
}

/** A purchase date inside both calendar month `month` and its statement: the day after the previous close, or day 1. */
export function purchaseDateIn(month: string, card: CardRule, overrides: Overrides = {}): IsoDate {
  const afterPrev = addDays(statementDates(card, addMonth(month, -1), overrides).closing, 1);
  return afterPrev > `${month}-01` ? afterPrev : `${month}-01`;
}
