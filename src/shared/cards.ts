// Credit card statements: when each one closes and is due, by rule or as corrected from the real statement.
import { addDays, addMonth, daysInMonth, parseIso, toIso, weekday, type IsoDate } from "./dates.ts";

export interface CardRule {
  closingDay: number;
  /**
   * 0 = Sunday … 6 = Saturday. With `closingDay` 7 or 20, close on that weekday nearest to that day of the month; with any
   * other `closingDay`, on the last such weekday of the month. null = close on `closingDay` itself.
   */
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
  } else if (card.closingDay === 7 || card.closingDay === 20) {
    // Nearest such weekday: at most 3 days away, so it never ties and never leaves the month.
    const target = toIso(y, m, card.closingDay);
    closing = addDays(target, ((card.closingWeekday - weekday(target) + 10) % 7) - 3);
  } else {
    // The bank's "closes around the 30th on a Thursday" is the last Thursday of the month; overrides fix any mismatch.
    const last = toIso(y, m, daysInMonth(y, m));
    closing = addDays(last, -((weekday(last) - card.closingWeekday + 7) % 7));
  }
  return { closing, due: addDays(closing, card.dueOffsetDays) };
}

/** Month of the statement a purchase enters: the first one closing on or after the purchase date. */
export function statementFor(purchase: IsoDate, card: CardRule, overrides: Overrides = {}): string {
  let month = addMonth(purchase.slice(0, 7), -1); // a statement of the previous month can close early this month
  while (statementDates(card, month, overrides).closing < purchase) month = addMonth(month, 1);
  return month;
}

/**
 * First statement a new rule governs: the open one, or the next if the new closing already passed. Corrected statements
 * keep their real dates. It cannot share the due date of the one before (that would merge the two statements).
 */
export function ruleChangeFrom(old: CardRule, next: CardRule, overrides: Overrides, today: IsoDate): string {
  const open = statementFor(today, old, overrides);
  for (let i = 0, m = open; i < 24; i++, m = addMonth(m, 1)) {
    if (overrides[m]) continue;
    const prev = statementDates(old, addMonth(m, -1), overrides), d = statementDates(next, m);
    if (d.closing >= today && d.closing > prev.closing && d.due !== prev.due) return m;
  }
  return open;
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
