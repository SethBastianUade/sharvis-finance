-- Cards close on a weekday near a target day (the Thursday nearest the 30th) and are due N days later.
-- Hand-written instead of drizzle-kit's output: it rebuilds `accounts` to change the CHECK, and with D1's
-- always-on foreign keys, dropping a table that movements point to fails. RENAME COLUMN keeps the table and
-- SQLite rewrites the CHECK to the new column name; the snapshot in meta/ still matches schema.ts.
CREATE TABLE `card_statements` (
	`account_id` integer NOT NULL,
	`month` text NOT NULL,
	`closing_date` text NOT NULL,
	`due_date` text NOT NULL,
	PRIMARY KEY(`account_id`, `month`),
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "card_statements_order" CHECK("card_statements"."due_date" > "card_statements"."closing_date")
);
--> statement-breakpoint
ALTER TABLE `accounts` RENAME COLUMN `due_day` TO `due_offset_days`;--> statement-breakpoint
ALTER TABLE `accounts` ADD `closing_weekday` integer;--> statement-breakpoint
UPDATE `accounts` SET `closing_day` = 30, `closing_weekday` = 4, `due_offset_days` = 8 WHERE `kind` = 'tarjeta';
