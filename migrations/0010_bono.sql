-- New position type "bono" (per 100 VN, priced from data912 /live/arg_bonds). SQLite can only change a CHECK by
-- rebuilding the table, and here that is safe on D1: no table has a foreign key to `positions` (it only points to
-- users and accounts), so DROP TABLE cannot trip D1's always-on foreign keys, unlike `accounts` in 0001. drizzle-kit's
-- rebuild minus its PRAGMA foreign_keys lines (D1 keeps them on anyway) and with unqualified columns in the CHECKs, so
-- they do not name the temporary table after the rename. Ids, created_at and the data are copied as they are; the
-- snapshot in meta/ matches schema.ts.
CREATE TABLE `__new_positions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`type` text NOT NULL,
	`ticker` text NOT NULL,
	`currency` text NOT NULL,
	`quantity_e8` integer NOT NULL,
	`avg_price_e6` integer NOT NULL,
	`ref_price_e6` integer,
	`ref_date` text,
	`price_mode` text DEFAULT 'auto' NOT NULL,
	`manual_price_e6` integer,
	`booked_cents` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "positions_type" CHECK("type" IN ('cedear', 'letra', 'bono', 'cripto', 'otro')),
	CONSTRAINT "positions_price_mode" CHECK("price_mode" IN ('auto', 'manual')),
	CONSTRAINT "positions_quantity" CHECK("quantity_e8" > 0),
	CONSTRAINT "positions_prices" CHECK("avg_price_e6" >= 0 AND ("ref_price_e6" IS NULL OR "ref_price_e6" > 0)
      AND ("manual_price_e6" IS NULL OR "manual_price_e6" > 0) AND ("booked_cents" IS NULL OR "booked_cents" >= 0)),
	CONSTRAINT "positions_manual" CHECK("price_mode" = 'auto' OR "manual_price_e6" IS NOT NULL)
);
--> statement-breakpoint
INSERT INTO `__new_positions`("id", "user_id", "account_id", "type", "ticker", "currency", "quantity_e8", "avg_price_e6", "ref_price_e6", "ref_date", "price_mode", "manual_price_e6", "booked_cents", "created_at", "updated_at") SELECT "id", "user_id", "account_id", "type", "ticker", "currency", "quantity_e8", "avg_price_e6", "ref_price_e6", "ref_date", "price_mode", "manual_price_e6", "booked_cents", "created_at", "updated_at" FROM `positions`;--> statement-breakpoint
DROP TABLE `positions`;--> statement-breakpoint
ALTER TABLE `__new_positions` RENAME TO `positions`;--> statement-breakpoint
CREATE INDEX `positions_user_idx` ON `positions` (`user_id`);