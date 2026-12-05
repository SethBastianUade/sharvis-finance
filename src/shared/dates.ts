// Calendar helpers on ISO dates (YYYY-MM-DD). Pure string/number math: no Date objects, so no timezone surprises.

export type IsoDate = string;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIso(d: IsoDate): [number, number, number] {
  const m = ISO.exec(d);
  if (!m) throw new Error(`Fecha inválida: ${d}`);
  const y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > daysInMonth(y, mo)) throw new Error(`Fecha inválida: ${d}`);
  return [y, mo, day];
}

export function isIsoDate(d: string): boolean {
  try {
    parseIso(d);
    return true;
  } catch {
    return false;
  }
}

export function daysInMonth(year: number, month: number): number {
  return [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

export function toIso(year: number, month: number, day: number): IsoDate {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Same day `n` months later; a day the target month lacks becomes its last day (31 Jan + 1 → 28/29 Feb). */
export function addMonths(d: IsoDate, n: number, wantedDay?: number): IsoDate {
  const [y, m, day] = parseIso(d);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  return toIso(ny, nm, Math.min(wantedDay ?? day, daysInMonth(ny, nm)));
}

/** First and last day of the month containing `d`, or of a "YYYY-MM" month. */
export function monthRange(month: string): { from: IsoDate; to: IsoDate } {
  const [y, m] = parseIso(month.length === 7 ? `${month}-01` : month);
  return { from: toIso(y, m, 1), to: toIso(y, m, daysInMonth(y, m)) };
}

/**
 * When a card purchase is paid: the statement closes on `closingDay` (a purchase on that day still enters it),
 * and it is due on the first `dueDay` after the close. Installment `index` (0 = first) is paid `index` months later.
 */
export function cardDueDate(purchase: IsoDate, closingDay: number, dueDay: number, index = 0): IsoDate {
  const [y, m, day] = parseIso(purchase);
  const thisClose = toIso(y, m, Math.min(closingDay, daysInMonth(y, m)));
  const close = day <= Math.min(closingDay, daysInMonth(y, m)) ? thisClose : addMonths(thisClose, 1, closingDay);
  const sameMonthDue = addMonths(close, 0, dueDay);
  const due = sameMonthDue > close ? sameMonthDue : addMonths(close, 1, dueDay);
  return addMonths(due, index, dueDay);
}

/** Today in Argentina (UTC−3, no DST): the day "real" vs "previsto" is judged against. */
export const todayAR = (): IsoDate => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
