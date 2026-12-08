# src/worker - the API and cron jobs

One job: serve the Hono API on Cloudflare Workers (free plan) over D1 via Drizzle.

## Inputs
- Working: `index.ts` (mounts routes, session guard, cron `scheduled`), `routes/*.ts`, `auth/`, `db/schema.ts`, `env.ts`, `http.ts`
- Background jobs: `fx.ts`, `inflation.ts`, `prices.ts`, `cards.ts`; schedule in `wrangler.jsonc` (`triggers.crons`)
- Reference: `../shared/CONTEXT.md` (logic lives there, not here); `../../migrations/CONTEXT.md` (schema changes)

## Process
1. Every query is scoped by the session user (`userId` from the session); never read or write rows without it.
2. Every id received in a body (account, concept, group...) is ownership-checked against the session user before use (see the ref checks in `routes/movements.ts`).
3. D1 limits: at most 100 bound params per query, at most 50 queries per invocation; chunk bulk writes. `db.batch` is the atomic unit.
4. About 10 ms CPU per request on the free plan: no heavy parsing or loops. Parse files in `scripts/`, never here.
5. Cron jobs refresh inflation, the price cache and FX-derived movements; a failure must keep the previous data (catch and log).
6. Business rules (money, cards, balances) are imported from `../shared/`, never re-implemented.

## Outputs
- JSON under `/api/*`; the only public routes are login, logout and health.

## Check
`npm run typecheck && npm test` (cross-tenant behavior is covered by `test/tenancy.test.ts`; schema constraints by `test/schema.test.ts`); new routes get a tenancy test case.
