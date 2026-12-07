// Pure core of the spreadsheet import: reads a grid of cells, returns movements, a review list and card reconciliations.
// Nothing workbook-specific lives here: sheet names, labels and concepts come from import/mapping.json (gitignored).
import { purchaseDateIn, statementDates } from "../../src/shared/cards.ts";
import { addMonths, toIso, daysInMonth, type IsoDate } from "../../src/shared/dates.ts";

export type CellValue = string | number | null;
export interface Cell {
  v: CellValue;
  formula?: boolean;
}
export interface Sheet {
  name: string;
  /** rows[r][c], 0-based, as SheetJS lays them out. */
  rows: (Cell | undefined)[][];
}

export type RowRule =
  | { kind: "gasto" | "ingreso" | "reintegro"; concept: string; group: string }
  | { kind: "skip" }
  | { kind: "review"; reason?: string };

export interface CardConfig {
  totalLabel: string;
  name: string;
  /** Closing rule, as on the account: weekday 4 = the last Thursday of the month (the day is then unused). */
  closingDay: number;
  closingWeekday: number | null;
  dueOffsetDays: number;
}

export interface Mapping {
  sheets: { economia: string; cards: string };
  /** `bank` receives the sheet's non-card rows and pays the cards; `others` are created empty. */
  accounts: { bank: string; others?: { name: string; kind: string; bucket: string }[]; cards: CardConfig[] };
  /**
   * payDay/monthOffset: when the salary of column month M is paid (e.g. 2 and 1 = the 2nd of M+1). Without payDay it
   * is dated the last day of M. appliesNextMonth: the summary shows it a month later (default true).
   */
  salary: { header: string; concept: string; group: string; seriesFrom?: string; payDay?: number; monthOffset?: number; appliesNextMonth?: boolean };
  /** thirdPartyCard: the card third-party blocks were bought with, when their TOTAL label says otherwise. */
  card: { concept: string; group: string; refundConcept: string; refundGroup: string; thirdPartyTitle: string; thirdPartyCard?: string };
  /** Cells to leave out without review, as "Sheet!A1". */
  ignoreCells?: string[];
  groups?: Record<string, { essential: boolean }>;
  rows: Record<string, RowRule>;
}

export interface ImportMovement {
  kind: "gasto" | "ingreso";
  status: "real" | "previsto";
  date: IsoDate;
  cashDate: IsoDate;
  account: string;
  concept: string;
  amountCents: number;
  myShareCents: number | null;
  note: string | null;
  series?: { key: string; index: number };
}
export interface ImportSeries {
  key: string;
  kind: "cuotas" | "repeticion";
  total: number | null;
}
export interface ReviewItem {
  sheet: string;
  cell: string;
  reason: string;
  label: string;
  amountCents: number | null;
}
export interface Reconciliation {
  sheet: string;
  statement: string; // YYYY-MM
  card: string;
  lines: number;
  sumCents: number;
  totalCents: number | null;
}
export interface ImportResult {
  movements: ImportMovement[];
  series: ImportSeries[];
  concepts: { name: string; group: string; kind: "gasto" | "ingreso" | "reintegro" }[];
  review: ReviewItem[];
  reconciliation: Reconciliation[];
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/** "Enero", "Septiembre ' 2026", "Febrero Terceros" → month 1–12 and the year if written. */
export function parseMonthTitle(s: string): { month: number; year: number | null } | null {
  const word = norm(s).split(/[^a-z]+/)[0] ?? "";
  const month = MONTHS.indexOf(word) + 1;
  if (!month) return null;
  const y = /(\d{4})/.exec(s);
  return { month, year: y ? Number(y[1]) : null };
}

/** "13/15'", "7/12*", "´2/2", 1 → installment k of n. Marks after the numbers are ignored (user decision). */
export function parseCuotas(v: CellValue): { k: number; n: number } | null {
  if (v === null || v === "" || v === 1) return { k: 1, n: 1 };
  const m = /(\d+)\s*\/\s*(\d+)/.exec(String(v));
  if (!m) return null;
  const k = Number(m[1]), n = Number(m[2]);
  return n >= 1 && k >= 1 && k <= n ? { k, n } : null;
}

export const toCents = (n: number) => Math.round(n * 100);

export function cellName(r: number, c: number): string {
  let s = "";
  for (let x = c + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return `${s}${r + 1}`;
}

const text = (c: Cell | undefined) => (typeof c?.v === "string" ? c.v.trim() : "");
const num = (c: Cell | undefined) => (typeof c?.v === "number" ? c.v : null);
const get = (s: Sheet, r: number, c: number) => s.rows[r]?.[c];
const ym = (abs: number) => ({ year: Math.floor(abs / 12), month: (abs % 12) + 1 });
const ymStr = (abs: number) => `${Math.floor(abs / 12)}-${String((abs % 12) + 1).padStart(2, "0")}`;
const sheetYear = (name: string, pattern: string) => {
  const m = new RegExp(pattern).exec(name);
  return m ? Number(m[1]) : null;
};

/* ---------------------------------------------------------------- card statements (T.C sheets) */

interface Block {
  band: number; // left column: sub-blocks (other card, third party) share the band of the statement on top
  headerRow: number;
  title: string;
  lines: { r: number; name: string; price: number | null; cuotas: CellValue; cuotasCell: string }[];
  totalLabel: string;
  totalCents: number | null;
}

function findBlocks(s: Sheet): Block[] {
  const blocks: Block[] = [];
  s.rows.forEach((row, h) =>
    row?.forEach((cell, cn) => {
      if (norm(text(cell)) !== "nombre") return;
      const pc = [cn + 1, cn + 2].find((c) => norm(text(get(s, h, c))) === "precio");
      if (pc === undefined) return;
      const qc = [pc + 1, pc + 2].find((c) => norm(text(get(s, h, c))) === "cuotas") ?? pc + 1;
      const left = norm(text(get(s, h, cn - 1))) === "fecha" ? cn - 1 : cn;
      const title = text(get(s, h - 1, left)) || text(get(s, h - 1, cn));
      const b: Block = { band: left, headerRow: h, title, lines: [], totalLabel: "", totalCents: null };
      for (let r = h + 1; r < s.rows.length; r++) {
        const marker = text(get(s, r, left)) || text(get(s, r, cn));
        const priceCell = get(s, r, pc);
        // A total is a formula with no item name next to it ("Total viaje" with a typed amount is a purchase).
        if (priceCell?.formula && (!text(get(s, r, cn)) || /^total/i.test(text(get(s, r, cn))))) {
          b.totalLabel = /^total/i.test(marker) ? marker : "";
          const t = num(priceCell);
          b.totalCents = t === null ? null : toCents(t);
          break;
        }
        if (norm(text(get(s, r, cn))) === "nombre") break;
        const name = text(get(s, r, cn));
        const price = num(priceCell);
        if (!name && price === null) continue;
        b.lines.push({ r, name, price, cuotas: get(s, r, qc)?.v ?? null, cuotasCell: cellName(r, qc) });
      }
      blocks.push(b);
    }),
  );
  return blocks;
}

/** Statement month of each band, from the top titles read left to right; explicit years anchor the sequence. */
function statementByBand(s: Sheet, blocks: Block[], year: number, review: ReviewItem[]): Map<number, number> {
  const tops = [...new Map([...blocks].sort((a, b) => b.headerRow - a.headerRow).map((b) => [b.band, b])).values()].sort(
    (a, b) => a.band - b.band,
  );
  const parsed = tops.map((b) => ({ b, t: parseMonthTitle(b.title) }));
  const out = new Map<number, number>();
  const anchorIdx = Math.max(0, parsed.findIndex((p) => p.t?.year));
  const anchor = parsed[anchorIdx];
  if (!anchor?.t) return out;
  let abs = (anchor.t.year ?? year) * 12 + anchor.t.month - 1;
  out.set(anchor.b.band, abs);
  // Forward: next month with that name after the previous one; backward: the one before.
  for (let i = anchorIdx + 1, prev = abs; i < parsed.length; i++) {
    const t = parsed[i]!.t;
    if (!t) continue;
    let a = prev + 1;
    while ((a % 12) + 1 !== t.month) a++;
    out.set(parsed[i]!.b.band, (prev = a));
    if (t.year && t.year !== ym(a).year)
      review.push({ sheet: s.name, cell: cellName(parsed[i]!.b.headerRow - 1, parsed[i]!.b.band), reason: "Año del título no sigue la secuencia (se usó la secuencia)", label: parsed[i]!.b.title, amountCents: null });
  }
  for (let i = anchorIdx - 1, next = abs; i >= 0; i--) {
    const t = parsed[i]!.t;
    if (!t) continue;
    let a = next - 1;
    while ((a % 12) + 1 !== t.month) a--;
    out.set(parsed[i]!.b.band, (next = a));
  }
  return out;
}

interface CardLine {
  sheet: string;
  statement: number;
  card: CardConfig;
  thirdParty: boolean;
  name: string;
  amountCents: number;
  k: number;
  n: number;
}

function readCardSheets(sheets: Sheet[], m: Mapping, review: ReviewItem[], recon: Reconciliation[]): CardLine[] {
  // statement → candidates; the sheet of the year the statement is paid in wins (that is what the Economia sheets sum).
  const found: { sheet: Sheet; year: number; statement: number; blocks: Block[] }[] = [];
  for (const s of sheets) {
    const year = sheetYear(s.name, m.sheets.cards);
    if (year === null) continue;
    const blocks = findBlocks(s);
    const byBand = statementByBand(s, blocks, year, review);
    for (const b of blocks) {
      const st = byBand.get(b.band);
      if (st === undefined) {
        if (b.lines.length) review.push({ sheet: s.name, cell: cellName(b.headerRow, b.band), reason: "Resumen sin mes identificable", label: b.title, amountCents: null });
        continue;
      }
      let f = found.find((x) => x.sheet === s && x.statement === st);
      if (!f) found.push((f = { sheet: s, year, statement: st, blocks: [] }));
      f.blocks.push(b);
    }
  }
  const lines: CardLine[] = [];
  for (const st of new Set(found.map((f) => f.statement))) {
    const cands = found.filter((f) => f.statement === st);
    const payYear = ym(st + 1).year;
    const chosen = cands.find((c) => c.year === payYear) ?? [...cands].sort((a, b) => b.year - a.year)[0]!;
    for (const c of cands)
      if (c !== chosen && c.blocks.some((b) => b.lines.length))
        review.push({ sheet: c.sheet.name, cell: "-", reason: `Resumen repetido: se usó el de "${chosen.sheet.name}"`, label: ymStr(st), amountCents: null });

    const top = Math.min(...chosen.blocks.map((b) => b.headerRow));
    for (const b of chosen.blocks) {
      const thirdParty = norm(b.title).includes(norm(m.card.thirdPartyTitle));
      const byName = thirdParty && m.card.thirdPartyCard ? m.accounts.cards.find((c) => c.name === m.card.thirdPartyCard) : undefined;
      const card = byName ?? m.accounts.cards.find((c) => norm(c.totalLabel) === norm(b.totalLabel)) ?? (b.headerRow === top ? m.accounts.cards[0] : undefined);
      let sum = 0, count = 0;
      for (const l of b.lines) {
        const where = cellName(l.r, b.band);
        const cents = l.price === null ? null : toCents(l.price);
        const q = parseCuotas(l.cuotas);
        const problem = !card ? "Tarjeta no identificada" : !l.name ? "Línea sin nombre" : cents === null || cents === 0 ? "Línea sin monto" : !q ? `Cuota ilegible (${l.cuotasCell})` : null;
        if (problem) {
          review.push({ sheet: chosen.sheet.name, cell: where, reason: problem, label: l.name, amountCents: cents });
          continue;
        }
        sum += cents!;
        count++;
        lines.push({ sheet: chosen.sheet.name, statement: st, card: card!, thirdParty, name: l.name, amountCents: cents!, k: q!.k, n: q!.n });
      }
      if (b.lines.length || b.totalCents)
        recon.push({ sheet: chosen.sheet.name, statement: ymStr(st), card: (card?.name ?? "?") + (thirdParty ? ` (${m.card.thirdPartyTitle})` : ""), lines: count, sumCents: sum, totalCents: b.totalCents });
    }
  }
  return lines;
}

/**
 * Installment position = statements since the first one, so a counter the sheet forgot to advance still lands
 * in order. Positions past the purchase's total (or repeated) are dropped: the user decided to cut there.
 */
export function keepInstallments<T extends { statement: number; n: number }>(lines: T[], first: number): { l: T; index: number }[] {
  const seen = new Set<number>();
  const out: { l: T; index: number }[] = [];
  for (const l of [...lines].sort((a, b) => a.statement - b.statement)) {
    const index = l.statement - first + 1;
    if (index < 1 || index > l.n || seen.has(index)) continue;
    seen.add(index);
    out.push({ l, index });
  }
  return out;
}

/** Installments of one purchase share name, card, count and amount; the sheet copies each one into its statement. */
function cardMovements(lines: CardLine[], m: Mapping, today: IsoDate, review: ReviewItem[]) {
  const movements: ImportMovement[] = [];
  const series: ImportSeries[] = [];
  const groups = new Map<string, CardLine[]>();
  for (const l of lines) {
    const base = [l.card.name, l.thirdParty, norm(l.name), l.n, l.amountCents].join("|");
    if (l.amountCents < 0 || l.n === 1) groups.set(`${base}|${l.statement}|${groups.size}`, [l]);
    else groups.set(base, [...(groups.get(base) ?? []), l]);
  }
  // Two copies in one statement means two purchases: split those groups by their first statement.
  for (const [key, g] of [...groups]) {
    if (new Set(g.map((l) => l.statement)).size === g.length) continue;
    groups.delete(key);
    for (const l of g) {
      const k2 = `${key}|${l.statement - l.k + 1}`;
      groups.set(k2, [...(groups.get(k2) ?? []), l]);
    }
  }
  for (const [key, g] of groups) {
    const firsts = g.map((l) => l.statement - l.k + 1);
    const first = [...firsts].sort((a, b) => firsts.filter((x) => x === b).length - firsts.filter((x) => x === a).length)[0]!;
    const n = g[0]!.n;
    const inSeries = n > 1 && g[0]!.amountCents > 0;
    const kept = inSeries ? keepInstallments(g, first) : g.map((l) => ({ l, index: 1 }));
    for (const l of g) if (!kept.some((x) => x.l === l))
      review.push({ sheet: l.sheet, cell: "-", reason: "Cuota de más: pasa el total de la compra (descartada)", label: `${l.name} ${l.k}/${l.n} en ${ymStr(l.statement)}`, amountCents: l.amountCents });
    if (inSeries) series.push({ key, kind: "cuotas", total: n });
    const card = g[0]!.card;
    for (const { l, index } of kept) {
      const refund = l.amountCents < 0;
      // The sheet's purchase dates are unreliable: date it inside its first statement, and pay each installment
      // on the due date of the statement it was copied into.
      const cashDate = statementDates(card, ymStr(l.statement)).due;
      movements.push({
        kind: refund ? "ingreso" : "gasto",
        status: cashDate <= today ? "real" : "previsto",
        date: purchaseDateIn(ymStr(inSeries ? first : l.statement), card),
        cashDate,
        account: card.name,
        concept: refund ? m.card.refundConcept : m.card.concept,
        amountCents: Math.abs(l.amountCents),
        myShareCents: refund ? null : l.thirdParty ? 0 : l.amountCents,
        note: l.name,
        series: inSeries ? { key, index } : undefined,
      });
    }
  }
  // The sheet names a statement by its closing month and pays it the next one; warn if a card's rule says otherwise.
  for (const c of m.accounts.cards) {
    if (!statementDates(c, "2026-01").due.startsWith("2026-02"))
      review.push({ sheet: "mapping.json", cell: "-", reason: "La regla de cierre no paga el resumen al mes siguiente", label: c.name, amountCents: null });
  }
  return { movements, series };
}

/* ---------------------------------------------------------------- monthly sheets (Economia) */

function readEconomia(s: Sheet, year: number, m: Mapping, today: IsoDate, otherYears: Set<number>, review: ReviewItem[]) {
  const movements: ImportMovement[] = [];
  const series: ImportSeries[] = [];
  const concepts: ImportResult["concepts"] = [];
  const status = (d: IsoDate): "real" | "previsto" => (d <= today ? "real" : "previsto");
  const covered = (y: number) => y !== year && otherYears.has(y);

  // Monthly matrix: the first row with at least six month names; labels sit in the column to its left.
  const headerRow = s.rows.findIndex((row) => (row ?? []).filter((c) => parseMonthTitle(text(c))).length >= 6);
  const monthCols: { c: number; year: number; month: number }[] = [];
  if (headerRow >= 0) {
    // Only the run of adjacent month columns: the salary column on the left may hold a month name in the same row.
    const row = s.rows[headerRow]!;
    let start = row.length - 1;
    while (start >= 0 && !parseMonthTitle(text(row[start]))) start--;
    while (start > 0 && parseMonthTitle(text(row[start - 1]))) start--;
    let y = year, prev = 0;
    for (let c = start; c >= 0 && c < row.length; c++) {
      const t = parseMonthTitle(text(row[c]));
      if (!t) break;
      if (t.month <= prev) y++;
      monthCols.push({ c, year: y, month: (prev = t.month) });
    }
  }
  const labelCol = (monthCols[0]?.c ?? 1) - 1;

  // Sign of money coming in: negative in the monthly matrix (it lowers the month's spending, like a refund),
  // positive in the salary block's side columns. Refunds are negative everywhere.
  const apply = (rule: RowRule | undefined, label: string, r: number, c: number, y: number, value: number, date: IsoDate, note: string | null, salaryBlock = false) => {
    const at = cellName(r, c), cents = toCents(value);
    const push = (reason: string) => review.push({ sheet: s.name, cell: at, reason, label, amountCents: cents });
    if (m.ignoreCells?.includes(`${s.name}!${at}`)) return;
    if (!label) return push("Fila sin nombre");
    if (!rule) return push("Concepto sin mapear");
    if (rule.kind === "skip") return;
    if (rule.kind === "review") return push(rule.reason ?? "A revisar");
    if (covered(y)) return push(`Mes cubierto por la hoja de ${y}`);
    const negativeIn = rule.kind === "reintegro" || (rule.kind === "ingreso" && !salaryBlock);
    if (rule.kind === "gasto" ? value < 0 : negativeIn ? value > 0 : value < 0)
      return push(rule.kind === "gasto" ? "Monto negativo en un gasto" : `Signo inesperado en un ${rule.kind}`);
    concepts.push({ name: rule.concept, group: rule.group, kind: rule.kind });
    movements.push({
      kind: rule.kind === "gasto" ? "gasto" : "ingreso",
      status: status(date),
      date,
      cashDate: date,
      account: m.accounts.bank,
      concept: rule.concept,
      amountCents: Math.abs(cents),
      myShareCents: rule.kind === "gasto" ? Math.abs(cents) : null,
      note,
    });
  };

  for (let r = headerRow + 1; headerRow >= 0 && r < s.rows.length; r++) {
    const label = text(get(s, r, labelCol));
    for (const mc of monthCols) {
      const cell = get(s, r, mc.c);
      const v = num(cell);
      if (v === null) {
        if (text(cell)) review.push({ sheet: s.name, cell: cellName(r, mc.c), reason: "Texto ignorado", label: text(cell).slice(0, 80), amountCents: null });
        continue;
      }
      if (v === 0) continue;
      apply(m.rows[label], label, r, mc.c, mc.year, v, toIso(mc.year, mc.month, 1), null);
    }
  }

  // Salary block: month names (and year markers) down one column, the amount next to it, extra columns by header.
  let hr = -1, hc = -1;
  s.rows.forEach((row, r) => row?.forEach((cell, c) => { if (hr < 0 && norm(text(cell)) === norm(m.salary.header)) [hr, hc] = [r, c]; }));
  if (hr < 0) return { movements, series, concepts };
  const extras = (s.rows[hr] ?? []).map((cell, c) => ({ c, label: text(cell) })).filter((x) => x.c > hc + 1 && x.c < labelCol - 1 && x.label);
  let y = year, prev = 0, seriesStarted = false;
  for (let r = hr + 1; r < s.rows.length; r++) {
    const a = get(s, r, hc);
    if (typeof a?.v === "number" && a.v > 1900) { [y, prev] = [a.v, 0]; continue; }
    const t = parseMonthTitle(text(a));
    if (!t) break;
    if (t.month <= prev) y++;
    prev = t.month;
    const date = toIso(y, t.month, daysInMonth(y, t.month)); // side columns keep the month-end date
    const payDate = m.salary.payDay ? addMonths(toIso(y, t.month, 1), m.salary.monthOffset ?? 0, m.salary.payDay) : date;
    const notes = extras.map((x) => text(get(s, r, x.c))).filter(Boolean);
    const amount = num(get(s, r, hc + 1));
    const key = `${y}-${String(t.month).padStart(2, "0")}`;
    if (amount !== null && amount !== 0) {
      const at = cellName(r, hc + 1), cents = toCents(amount);
      if (covered(y)) review.push({ sheet: s.name, cell: at, reason: `Mes cubierto por la hoja de ${y}`, label: m.salary.header, amountCents: cents });
      else if (m.salary.seriesFrom && key >= m.salary.seriesFrom && seriesStarted) {
        const firstSalary = movements.find((x) => x.series?.key === "salary");
        if (firstSalary && firstSalary.amountCents !== cents)
          review.push({ sheet: s.name, cell: at, reason: "Sueldo distinto al de la repetición mensual (no importado)", label: key, amountCents: cents });
      } else {
        const startsSeries = !!m.salary.seriesFrom && key >= m.salary.seriesFrom;
        seriesStarted ||= startsSeries;
        if (startsSeries) series.push({ key: "salary", kind: "repeticion", total: null });
        concepts.push({ name: m.salary.concept, group: m.salary.group, kind: "ingreso" });
        movements.push({
          kind: "ingreso", status: status(payDate), date: payDate, cashDate: payDate, account: m.accounts.bank, concept: m.salary.concept,
          amountCents: cents, myShareCents: null, note: notes.join(" · ") || null, series: startsSeries ? { key: "salary", index: 1 } : undefined,
        });
      }
    }
    for (const x of extras) {
      const v = num(get(s, r, x.c));
      if (v !== null && v !== 0) apply(m.rows[x.label], x.label, r, x.c, y, v, date, null, true);
    }
  }
  return { movements, series, concepts };
}

/* ---------------------------------------------------------------- entry */

export function buildImport(sheets: Sheet[], m: Mapping, today: IsoDate): ImportResult {
  const review: ReviewItem[] = [];
  const reconciliation: Reconciliation[] = [];
  const econYears = new Set(sheets.map((s) => sheetYear(s.name, m.sheets.economia)).filter((y): y is number => y !== null));
  const movements: ImportMovement[] = [];
  const series: ImportSeries[] = [];
  const concepts: ImportResult["concepts"] = [
    { name: m.card.concept, group: m.card.group, kind: "gasto" },
    { name: m.card.refundConcept, group: m.card.refundGroup, kind: "reintegro" },
  ];
  for (const s of sheets) {
    const y = sheetYear(s.name, m.sheets.economia);
    if (y === null) continue;
    const e = readEconomia(s, y, m, today, econYears, review);
    movements.push(...e.movements);
    series.push(...e.series.map((x) => ({ ...x, key: `${s.name}|${x.key}` })));
    for (const mv of e.movements) if (mv.series) mv.series.key = `${s.name}|${mv.series.key}`;
    concepts.push(...e.concepts);
  }
  const c = cardMovements(readCardSheets(sheets, m, review, reconciliation), m, today, review);
  movements.push(...c.movements);
  series.push(...c.series);
  const uniq = [...new Map(concepts.map((x) => [x.name, x])).values()];
  return { movements, series, concepts: uniq, review, reconciliation };
}

/* ---------------------------------------------------------------- SQL */

const q = (v: string | number | null) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`);
const CHUNK = 50; // rows per INSERT: keeps every statement far below D1's statement-size limit

/** SQL for the owner of the imported rows: by email, or the first user (the app's owner) when none is given. */
export const ownerSql = (email?: string) => (email ? `(SELECT id FROM users WHERE email = ${q(email.toLowerCase())})` : "(SELECT min(id) FROM users)");

/**
 * Payments for the card statements already due by `until` that have no payment yet: under the spreadsheet they were
 * paid from the card's paying account. Same rule as migration 0005, for this user only; its own payments are
 * source='import', so a re-import replaces them, and statements paid in the app keep their payment.
 */
export const cardPaymentsSql = (owner: string, until: IsoDate) => `INSERT INTO movements (user_id, kind, status, date, cash_date, account_id, to_account_id, amount_cents, currency, note, source, statement_due_date)
SELECT c.user_id, 'transfer', 'real', s.due, s.due, c.pays_from_account_id, c.id, s.total, c.currency, 'Pago resumen (histórico)', 'import', s.due
FROM accounts c
JOIN (
  SELECT account_id, cash_date AS due, sum(CASE kind WHEN 'gasto' THEN amount_cents WHEN 'ingreso' THEN -amount_cents ELSE 0 END) AS total
  FROM movements WHERE user_id = ${owner} AND status = 'real' AND kind IN ('gasto', 'ingreso') AND cash_date <= ${q(until)}
  GROUP BY account_id, cash_date
) s ON s.account_id = c.id
WHERE c.user_id = ${owner} AND c.kind = 'tarjeta' AND c.pays_from_account_id IS NOT NULL AND s.total > 0
  AND NOT EXISTS (SELECT 1 FROM movements p WHERE p.to_account_id = c.id AND p.statement_due_date = s.due);`;

/** `paidUntil`: statements due up to that date get their historical payment (see cardPaymentsSql); null skips it. */
export function toSql(res: ImportResult, m: Mapping, owner = ownerSql(), paidUntil: IsoDate | null = null): string {
  const u = owner;
  const out: string[] = [
    "-- Generated by scripts/import-xlsx.ts. Re-running replaces this user's movements with source='import'.",
    `DELETE FROM movements WHERE source = 'import' AND user_id = ${u};`,
    `DELETE FROM series WHERE user_id = ${u} AND id NOT IN (SELECT series_id FROM movements WHERE series_id IS NOT NULL);`,
  ];
  const groups = [...new Set(res.concepts.map((c) => c.group))];
  const groupId = (g: string) => `(SELECT id FROM groups WHERE user_id = ${u} AND name = ${q(g)})`;
  const accountId = (a: string) => `(SELECT id FROM accounts WHERE user_id = ${u} AND name = ${q(a)})`;
  const conceptId = (c: string | null) => (c === null ? "NULL" : `(SELECT id FROM concepts WHERE user_id = ${u} AND name = ${q(c)})`);
  out.push(`INSERT OR IGNORE INTO groups (user_id, name, essential) VALUES ${groups.map((g) => `(${u}, ${q(g)}, ${m.groups?.[g]?.essential ? 1 : 0})`).join(", ")};`);
  out.push(
    `INSERT OR IGNORE INTO concepts (user_id, name, group_id, kind) VALUES ${res.concepts.map((c) => `(${u}, ${q(c.name)}, ${groupId(c.group)}, ${q(c.kind)})`).join(", ")};`,
  );
  // Salary paid at month end funds the next month: the summary shows it there. Paid early next month, its date already does.
  out.push(`UPDATE concepts SET applies_next_month = ${m.salary.appliesNextMonth === false ? 0 : 1} WHERE user_id = ${u} AND name = ${q(m.salary.concept)};`);
  const plain = [{ name: m.accounts.bank, kind: "banco", bucket: "disponible" }, ...(m.accounts.others ?? [])];
  out.push(`INSERT OR IGNORE INTO accounts (user_id, name, kind, bucket, currency) VALUES ${plain.map((a) => `(${u}, ${q(a.name)}, ${q(a.kind)}, ${q(a.bucket)}, 'ARS')`).join(", ")};`);
  for (const c of m.accounts.cards)
    out.push(
      `INSERT OR IGNORE INTO accounts (user_id, name, kind, currency, closing_day, closing_weekday, due_offset_days, pays_from_account_id) VALUES (${u}, ${q(c.name)}, 'tarjeta', 'ARS', ${c.closingDay}, ${q(c.closingWeekday)}, ${c.dueOffsetDays}, ${accountId(m.accounts.bank)});`,
    );
  const cols = "user_id, kind, status, date, cash_date, account_id, concept_id, amount_cents, my_share_cents, currency, series_id, series_index, note, source";
  const row = (mv: ImportMovement, seriesId: string) =>
    `(${u}, ${q(mv.kind)}, ${q(mv.status)}, ${q(mv.date)}, ${q(mv.cashDate)}, ${accountId(mv.account)}, ${conceptId(mv.concept)}, ${mv.amountCents}, ${q(mv.myShareCents)}, 'ARS', ${seriesId}, ${mv.series ? mv.series.index : "NULL"}, ${q(mv.note)}, 'import')`;
  const insert = (rows: string[]) => {
    for (let i = 0; i < rows.length; i += CHUNK) out.push(`INSERT INTO movements (${cols}) VALUES\n  ${rows.slice(i, i + CHUNK).join(",\n  ")};`);
  };
  insert(res.movements.filter((mv) => !mv.series).map((mv) => row(mv, "NULL")));
  for (const s of res.series) {
    // The file runs in order on one connection, so the series just inserted is this user's newest one.
    out.push(`INSERT INTO series (user_id, kind, total) VALUES (${u}, ${q(s.kind)}, ${q(s.total)});`);
    insert(res.movements.filter((mv) => mv.series?.key === s.key).map((mv) => row(mv, `(SELECT max(id) FROM series WHERE user_id = ${u})`)));
  }
  if (paidUntil) out.push(cardPaymentsSql(u, paidUntil));
  return out.join("\n") + "\n";
}

/* ---------------------------------------------------------------- review.md */

export function toReviewMd(res: ImportResult, fmt: (cents: number) => string): string {
  const byReason = new Map<string, ReviewItem[]>();
  for (const r of res.review) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r]);
  const lines = ["# Import: a revisar", "", "Filas que no se importaron (o se importaron con una advertencia) y por qué.", ""];
  lines.push("| Motivo | Cantidad |", "|---|---|", ...[...byReason].map(([k, v]) => `| ${k} | ${v.length} |`), "");
  for (const [reason, items] of byReason) {
    lines.push(`## ${reason}`, "", "| Hoja | Celda | Detalle | Monto |", "|---|---|---|---|");
    for (const i of items) lines.push(`| ${i.sheet} | ${i.cell} | ${i.label.replace(/\|/g, "/")} | ${i.amountCents === null ? "" : fmt(i.amountCents)} |`);
    lines.push("");
  }
  lines.push("## Conciliación de resúmenes de tarjeta", "", "Suma de las líneas importadas contra el TOTAL de cada bloque.", "", "| Resumen | Hoja | Tarjeta | Líneas | Suma | TOTAL | Diferencia |", "|---|---|---|---|---|---|---|");
  for (const r of [...res.reconciliation].sort((a, b) => a.statement.localeCompare(b.statement) || a.card.localeCompare(b.card))) {
    const diff = r.totalCents === null ? "sin TOTAL" : r.sumCents === r.totalCents ? "0" : fmt(r.sumCents - r.totalCents);
    lines.push(`| ${r.statement} | ${r.sheet} | ${r.card} | ${r.lines} | ${fmt(r.sumCents)} | ${r.totalCents === null ? "" : fmt(r.totalCents)} | ${diff} |`);
  }
  return lines.join("\n") + "\n";
}
