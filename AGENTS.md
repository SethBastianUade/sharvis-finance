# Sharvis Finance

Personal finance web app (multi-tenant) on Cloudflare Workers + D1. Public repo: never put personal data, credentials or ids here. Private specifics live in local, gitignored `.claude/rules/` (may not exist for you).

Language: UI copy is rioplatense Spanish; code and comments are English. Commits: Spanish messages ending with the `Co-Authored-By` line the session gives.

## Where things live

| Folder | What it holds |
|---|---|
| `src/worker/` | Hono API (routes, auth, D1 via Drizzle), cron jobs. Contract: [CONTEXT.md](src/worker/CONTEXT.md) |
| `src/shared/` | pure logic shared by worker, web and scripts (money, cards, balances). Contract: [CONTEXT.md](src/shared/CONTEXT.md) |
| `src/web/` | Preact + plain CSS frontend (Vite, served as static assets from `dist/client`) |
| `migrations/` | hand-written D1 SQL. Contract: [CONTEXT.md](migrations/CONTEXT.md) |
| `test/` | Vitest, including schema constraints against real SQLite |
| `scripts/` | Node scripts: `set-password.ts`, `import-xlsx.ts`, `lib/` |
| `import/`, `Info movimientos/` | private, gitignored, local only |

Invariant broken on purpose: code folders are not numbered or stage-structured, because Vite, Wrangler and Drizzle dictate the layout. Contracts are `CONTEXT.md` per folder instead.

## Where to go for task X

| Task | Go to |
|---|---|
| change API behavior, queries, cron | `src/worker/CONTEXT.md` |
| change money, card, balance or summary logic | `src/shared/CONTEXT.md` |
| change the DB schema | `migrations/CONTEXT.md` (then `src/worker/db/schema.ts`) |
| change production data (fix, insert, adjust) | local `prod-data-change` skill, backed by the gitignored statement workspace (owner-only) |
| import a bank/wallet/card statement | local `import-statement` skill (same workspace) |
| privacy / what never to commit | local `.claude/rules/private-data.md` |

## Commands
- `npm run typecheck` / `npm test` / `npm run build:web`: all three must pass before any commit.
- `npm run db:migrate:local`, `npm run dev` (build + wrangler dev on :8787), `npm run dev:web` (Vite on :5173).
- `npm run set-password -- <email> [--remote --random]` (remote needs `AUTH_PEPPER` in env; never print it).
- `npm run import -- ...` (see `scripts/import-xlsx.ts`).

## Deploy
Every push to `main` deploys production via Cloudflare Workers Builds, which also applies D1 migrations remotely. Never push broken code or an untested migration. After pushing, fetch the site HTML and confirm the new hashed `index-*.js` is served (bounded retries; a build takes a minute or two).

## Local tooling
Agent `coder` (`.claude/agents/`) does code writing and execution. A PreToolUse hook (`.claude/hooks/guard-commit.sh`) blocks commits and pushes that stage private files or match private patterns.
