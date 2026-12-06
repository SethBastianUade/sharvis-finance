-- "Nominal | Pesos de hoy": how each user sees amounts. drizzle-kit wanted to rebuild user_settings for the new CHECK;
-- ADD COLUMN with a constant default and a column CHECK is enough in SQLite and never touches existing rows (they
-- read 'nominal'), so no rebuild. The snapshot in meta/ keeps the table-level check that schema.ts declares.
ALTER TABLE `user_settings` ADD `amounts_view` text DEFAULT 'nominal' NOT NULL CONSTRAINT "user_settings_amounts_view" CHECK(`amounts_view` IN ('nominal', 'real'));
