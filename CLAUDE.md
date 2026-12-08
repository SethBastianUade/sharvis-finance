# Sharvis Finance

Personal finance web app (multi-tenant). Public repo: never put personal data, credentials or ids here.
Private specifics live in gitignored `.claude/rules/` (local only; may not exist for you).

## Stack and layout
- `src/worker/` Hono API on Cloudflare Workers (free plan), D1 via Drizzle; `routes/`, `auth/`, `db/`.
- `src/web/` Preact + plain CSS frontend (Vite, served as Workers Static Assets from `dist/client`).
- `src/shared/` pure logic shared by worker, web and scripts (money, cards, summary/`balances()`, runway, agenda...).
- `migrations/` hand-written SQL, applied by wrangler. `drizzle.config.ts` exists but see rules below.
- `test/` Vitest, including schema constraints against real SQLite.
- `scripts/` Node scripts (`set-password.ts`, `import-xlsx.ts` with SheetJS, `lib/`).
- `import/` local import config (`mapping.json` is private); `Info movimientos/` private statements. Both gitignored.

## Commands
- `npm run typecheck` / `npm test` / `npm run build:web`
- `npm run db:migrate:local`, `npm run dev` (build + wrangler dev on :8787), `npm run dev:web` (Vite on :5173)
- `npm run set-password -- <email> [--remote --random]` (remote needs `AUTH_PEPPER` in env; never print it)
- `npm run import -- ...` (see `scripts/import-xlsx.ts`)
- Before any commit: typecheck + test + build:web must all pass.

## Deploy model
- Every push to `main` auto-deploys to production via Cloudflare Workers Builds, which also applies D1 migrations remotely.
- So: never push broken code, and never push a migration you have not run locally.
- After pushing, confirm production serves the new `index-*.js` (fetch the site HTML and check the hashed bundle name; bounded retries, a build takes a minute or two).

## Hard-won rules
- D1 limits: at most 100 bound params per query, at most 50 queries per invocation; `db.batch` is the atomic unit. Chunk bulk writes.
- Migrations are hand-written `ADD COLUMN` / backfill. drizzle-kit table rebuilds fail on referenced tables; do not use `db:generate` output as-is.
- Workers free plan has ~10 ms CPU per request: no heavy parsing or loops server-side. Parse files in scripts, not in the Worker.
- Multi-tenant: every query is scoped by the session user, and every id received in a body is ownership-checked.
- Money is integer cents; prices are integers scaled by 10^6.
- Card purchases hit cash on the statement due date (`cash_date`). Card closing is the last Thursday of the month unless a per-statement override exists.
- "Ajustes" (adjustments) never count as income or expenses.
- Transfers between own accounts (including broker placements/rescues) are not income/expenses.
- Language: UI copy is rioplatense Spanish; code and comments are English.
- Commits: Spanish messages, ending with the `Co-Authored-By` line the session gives.

## Production data changes
- Always take a D1 Time Travel bookmark first: `npx wrangler d1 time-travel info DB` (no `--remote` flag).
- Scope every statement by `user_id`; read the API route to replicate exactly what it would store.
- Verify balances with the app's own `balances()` from `src/shared/summary.ts`, never hand-written SQL (a past hand-written query got transfer signs wrong).
- Use the `prod-data-change` skill.

## Agents and skills (local, `.claude/`)
- Agent `coder`: does all code writing and execution in this repo.
- Skills: `prod-data-change` (changing prod data), `import-statement` (importing bank/wallet/card statements).
- A PreToolUse hook (`.claude/hooks/guard-commit.sh`) blocks commits/pushes that stage private files or match private patterns.
