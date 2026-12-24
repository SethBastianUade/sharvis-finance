-- Until now closing_day was ignored when closing_weekday was set, so a row could hold 7 or 20 by accident (Ajustes kept
-- the day when switching from a fixed one). Those values now mean "the weekday nearest to that day": reset them to
-- 30, the "last weekday of the month" these cards already follow.
UPDATE `accounts` SET `closing_day` = 30 WHERE `closing_weekday` IS NOT NULL AND `closing_day` <> 30;
