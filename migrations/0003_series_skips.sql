-- Stage (e). drizzle-kit output, checked by hand for D1: one CREATE TABLE, nothing rebuilt.
CREATE TABLE `series_skips` (
	`series_id` integer NOT NULL,
	`series_index` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')) NOT NULL,
	PRIMARY KEY(`series_id`, `series_index`),
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade
);
