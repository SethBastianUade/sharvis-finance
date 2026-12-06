-- Prices with 6 decimals: every price column becomes an integer scaled by 1e6 per unit (letras: per 100 VN), so a
-- letra at 107,825 or USDT at 0,9992 is exact. Hand-written instead of drizzle-kit's rebuild: RENAME COLUMN keeps
-- the data, NOT NULL and the CHECK constraints (SQLite rewrites them to the new names) and never copies the table,
-- then one UPDATE per table scales the old cents by 10^4. booked_cents stays in cents. The snapshot in meta/
-- matches schema.ts.
ALTER TABLE `positions` RENAME COLUMN `avg_price_cents` TO `avg_price_e6`;--> statement-breakpoint
ALTER TABLE `positions` RENAME COLUMN `ref_price_cents` TO `ref_price_e6`;--> statement-breakpoint
ALTER TABLE `positions` RENAME COLUMN `manual_price_cents` TO `manual_price_e6`;--> statement-breakpoint
ALTER TABLE `prices` RENAME COLUMN `price_cents` TO `price_e6`;--> statement-breakpoint
UPDATE `positions` SET `avg_price_e6` = `avg_price_e6` * 10000, `ref_price_e6` = `ref_price_e6` * 10000, `manual_price_e6` = `manual_price_e6` * 10000;--> statement-breakpoint
UPDATE `prices` SET `price_e6` = `price_e6` * 10000;
