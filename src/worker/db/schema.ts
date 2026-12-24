import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  uniqueIndex,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

// Conventions: money is integer cents, dates are ISO 8601 text (YYYY-MM-DD), timestamps are UTC ISO text.
const timestamp = (name: string) => text(name).notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`);
const createdAt = () => timestamp("created_at");
// Multi-tenant: every user-owned row carries its owner. Added by migration 0004 as a nullable column (SQLite
// cannot ADD a NOT NULL foreign key) and kept non-null by triggers; declared notNull here so every insert must set it.
const owner = () => integer("user_id").notNull().references((): AnySQLiteColumn => users.id);

export const CURRENCIES = ["ARS", "USD"] as const;
export const ACCOUNT_KINDS = ["banco", "billetera", "efectivo", "broker", "tarjeta", "prestamos"] as const;
export const BUCKETS = ["disponible", "invertido", "prestado"] as const;
export const CONCEPT_KINDS = ["gasto", "ingreso", "reintegro"] as const;
export const MOVEMENT_KINDS = ["gasto", "ingreso", "transfer", "ajuste"] as const;
export const MOVEMENT_STATUSES = ["real", "previsto"] as const;
export const SERIES_KINDS = ["cuotas", "repeticion"] as const;
export const SOURCES = ["manual", "import"] as const;
export const INFLATION_KINDS = ["real", "rem"] as const;
export const INFLATION_SOURCES = ["bcra", "manual"] as const;

/** Where money sits (bank, wallet, broker…) or how it is paid (credit card). */
export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ACCOUNT_KINDS }).notNull(),
    // A card is a liability with no bucket: purchases add debt, payments (transfers linked to a statement) clear it.
    // `paysFromAccountId` is only the account suggested when paying.
    bucket: text("bucket", { enum: BUCKETS }),
    currency: text("currency", { enum: CURRENCIES }).notNull().default("ARS"),
    // Cards: the statement closes on `closingDay`; with `closingWeekday` (0 = Sunday … 4 = Thursday), on that weekday
    // nearest to `closingDay` when it is 7 or 20, else on the last one of the month. Due `dueOffsetDays` later. A single
    // statement can be corrected in card_statements, which also keeps the dates of statements older than a rule change.
    closingDay: integer("closing_day"),
    closingWeekday: integer("closing_weekday"),
    dueOffsetDays: integer("due_offset_days"),
    paysFromAccountId: integer("pays_from_account_id").references((): AnySQLiteColumn => accounts.id),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
  },
  // SQLite treats a CHECK that evaluates to NULL as passing, so nullable columns get an explicit IS NOT NULL.
  // shortcut: closing_weekday (0–6) is validated by the API, not here; changing a CHECK means rebuilding the table,
  // which D1's always-on foreign keys turn into a risky migration. Add it if the table is ever rebuilt for another reason.
  (t) => [
    uniqueIndex("accounts_user_name_unique").on(t.userId, t.name),
    check(
      "accounts_card_shape",
      sql`(${t.kind} = 'tarjeta' AND ${t.bucket} IS NULL AND ${t.closingDay} IS NOT NULL AND ${t.dueOffsetDays} IS NOT NULL
            AND ${t.paysFromAccountId} IS NOT NULL AND ${t.closingDay} BETWEEN 1 AND 31 AND ${t.dueOffsetDays} BETWEEN 1 AND 31)
       OR (${t.kind} <> 'tarjeta' AND ${t.bucket} IS NOT NULL AND ${t.closingDay} IS NULL AND ${t.dueOffsetDays} IS NULL AND ${t.paysFromAccountId} IS NULL)`,
    ),
  ],
);

export const cardStatements = sqliteTable(
  "card_statements",
  {
    accountId: integer("account_id").notNull().references(() => accounts.id),
    userId: owner(),
    month: text("month").notNull(),
    closingDate: text("closing_date").notNull(),
    dueDate: text("due_date").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.month] }), check("card_statements_order", sql`${t.dueDate} > ${t.closingDate}`)],
);

export const groups = sqliteTable(
  "groups",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    name: text("name").notNull(),
    essential: integer("essential", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [uniqueIndex("groups_user_name_unique").on(t.userId, t.name)],
);

/** Equivalent of the spreadsheet's categories. Deactivated, never deleted, so history keeps its labels. */
export const concepts = sqliteTable(
  "concepts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    name: text("name").notNull(),
    groupId: integer("group_id").notNull().references(() => groups.id),
    kind: text("kind", { enum: CONCEPT_KINDS }).notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    // The monthly summary counts it in the following month (salary paid at month end funds the next one).
    appliesNextMonth: integer("applies_next_month", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("concepts_group_idx").on(t.groupId), uniqueIndex("concepts_user_name_unique").on(t.userId, t.name)],
);

/**
 * Accounts a concept is restricted to. A concept with no rows here shows on every account; an account with linked
 * concepts shows only those (see conceptsForAccount in src/shared/entry.ts).
 */
export const conceptAccounts = sqliteTable(
  "concept_accounts",
  {
    userId: owner(),
    conceptId: integer("concept_id").notNull().references(() => concepts.id, { onDelete: "cascade" }),
    accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.conceptId, t.accountId] }), index("concept_accounts_user_idx").on(t.userId)],
);

/** Links the rows of one card purchase in installments, or of a repeating movement. */
export const series = sqliteTable("series", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: owner(),
  kind: text("kind", { enum: SERIES_KINDS }).notNull(),
  // Number of rows; NULL = repeats with no end (only projected, never stored ahead).
  total: integer("total"),
  createdAt: createdAt(),
});

export const movements = sqliteTable(
  "movements",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    kind: text("kind", { enum: MOVEMENT_KINDS }).notNull(),
    status: text("status", { enum: MOVEMENT_STATUSES }).notNull().default("real"),
    // When it happened (purchase date for cards).
    date: text("date").notNull(),
    // When the money actually moves: same as `date`, except card purchases, which move on the statement due date.
    cashDate: text("cash_date").notNull(),
    accountId: integer("account_id").notNull().references(() => accounts.id),
    toAccountId: integer("to_account_id").references(() => accounts.id),
    conceptId: integer("concept_id").references(() => concepts.id),
    // Full amount, what the cash flow uses. Positive, except `ajuste`, which carries its sign.
    amountCents: integer("amount_cents").notNull(),
    // Expenses only: the user's own part (shared expense, or 0 when it is all someone else's).
    myShareCents: integer("my_share_cents"),
    currency: text("currency", { enum: CURRENCIES }).notNull().default("ARS"),
    // Card purchases made in dollars: the USD amount (cents) and the official rate (ARS per USD × 1e6) behind
    // `amountCents`, which stays the peso value so every calculation keeps working. Null on everything else.
    origCurrency: text("orig_currency", { enum: ["USD"] }),
    origAmountCents: integer("orig_amount_cents"),
    fxRateE6: integer("fx_rate_e6"),
    seriesId: integer("series_id").references(() => series.id),
    seriesIndex: integer("series_index"),
    note: text("note"),
    source: text("source", { enum: SOURCES }).notNull().default("manual"),
    // Card payments only: a transfer from an account to a card that pays the statement due that day. The API is the
    // only way to set it (SQLite cannot add a CHECK to an existing table), and it is the one transfer allowed to a card.
    statementDueDate: text("statement_due_date"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at").$onUpdate(() => new Date().toISOString().slice(0, 19) + "Z"),
  },
  (t) => [
    index("movements_user_cash_date_idx").on(t.userId, t.cashDate),
    index("movements_user_date_idx").on(t.userId, t.date),
    index("movements_series_idx").on(t.seriesId),
    index("movements_concept_idx").on(t.conceptId),
    index("movements_statement_idx").on(t.toAccountId, t.statementDueDate),
    check(
      "movements_kind_shape",
      sql`(${t.kind} = 'transfer' AND ${t.toAccountId} IS NOT NULL AND ${t.toAccountId} <> ${t.accountId} AND ${t.conceptId} IS NULL)
       OR (${t.kind} IN ('gasto', 'ingreso') AND ${t.toAccountId} IS NULL AND ${t.conceptId} IS NOT NULL)
       OR (${t.kind} = 'ajuste' AND ${t.toAccountId} IS NULL)`,
    ),
    check("movements_amount_sign", sql`${t.kind} = 'ajuste' OR ${t.amountCents} > 0`),
    check(
      "movements_share",
      sql`(${t.kind} = 'gasto' AND ${t.myShareCents} IS NOT NULL AND ${t.myShareCents} BETWEEN 0 AND ${t.amountCents}) OR (${t.kind} <> 'gasto' AND ${t.myShareCents} IS NULL)`,
    ),
    check("movements_series_pair", sql`(${t.seriesId} IS NULL) = (${t.seriesIndex} IS NULL)`),
  ],
);

/** Occurrences of a monthly series the user marked as "didn't happen", so they are neither pending nor projected. */
export const seriesSkips = sqliteTable(
  "series_skips",
  {
    seriesId: integer("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    userId: owner(),
    seriesIndex: integer("series_index").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.seriesId, t.seriesIndex] })],
);

/** Monthly inflation in basis points (2.3% = 230): `real` for past months, `rem` (BCRA expectations) ahead. */
export const inflation = sqliteTable(
  "inflation",
  {
    month: text("month").notNull(), // YYYY-MM
    kind: text("kind", { enum: INFLATION_KINDS }).notNull(),
    pctBp: integer("pct_bp").notNull(),
    // "manual" rows were typed by the user and are never overwritten by the automatic refresh.
    source: text("source", { enum: INFLATION_SOURCES }).notNull().default("bcra"),
    updatedAt: text("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.month, t.kind] })],
);

/** Small key/value state, e.g. when the inflation refresh last ran and its last error. */
export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/* ---- Auth: users are created by a local script (set-password); no signup or reset endpoints. ---- */

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  // PBKDF2-SHA256 with per-user salt plus a pepper kept as a Worker secret.
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  iterations: integer("iterations").notNull(),
  createdAt: createdAt(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    // SHA-256 of the cookie token; the token itself is never stored.
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_expires_idx").on(t.expiresAt)],
);

export const loginAttempts = sqliteTable(
  "login_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ip: text("ip").notNull(),
    // Failures are limited per email and per IP, so one person's typos never lock another user out.
    email: text("email"),
    success: integer("success", { mode: "boolean" }).notNull(),
    attemptedAt: timestamp("attempted_at"),
  },
  (t) => [index("login_attempts_at_idx").on(t.attemptedAt)],
);

/** Per-user preferences; a missing row means the defaults. */
export const userSettings = sqliteTable(
  "user_settings",
  {
    userId: integer("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    // Which future recurring amounts the projection inflates (see adjustRows in src/shared/inflation.ts).
    inflationAdjust: text("inflation_adjust", { enum: ["none", "gastos", "ingresos", "ambos"] }).notNull().default("none"),
    // How screens show amounts: as stored, or converted to today's pesos (see toTodayPesos in src/shared/inflation.ts).
    amountsView: text("amounts_view", { enum: ["nominal", "real"] }).notNull().default("nominal"),
  },
  (t) => [
    check("user_settings_inflation_adjust", sql`${t.inflationAdjust} IN ('none', 'gastos', 'ingresos', 'ambos')`),
    check("user_settings_amounts_view", sql`${t.amountsView} IN ('nominal', 'real')`),
  ],
);

export const POSITION_TYPES = ["cedear", "accion", "letra", "bono", "cripto", "otro"] as const;
export const PRICE_MODES = ["auto", "manual"] as const;

/**
 * A holding inside an invertido account (broker or wallet). Quantity is scaled by 1e8 (exact for crypto); prices are
 * `currency` scaled by 1e6 per unit, letras and bonos per 100 VN (see src/shared/investments.ts).
 */
export const positions = sqliteTable(
  "positions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: owner(),
    accountId: integer("account_id").notNull().references(() => accounts.id),
    type: text("type", { enum: POSITION_TYPES }).notNull(),
    ticker: text("ticker").notNull(),
    currency: text("currency", { enum: CURRENCIES }).notNull(),
    quantityE8: integer("quantity_e8").notNull(),
    avgPriceE6: integer("avg_price_e6").notNull(),
    // "Precio de referencia": a starting price the user picks, to see the return since `refDate`.
    refPriceE6: integer("ref_price_e6"),
    refDate: text("ref_date"),
    // auto = the price cache (falls back to manualPriceE6 without a cached price); manual = always the user's price.
    priceMode: text("price_mode", { enum: PRICE_MODES }).notNull().default("auto"),
    manualPriceE6: integer("manual_price_e6"),
    // ARS cents taken out of the account's cash when bought "from an account" (the transfer put them there); NULL =
    // "ya la tenía". Keeps the Invertido total from counting the same money twice (investedByAccount).
    bookedCents: integer("booked_cents"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at").$onUpdate(() => new Date().toISOString().slice(0, 19) + "Z"),
  },
  (t) => [
    index("positions_user_idx").on(t.userId),
    check("positions_type", sql`${t.type} IN ('cedear', 'accion', 'letra', 'bono', 'cripto', 'otro')`),
    check("positions_price_mode", sql`${t.priceMode} IN ('auto', 'manual')`),
    check("positions_quantity", sql`${t.quantityE8} > 0`),
    check("positions_prices", sql`${t.avgPriceE6} >= 0 AND (${t.refPriceE6} IS NULL OR ${t.refPriceE6} > 0)
      AND (${t.manualPriceE6} IS NULL OR ${t.manualPriceE6} > 0) AND (${t.bookedCents} IS NULL OR ${t.bookedCents} >= 0)`),
    check("positions_manual", sql`${t.priceMode} = 'auto' OR ${t.manualPriceE6} IS NOT NULL`),
  ],
);

/** Global price cache, like `inflation`: the last price each source gave for a ticker, kept when a refresh fails. */
export const prices = sqliteTable(
  "prices",
  {
    source: text("source").notNull(), // data912_cedears | data912_stocks | data912_notes | data912_bonds | coingecko | dolarapi
    ticker: text("ticker").notNull(), // symbol, CoinGecko id, or MEP
    priceE6: integer("price_e6").notNull(), // per unit × 1e6; the MEP in ARS per USD × 1e6
    currency: text("currency", { enum: CURRENCIES }).notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.source, t.ticker] })],
);
