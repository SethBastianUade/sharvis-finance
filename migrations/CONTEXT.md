# migrations - hand-written D1 schema changes

One job: evolve the D1 schema in numbered SQL files, in order.

## Inputs
- Working: `NNNN_name.sql` files (next number = highest + 1), `meta/` (drizzle journal)
- Reference: `../src/worker/db/schema.ts` (keep in sync by hand), `../wrangler.jsonc` (`migrations_dir`)

## Process
1. Write plain `ALTER TABLE ... ADD COLUMN` plus backfill `UPDATE`s by hand. Do not use `npm run db:generate` output as-is: drizzle-kit table rebuilds fail on D1 for tables other tables reference.
2. Update `schema.ts` to match, and the tests that depend on the schema.
3. Apply locally first: `npm run db:migrate:local`, then run the tests.
4. Never edit a migration that was already pushed; add a new one.

## Outputs
- One new numbered `.sql` file (plus `schema.ts` changes). It is applied to production automatically on deploy, so a push is the production migration.

## Check
`npm run db:migrate:local && npm run typecheck && npm test` must pass before pushing; never push a migration that was not applied locally and tested.
