-- Multi-tenant: every user-owned row gets its owner (user_id). Hand-written instead of drizzle-kit's output:
-- SQLite cannot ADD COLUMN ... NOT NULL REFERENCES (a new foreign-key column must default to NULL), and rebuilding
-- these tables to add the constraint fails on D1 because movements and others point to them. So: add the column
-- nullable, backfill every existing row to the first user (the owner, the only user when this ran in production),
-- and enforce "never NULL" with triggers, which SQLite does allow after the fact. schema.ts declares the column
-- notNull, so the app must set it on every insert; the snapshot in meta/ matches schema.ts.
DROP INDEX `accounts_name_unique`;--> statement-breakpoint
DROP INDEX `concepts_name_unique`;--> statement-breakpoint
DROP INDEX `groups_name_unique`;--> statement-breakpoint
DROP INDEX `movements_cash_date_idx`;--> statement-breakpoint
DROP INDEX `movements_date_idx`;--> statement-breakpoint
ALTER TABLE `accounts` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `groups` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `concepts` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `series` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `movements` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `card_statements` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `series_skips` ADD `user_id` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `login_attempts` ADD `email` text;--> statement-breakpoint
UPDATE `accounts` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `groups` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `concepts` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `series` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `movements` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `card_statements` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
UPDATE `series_skips` SET `user_id` = (SELECT min(`id`) FROM `users`) WHERE `user_id` IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_user_name_unique` ON `accounts` (`user_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `groups_user_name_unique` ON `groups` (`user_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `concepts_user_name_unique` ON `concepts` (`user_id`,`name`);--> statement-breakpoint
CREATE INDEX `movements_user_cash_date_idx` ON `movements` (`user_id`,`cash_date`);--> statement-breakpoint
CREATE INDEX `movements_user_date_idx` ON `movements` (`user_id`,`date`);--> statement-breakpoint
CREATE TRIGGER `accounts_user_ins` BEFORE INSERT ON `accounts` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `accounts_user_upd` BEFORE UPDATE OF `user_id` ON `accounts` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `groups_user_ins` BEFORE INSERT ON `groups` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `groups_user_upd` BEFORE UPDATE OF `user_id` ON `groups` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `concepts_user_ins` BEFORE INSERT ON `concepts` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `concepts_user_upd` BEFORE UPDATE OF `user_id` ON `concepts` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `series_user_ins` BEFORE INSERT ON `series` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `series_user_upd` BEFORE UPDATE OF `user_id` ON `series` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `movements_user_ins` BEFORE INSERT ON `movements` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `movements_user_upd` BEFORE UPDATE OF `user_id` ON `movements` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `card_statements_user_ins` BEFORE INSERT ON `card_statements` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `card_statements_user_upd` BEFORE UPDATE OF `user_id` ON `card_statements` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `series_skips_user_ins` BEFORE INSERT ON `series_skips` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;--> statement-breakpoint
CREATE TRIGGER `series_skips_user_upd` BEFORE UPDATE OF `user_id` ON `series_skips` WHEN NEW.user_id IS NULL BEGIN SELECT RAISE(ABORT, 'user_id required'); END;
