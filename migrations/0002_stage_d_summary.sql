-- Stage (d). drizzle-kit output, checked by hand for D1: only CREATE TABLE and ADD COLUMN, no table rebuild.
-- ADD COLUMN ... NOT NULL is allowed because each one has a constant DEFAULT.
CREATE TABLE `app_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `concepts` ADD `applies_next_month` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `inflation` ADD `source` text DEFAULT 'bcra' NOT NULL;--> statement-breakpoint
ALTER TABLE `inflation` ADD `updated_at` text;