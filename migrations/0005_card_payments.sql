-- Card payments. Until now a card's purchases left the paying account on their due date by themselves; from here on
-- a card is a liability and a statement is paid with an explicit transfer (account → card) linked to it by
-- statement_due_date. ALTER TABLE ADD COLUMN only, so no table rebuild (which D1 refuses for referenced tables).
ALTER TABLE `movements` ADD `statement_due_date` text;--> statement-breakpoint
CREATE INDEX `movements_statement_idx` ON `movements` (`to_account_id`,`statement_due_date`);--> statement-breakpoint
-- History must not move: every statement already due when this shipped (2026-12-05) was counted as paid from the
-- card's paying account under the old rule, so it gets that payment now, for the total of its real rows (what the old
-- rule counted). Idempotent (skips statements that already have a payment) and per user (the card's owner).
-- shortcut: a statement whose real rows net to a refund (total <= 0) gets no payment; there were none when this shipped.
INSERT INTO `movements` (`user_id`, `kind`, `status`, `date`, `cash_date`, `account_id`, `to_account_id`, `amount_cents`, `currency`, `note`, `source`, `statement_due_date`)
SELECT c.`user_id`, 'transfer', 'real', s.due, s.due, c.`pays_from_account_id`, c.`id`, s.total, c.`currency`, 'Pago resumen (histórico)', s.src, s.due
FROM `accounts` c
JOIN (
  SELECT `account_id`, `cash_date` AS due,
    sum(CASE `kind` WHEN 'gasto' THEN `amount_cents` WHEN 'ingreso' THEN -`amount_cents` ELSE 0 END) AS total,
    CASE WHEN max(`source`) = 'import' AND min(`source`) = 'import' THEN 'import' ELSE 'manual' END AS src
  FROM `movements`
  WHERE `status` = 'real' AND `kind` IN ('gasto', 'ingreso') AND `cash_date` <= '2026-12-05'
  GROUP BY `account_id`, `cash_date`
) s ON s.`account_id` = c.`id`
WHERE c.`kind` = 'tarjeta' AND c.`pays_from_account_id` IS NOT NULL AND s.total > 0
  AND NOT EXISTS (SELECT 1 FROM `movements` p WHERE p.`to_account_id` = c.`id` AND p.`statement_due_date` = s.due);
