import { describe, expect, it } from "vitest";
import { comingUp, currentMonth, dueItems, historyDays, outWithin, weeklyBlocks, type AgendaRow } from "../src/shared/agenda";
import { expandSeries, skipKey, statementKey, type AccountRow, type SeriesRow } from "../src/shared/summary";

const accounts: AccountRow[] = [
  { id: 1, kind: "banco", bucket: "disponible", currency: "ARS", paysFromAccountId: null },
  { id: 2, kind: "broker", bucket: "invertido", currency: "ARS", paysFromAccountId: null },
  { id: 3, kind: "tarjeta", bucket: null, currency: "ARS", paysFromAccountId: 1 },
];

let nextId = 1;
const row = (o: Partial<AgendaRow>): AgendaRow => ({
  id: nextId++, kind: "gasto", status: "real", date: "2026-12-01", cashDate: "2026-12-01", accountId: 1, toAccountId: null,
  amountCents: 1000, myShareCents: 1000, currency: "ARS", conceptKind: "gasto", groupId: 1, groupName: "Casa", essential: true,
  appliesNextMonth: false, seriesId: null, seriesIndex: null, seriesTotal: null, seriesKind: null, conceptId: 1, conceptName: "Luz", note: null, ...o,
});

describe("expandSeries with confirmations and skips", () => {
  const s = (o: Partial<AgendaRow>) => row({ seriesId: 7, seriesTotal: null, seriesKind: "repeticion", ...o }) as AgendaRow & SeriesRow;
  const stored = [s({ seriesIndex: 1, date: "2026-08-31", cashDate: "2026-08-31" }), s({ seriesIndex: 3, date: "2026-10-31", cashDate: "2026-10-31", amountCents: 1500 })];

  it("leaves skipped and stored months out, and takes the latest amount", () => {
    const out = expandSeries(stored, new Set([skipKey(7, 2)]), "2026-12-31", (_, d) => d);
    expect(out.map((r) => [r.seriesIndex, r.date, r.amountCents, r.status])).toEqual([
      [4, "2026-11-30", 1500, "previsto"],
      [5, "2026-12-31", 1500, "previsto"], // stepped from Aug 31, so no drift after November
    ]);
  });

  it("keeps an unconfirmed past month as a pending occurrence", () => {
    const out = expandSeries(stored, new Set(), "2026-10-31", (_, d) => d);
    expect(out.map((r) => [r.seriesIndex, r.date])).toEqual([[2, "2026-09-30"]]);
  });

  it("stops at the total of a series that was cut", () => {
    const cut = stored.map((r) => ({ ...r, seriesTotal: 4 }));
    expect(expandSeries(cut, new Set(), "2027-12-31", (_, d) => d).map((r) => r.seriesIndex)).toEqual([2, 4]);
  });
});

describe("dueItems", () => {
  const today = "2026-12-05";

  it("puts overdue pending first, collapses a card statement and flags the first negative day", () => {
    const rows = [
      row({ id: null, status: "previsto", virtual: true, seriesId: 7, seriesIndex: 4, cashDate: "2026-11-20" }), // overdue, virtual
      row({ status: "real", cashDate: "2026-11-20" }), // already in the balance: not listed
      row({ status: "real", cashDate: today }), // real today: already in the opening balance
      row({ status: "previsto", cashDate: today, amountCents: 500 }), // pending today: upcoming
      row({ accountId: 3, date: "2026-10-03", cashDate: "2026-12-08", amountCents: 1000, seriesKind: "cuotas", seriesIndex: 2, seriesTotal: 3 }),
      row({ accountId: 3, date: "2026-11-15", cashDate: "2026-12-08", amountCents: 2000, status: "previsto" }),
      row({ cashDate: "2026-12-10", amountCents: 2000 }),
      row({ kind: "ingreso", conceptKind: "ingreso", myShareCents: null, cashDate: "2027-02-01", amountCents: 9000 }), // after until
    ];
    const due = dueItems(rows, accounts, 5000, today, "2026-12-31");
    expect(due.overdue.map((l) => [l.key, l.pendingCents])).toEqual([["v:7:4", -1000]]);
    expect(due.pendienteCents).toBe(-1000);
    expect(due.days.map((d) => [d.date, d.lines.map((l) => l.type), d.balanceCents])).toEqual([
      [today, ["movement"], 3500],
      ["2026-12-08", ["statement"], 500],
      ["2026-12-10", ["movement"], -1500],
    ]);
    const statement = due.days[1]!.lines[0]!;
    // An unpaid statement weighs all it owes, real purchases included: they are paid on the due date.
    expect([statement.rows.length, statement.effectCents, statement.pendingCents, statement.overdue, statement.outstandingCents]).toEqual([2, -3000, -3000, false, 3000]);
    expect(due.firstNegative).toBe("2026-12-10");
    expect(due.endCents).toBe(-1500);
  });

  it("lists an overdue statement until payments cover it, weighing only what is left", () => {
    const rows = [
      row({ accountId: 3, cashDate: "2026-11-08", amountCents: 4000 }),
      row({ accountId: 3, cashDate: "2026-10-08", amountCents: 1000 }), // fully paid: gone
      row({ accountId: 3, cashDate: "2026-12-08", amountCents: 2000 }), // paid early: listed as paid, weighs nothing
    ];
    const paid = new Map([[statementKey(3, "2026-11-08"), 2500], [statementKey(3, "2026-10-08"), 1000], [statementKey(3, "2026-12-08"), 2000]]);
    const due = dueItems(rows, accounts, 10_000, today, "2026-12-31", paid);
    expect(due.overdue.map((l) => [l.cashDate, l.outstandingCents, l.pendingCents])).toEqual([["2026-11-08", 1500, -1500]]);
    expect(due.days.map((d) => [d.date, d.lines[0]!.paid, d.balanceCents])).toEqual([["2026-12-08", true, 8500]]);
  });

  it("says when the overdue items alone leave Disponible below zero", () => {
    const due = dueItems([row({ status: "previsto", cashDate: "2026-11-01", amountCents: 9000 })], accounts, 5000, today, "2026-12-31");
    expect(due.firstNegative).toBe("vencidos");
  });
});

describe("weeklyBlocks", () => {
  it("cuts the last block at the end of a 28- or 31-day month", () => {
    expect(weeklyBlocks("2027-02", [], accounts, 0, "2026-12-05").map((b) => [b.from, b.to])).toEqual([
      ["2027-02-01", "2027-02-07"], ["2027-02-08", "2027-02-14"], ["2027-02-15", "2027-02-21"], ["2027-02-22", "2027-02-28"],
    ]);
    expect(weeklyBlocks("2027-01", [], accounts, 0, "2026-12-05").at(-1)).toMatchObject({ from: "2027-01-22", to: "2027-01-31" });
  });

  it("carries Disponible across blocks and counts overdue pending rows on today's block", () => {
    const today = "2026-12-10";
    const rows = [
      row({ kind: "ingreso", conceptKind: "ingreso", myShareCents: null, cashDate: "2026-12-01", amountCents: 10_000 }),
      row({ cashDate: "2026-12-03", status: "previsto", amountCents: 1000 }), // overdue: listed in block 1, counted on block 2
      row({ cashDate: "2026-12-09", amountCents: 2000 }),
      row({ accountId: 3, cashDate: "2026-12-16", amountCents: 3000 }), // card due → bank
      row({ kind: "transfer", toAccountId: 2, myShareCents: null, cashDate: "2026-12-22", amountCents: 4000 }),
      row({ kind: "transfer", accountId: 2, toAccountId: 1, myShareCents: null, cashDate: "2026-12-31", amountCents: 500 }),
    ];
    const b = weeklyBlocks("2026-12", rows, accounts, 1000, today, -700);
    expect(b.map((x) => [x.inCents, x.outCents, x.pendingCents, x.endCents])).toEqual([
      [10_000, 0, 0, 11_000],
      [0, 2000, -1700, 7300],
      [0, 3000, 0, 4300],
      [500, 4000, 0, 800],
    ]);
    expect(b[0]!.lines.map((l) => l.pending)).toEqual([false, true]);
  });

  it("counts a payment on its own day and a paid statement as nothing", () => {
    const rows = [
      row({ accountId: 3, cashDate: "2026-12-16", amountCents: 3000 }),
      row({ kind: "transfer", toAccountId: 3, myShareCents: null, conceptKind: null, cashDate: "2026-12-09", amountCents: 3000, statementDueDate: "2026-12-16" }),
    ];
    const b = weeklyBlocks("2026-12", rows, accounts, 5000, "2026-12-20", 0, new Map([[statementKey(3, "2026-12-16"), 3000]]));
    expect(b.map((x) => [x.outCents, x.endCents])).toEqual([[0, 5000], [3000, 2000], [0, 2000], [0, 2000]]);
  });

  it("does not count unconfirmed rows of a past month", () => {
    const b = weeklyBlocks("2026-10", [row({ cashDate: "2026-10-05", status: "previsto", amountCents: 1000 })], accounts, 2000, "2026-12-10");
    expect(b.map((x) => x.endCents)).toEqual([2000, 2000, 2000, 2000]);
    expect(b[0]!.lines[0]!.overdue).toBe(true);
  });
});

describe("historyDays", () => {
  it("runs the real balance day by day, listing but not counting what is still pending", () => {
    const rows = [
      row({ cashDate: "2026-11-02", kind: "ingreso", conceptKind: "ingreso", amountCents: 50000 }),
      row({ cashDate: "2026-11-05", amountCents: 2000 }),
      row({ cashDate: "2026-11-05", amountCents: 3000, status: "previsto" }), // overdue: shown, not counted
      row({ cashDate: "2026-11-10", accountId: 3, amountCents: 7000 }), // statement due Nov 10, paid in full
      row({ cashDate: "2026-11-10", kind: "transfer", accountId: 1, toAccountId: 3, amountCents: 7000, conceptId: null }),
    ];
    const paid = new Map([[statementKey(3, "2026-11-10"), 7000]]);
    const h = historyDays(rows, accounts, 10000, "2026-12-07", paid);
    expect(h.days.map((d) => [d.date, d.lines.length, d.balanceCents])).toEqual([
      ["2026-11-02", 1, 60000],
      ["2026-11-05", 2, 58000],
      ["2026-11-10", 2, 51000], // the payment leaves the bank; the paid statement weighs nothing
    ]);
    expect([h.inCents, h.outCents, h.endCents]).toEqual([50000, 9000, 51000]);
  });
});

describe("currentMonth", () => {
  it("joins what happened with what is coming, without listing or counting pending lines twice", () => {
    const past = [
      row({ cashDate: "2026-12-02", kind: "ingreso", conceptKind: "ingreso", amountCents: 50000 }),
      row({ cashDate: "2026-12-03", amountCents: 3000, status: "previsto" }), // overdue: lives in Vencimientos
      row({ cashDate: "2026-12-07", amountCents: 1000 }), // today, confirmed
    ];
    const h = historyDays(past, accounts, 10000, "2026-12-07");
    const coming = [
      row({ cashDate: "2026-12-07", amountCents: 500, status: "previsto" }), // today, pending
      row({ cashDate: "2026-12-20", amountCents: 2000, status: "previsto" }),
      row({ cashDate: "2027-01-05", amountCents: 4000, status: "previsto" }),
    ];
    const due = dueItems([past[1]!, ...coming], accounts, h.endCents, "2026-12-07", "2027-01-31");
    const m = currentMonth(h, due.days, "2026-12", h.endCents + due.pendienteCents);
    expect(m.days.map((d) => [d.date, d.lines.length, d.done, d.balanceCents])).toEqual([
      ["2026-12-02", 1, true, 60000],
      ["2026-12-07", 2, false, 55500], // 59000 real − 3000 overdue counted today − 500 pending today
      ["2026-12-20", 1, false, 53500],
    ]);
    expect([m.inCents, m.outCents, m.endCents]).toEqual([50000, 3500, 53500]);
  });

  it("closes on the pending start when nothing else is due this month", () => {
    const h = historyDays([row({ cashDate: "2026-12-01", amountCents: 1000 })], accounts, 5000, "2026-12-07");
    expect(currentMonth(h, [], "2026-12", 4000).endCents).toBe(4000);
  });
});

describe("paid ahead (real row dated after today)", () => {
  const today = "2026-12-07";
  it("is flagged early, not pending, and counted once", () => {
    const early = row({ status: "real", date: "2026-12-09", cashDate: "2026-12-09", amountCents: 5000, myShareCents: 5000 });
    const pend = row({ status: "previsto", date: "2026-12-10", cashDate: "2026-12-10", amountCents: 2000, myShareCents: 2000 });
    const due = dueItems([early, pend], accounts, 100000, today, "2026-12-31");
    const lines = due.days.flatMap((d) => d.lines);
    expect(lines.map((l) => [l.cashDate, l.early, l.pending])).toEqual([["2026-12-09", true, false], ["2026-12-10", false, true]]);
    expect(due.endCents).toBe(100000 - 5000 - 2000);
    expect(due.pendienteCents).toBe(0);
  });
  it("a real row dated today or earlier is not early", () => {
    const l = dueItems([row({ status: "real", cashDate: "2026-12-07", amountCents: 100, myShareCents: 100 })], accounts, 0, today, "2026-12-31").days.flatMap((d) => d.lines);
    expect(l.every((x) => !x.early)).toBe(true);
  });
});

describe("comingUp and outWithin", () => {
  const line = (k: string, effectCents: number, pending = true) => ({ k, effectCents, pending });
  const due = {
    overdue: [line("old", -999)],
    days: [
      { date: "2026-12-05", lines: [line("today", -100), line("income", 5000)] },
      { date: "2026-12-06", lines: [line("paid", -700, false), line("zero", 0)] },
      { date: "2026-12-12", lines: [line("week", -20)] },
      { date: "2026-12-13", lines: [line("later", -3), line("last", -4)] },
    ],
  };

  it("lists overdue apart and the next n payments, skipping income, transfers without effect and paid lines", () => {
    const out = comingUp(due);
    expect(out.overdue.map((l) => l.k)).toEqual(["old"]);
    expect(out.next.map((l) => l.k)).toEqual(["today", "week", "later"]);
    expect(comingUp(due, 1).next.map((l) => l.k)).toEqual(["today"]);
  });

  it("adds what is left to pay through today + days, both ends included, without overdue", () => {
    expect(outWithin(due, "2026-12-05")).toBe(120);
    expect(outWithin(due, "2026-12-05", 0)).toBe(100);
  });
});
