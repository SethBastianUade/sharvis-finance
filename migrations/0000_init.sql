CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`bucket` text,
	`currency` text DEFAULT 'ARS' NOT NULL,
	`closing_day` integer,
	`due_day` integer,
	`pays_from_account_id` integer,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	FOREIGN KEY (`pays_from_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "accounts_card_shape" CHECK(("accounts"."kind" = 'tarjeta' AND "accounts"."bucket" IS NULL AND "accounts"."closing_day" IS NOT NULL AND "accounts"."due_day" IS NOT NULL
            AND "accounts"."pays_from_account_id" IS NOT NULL AND "accounts"."closing_day" BETWEEN 1 AND 31 AND "accounts"."due_day" BETWEEN 1 AND 31)
       OR ("accounts"."kind" <> 'tarjeta' AND "accounts"."bucket" IS NOT NULL AND "accounts"."closing_day" IS NULL AND "accounts"."due_day" IS NULL AND "accounts"."pays_from_account_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_name_unique` ON `accounts` (`name`);--> statement-breakpoint
CREATE TABLE `concepts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`group_id` integer NOT NULL,
	`kind` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `concepts_name_unique` ON `concepts` (`name`);--> statement-breakpoint
CREATE INDEX `concepts_group_idx` ON `concepts` (`group_id`);--> statement-breakpoint
CREATE TABLE `groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`essential` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_name_unique` ON `groups` (`name`);--> statement-breakpoint
CREATE TABLE `inflation` (
	`month` text NOT NULL,
	`kind` text NOT NULL,
	`pct_bp` integer NOT NULL,
	PRIMARY KEY(`month`, `kind`)
);
--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ip` text NOT NULL,
	`success` integer NOT NULL,
	`attempted_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `login_attempts_at_idx` ON `login_attempts` (`attempted_at`);--> statement-breakpoint
CREATE TABLE `movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'real' NOT NULL,
	`date` text NOT NULL,
	`cash_date` text NOT NULL,
	`account_id` integer NOT NULL,
	`to_account_id` integer,
	`concept_id` integer,
	`amount_cents` integer NOT NULL,
	`my_share_cents` integer,
	`currency` text DEFAULT 'ARS' NOT NULL,
	`series_id` integer,
	`series_index` integer,
	`note` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "movements_kind_shape" CHECK(("movements"."kind" = 'transfer' AND "movements"."to_account_id" IS NOT NULL AND "movements"."to_account_id" <> "movements"."account_id" AND "movements"."concept_id" IS NULL)
       OR ("movements"."kind" IN ('gasto', 'ingreso') AND "movements"."to_account_id" IS NULL AND "movements"."concept_id" IS NOT NULL)
       OR ("movements"."kind" = 'ajuste' AND "movements"."to_account_id" IS NULL)),
	CONSTRAINT "movements_amount_sign" CHECK("movements"."kind" = 'ajuste' OR "movements"."amount_cents" > 0),
	CONSTRAINT "movements_share" CHECK(("movements"."kind" = 'gasto' AND "movements"."my_share_cents" IS NOT NULL AND "movements"."my_share_cents" BETWEEN 0 AND "movements"."amount_cents") OR ("movements"."kind" <> 'gasto' AND "movements"."my_share_cents" IS NULL)),
	CONSTRAINT "movements_series_pair" CHECK(("movements"."series_id" IS NULL) = ("movements"."series_index" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `movements_cash_date_idx` ON `movements` (`cash_date`);--> statement-breakpoint
CREATE INDEX `movements_date_idx` ON `movements` (`date`);--> statement-breakpoint
CREATE INDEX `movements_series_idx` ON `movements` (`series_id`);--> statement-breakpoint
CREATE INDEX `movements_concept_idx` ON `movements` (`concept_id`);--> statement-breakpoint
CREATE TABLE `series` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`total` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` text NOT NULL,
	`user_agent` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`salt` text NOT NULL,
	`iterations` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);