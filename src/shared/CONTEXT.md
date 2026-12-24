# src/shared - pure logic shared by worker, web and scripts

One job: hold the money, card and balance rules once, with no I/O.

## Inputs
- Working: `money.ts`, `cards.ts`, `summary.ts` (`effects()`, `balances()`, summaries, projection), `movements.ts`, `agenda.ts`, `runway.ts`, `investments.ts`, `fx.ts`, `inflation.ts`, `dates.ts`
- Callers: `../worker/`, `../web/`, `../../scripts/`, `../../test/`

## Process
1. Pure functions only: no DB, fetch, clock or environment access; dates and "today" come in as arguments.
2. Money is integer cents; prices and FX rates are integers scaled by 10^6 (`*_e6`). No floats in stored or summed amounts.
3. `effects()` and `balances()` in `summary.ts` are the single source for account balances. Never hand-write balance SQL or recompute elsewhere.
4. Card purchases hit cash on the statement due date (`cash_date`). Closing follows the card rule (fixed day, a weekday nearest the 7th or 20th, or the last such weekday of the month) unless a per-statement override exists (`cards.ts`, `statementDates`). A rule change only goes forward (`ruleChangeFrom`): earlier statements are frozen as overrides.
5. Kind `ajuste` carries its own sign and is excluded from income, expenses (Consumiste/Pagás) and monthly results. Transfers between own accounts (card payments, broker placements/rescues) are never income or expenses.

## Outputs
- Typed functions imported by worker, web and scripts. A signature change means updating all three.

## Check
`npm run typecheck && npm test` (`test/summary.test.ts`, `domain.test.ts`, `card-statements.test.ts`, `runway.test.ts` pin these rules); a rule change comes with a test change.
