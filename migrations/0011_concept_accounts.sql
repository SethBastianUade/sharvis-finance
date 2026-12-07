-- Concepts restricted to some accounts. A new table only, nothing existing is touched.
CREATE TABLE `concept_accounts` (
	`user_id` integer NOT NULL,
	`concept_id` integer NOT NULL,
	`account_id` integer NOT NULL,
	PRIMARY KEY(`concept_id`, `account_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `concept_accounts_user_idx` ON `concept_accounts` (`user_id`);