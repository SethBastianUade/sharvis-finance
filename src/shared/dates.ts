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

const DAY_MS = 86_400_000;
const toDays = (d: IsoDate) => {
  const [y, m, day] = parseIso(d);
  return Date.UTC(y, m - 1, day) / DAY_MS;
};

/** `n` calendar days later (UTC math on the date only, so no timezone or DST shifts). */
export function addDays(d: IsoDate, n: number): IsoDate {
  return new Date((toDays(d) + n) * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (d: IsoDate): number => (((toDays(d) + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday

/** "YYYY-MM" `n` months later. */
export function addMonth(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** Today in Argentina (UTC−3, no DST): the day "real" vs "previsto" is judged against. */
export const todayAR = (): IsoDate => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
