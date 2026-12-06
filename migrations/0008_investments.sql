-- Investment positions (per user) and the global price cache. Two new tables, nothing existing is touched: no rebuild.
CREATE TABLE `positions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	`type` text NOT NULL,
	`ticker` text NOT NULL,
	`currency` text NOT NULL,
	`quantity_e8` integer NOT NULL,
	`avg_price_cents` integer NOT NULL,
	`ref_price_cents` integer,
	`ref_date` text,
	`price_mode` text DEFAULT 'auto' NOT NULL,
	`manual_price_cents` integer,
	`booked_cents` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "positions_type" CHECK("positions"."type" IN ('cedear', 'letra', 'cripto', 'otro')),
	CONSTRAINT "positions_price_mode" CHECK("positions"."price_mode" IN ('auto', 'manual')),
	CONSTRAINT "positions_quantity" CHECK("positions"."quantity_e8" > 0),
	CONSTRAINT "positions_prices" CHECK("positions"."avg_price_cents" >= 0 AND ("positions"."ref_price_cents" IS NULL OR "positions"."ref_price_cents" > 0)
      AND ("positions"."manual_price_cents" IS NULL OR "positions"."manual_price_cents" > 0) AND ("positions"."booked_cents" IS NULL OR "positions"."booked_cents" >= 0)),
	CONSTRAINT "positions_manual" CHECK("positions"."price_mode" = 'auto' OR "positions"."manual_price_cents" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `positions_user_idx` ON `positions` (`user_id`);--> statement-breakpoint
CREATE TABLE `prices` (
	`source` text NOT NULL,
	`ticker` text NOT NULL,
	`price_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`source`, `ticker`)
);
