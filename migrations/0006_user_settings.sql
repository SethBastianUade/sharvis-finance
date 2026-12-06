CREATE TABLE `user_settings` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`inflation_adjust` text DEFAULT 'none' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_settings_inflation_adjust" CHECK("user_settings"."inflation_adjust" IN ('none', 'gastos', 'ingresos', 'ambos'))
);
