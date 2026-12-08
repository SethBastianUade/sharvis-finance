-- Card purchases made in dollars: the USD amount and the official rate used, next to the peso amount_cents (which
-- every calculation keeps using). Plain ADD COLUMN, no rebuild (D1 cannot rebuild a table others reference).
ALTER TABLE `movements` ADD `orig_currency` text;--> statement-breakpoint
ALTER TABLE `movements` ADD `orig_amount_cents` integer;--> statement-breakpoint
ALTER TABLE `movements` ADD `fx_rate_e6` integer;
