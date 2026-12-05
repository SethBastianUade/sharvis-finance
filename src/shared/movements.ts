// Turns one "Nuevo movimiento" form into the rows to store: card installments, repetitions and cash dates.
import { installmentDue, type Overrides } from "./cards.ts";
import { addMonths, type IsoDate } from "./dates.ts";
import { shareCents, splitCents } from "./money.ts";

export type Kind = "gasto" | "ingreso" | "transfer" | "ajuste";
export type Status = "real" | "previsto";

export interface AccountInfo {
  kind: string;
  closingDay: number | null;
  closingWeekday: number | null;
  dueOffsetDays: number | null;
}

export interface MovementInput {
  kind: Kind;
  status: Status;
  date: IsoDate;
  amountCents: number;
  share?: { mode: "pct" | "amount"; value: number };
  /** Card expenses only: number of monthly installments (1 = single payment). */
  installments?: number;
  /** "months" repeats `months` times in total; "monthly" repeats with no end (stored once, projected later). */
  repeat?: { mode: "none" | "monthly" | "months"; months?: number };
}

export interface MovementRow {
  date: IsoDate;
  cashDate: IsoDate;
  amountCents: number;
  myShareCents: number | null;
  status: Status;
  seriesIndex: number | null;
}

export interface Plan {
  series: { kind: "cuotas" | "repeticion"; total: number | null } | null;
  rows: MovementRow[];
}

/** Cash date for one row: card movements are paid on the statement due date, everything else on its own date. */
export function cashDateFor(date: IsoDate, account: AccountInfo, installmentIndex = 0, overrides: Overrides = {}): IsoDate {
  if (account.kind === "tarjeta" && account.closingDay && account.dueOffsetDays) {
    const rule = { closingDay: account.closingDay, closingWeekday: account.closingWeekday, dueOffsetDays: account.dueOffsetDays };
    return installmentDue(date, rule, overrides, installmentIndex);
  }
  return date;
}

export function planMovement(input: MovementInput, account: AccountInfo, today: IsoDate, overrides: Overrides = {}): Plan {
  const isCard = account.kind === "tarjeta";
  const n = isCard && input.kind === "gasto" ? Math.max(1, input.installments ?? 1) : 1;
  const share = (amount: number) => (input.kind === "gasto" ? shareCents(amount, input.share) : null);

  if (n > 1) {
    // Installments share the purchase date; each one is paid a month after the previous.
    const parts = splitCents(input.amountCents, n);
    const shares = splitCents(share(input.amountCents)!, n);
    return {
      series: { kind: "cuotas", total: n },
      rows: parts.map((amountCents, i) => {
        const cashDate = cashDateFor(input.date, account, i, overrides);
        return {
          date: input.date,
          cashDate,
          amountCents,
          myShareCents: shares[i]!,
          status: i === 0 ? input.status : cashDate > today ? "previsto" : input.status,
          seriesIndex: i + 1,
        };
      }),
    };
  }

  const repeat = input.repeat?.mode ?? "none";
  if (repeat === "months" && (input.repeat?.months ?? 1) > 1) {
    const total = input.repeat!.months!;
    return {
      series: { kind: "repeticion", total },
      rows: Array.from({ length: total }, (_, i) => {
        const date = addMonths(input.date, i);
        return {
          date,
          cashDate: cashDateFor(date, account, 0, overrides),
          amountCents: input.amountCents,
          myShareCents: share(input.amountCents),
          status: i === 0 ? input.status : date > today ? "previsto" : input.status,
          seriesIndex: i + 1,
        };
      }),
    };
  }

  const row: MovementRow = {
    date: input.date,
    cashDate: cashDateFor(input.date, account, 0, overrides),
    amountCents: input.amountCents,
    myShareCents: share(input.amountCents),
    status: input.status,
    seriesIndex: repeat === "monthly" ? 1 : null,
  };
  return { series: repeat === "monthly" ? { kind: "repeticion", total: null } : null, rows: [row] };
}

export interface StoredRow {
  date: IsoDate;
  amountCents: number;
  myShareCents: number | null;
  seriesIndex: number | null;
}

/**
 * Derived columns of one stored row after an edit. With a new amount but no new share, the user's part keeps
 * its previous proportion (a 50% shared expense stays 50%).
 */
export function patchRow(
  row: StoredRow,
  change: { date?: IsoDate; amountCents?: number; share?: MovementInput["share"] },
  account: AccountInfo,
  kind: Kind,
  seriesKind: "cuotas" | "repeticion" | null,
  overrides: Overrides = {},
): { date: IsoDate; cashDate: IsoDate; amountCents: number; myShareCents: number | null } {
  const date = change.date ?? row.date;
  const amountCents = change.amountCents ?? row.amountCents;
  const myShareCents =
    kind !== "gasto"
      ? null
      : change.share
        ? shareCents(amountCents, change.share)
        : change.amountCents !== undefined && row.amountCents > 0
          ? Math.round((amountCents * (row.myShareCents ?? row.amountCents)) / row.amountCents)
          : row.myShareCents;
  const index = seriesKind === "cuotas" && row.seriesIndex ? row.seriesIndex - 1 : 0;
  return { date, cashDate: cashDateFor(date, account, index, overrides), amountCents, myShareCents };
}
