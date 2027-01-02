# CLAUDE.md

Guidance for Claude Code in this repository.

## Project Overview

stralgo is an open-source, self-hosted recommendation engine for a household's Stremio account. It learns each configured viewer's taste from the watch history, ranks a catalogue of films and series for each of them and for all of them together, and serves the result as rows on the Stremio home board through a catalog addon. A weekly AI curator adds new titles.

- `docs/SPEC.md` is the source of truth for **what** we build: the signal model, the engine, the curator, the addon and the data model. Read the relevant section before starting work.
- `docs/PLAN.md` covers **how and in what order**: milestones, definition of done and risks.
- `docs/tickets/` holds the tickets and the execution protocol.
- `.private/` (git-ignored) holds the maintainer's account research, real captures and server notes (`.private/infra/`).
- If the code needs to diverge from the spec, update the spec in the same PR.

## Tech Stack

- **Runtime:** Node.js LTS, TypeScript (strict), pnpm
- **HTTP:** Hono
- **Front end:** React 19, Vite, Tailwind 4 and shadcn/ui in `web/`, its own pnpm package. Every page is one of its pages
- **Database:** PostgreSQL 19 with pgvector. Docker locally and in production. Drizzle ORM with drizzle-kit
- **Validation:** Zod 4
- **Testing:** Vitest
- **The learner service:** Python 3.13 and uv in `learner/`, for the backtest alone (SPEC §10.1). ruff and pytest
- **Hosting:** a Docker Compose project (`app`, `scheduler`, `db`) behind any HTTPS reverse proxy or tunnel

Exact versions are pinned in `package.json`. Look up current documentation (Context7) before using a library API; do not rely on memory.

## Commands

```bash
pnpm dev              # Addon and pages on localhost, the front end rebuilt as it changes (reload the page)
pnpm build            # Compile the server, then the front end into dist/web/
pnpm lint             # ESLint
pnpm typecheck        # tsc --noEmit
pnpm test             # Vitest: the whole suite, on up to five workers, each with its own database
pnpm job <name>       # Run one job once (sync, enrich, ratings, expand, embed, attribute, rebuild, …)
pnpm backtest         # Engine against the baselines (SPEC §9.2)
pnpm learner          # The model service on 127.0.0.1:8000 (SPEC §10.1). Needs uv, and no other part needs it
pnpm learner:test     # Its tests, which fetch no weights
pnpm learner:lint     # ruff, over learner/

docker compose up -d  # Local Postgres 19 with pgvector
pnpm db:generate      # drizzle-kit generate (schema → migration)
pnpm db:migrate       # Apply migrations
```

Scripts are added by the tickets that need them. If one is missing, add it to `package.json` as part of that ticket.

**What runs where.** The local gates (`pnpm build`, `typecheck`, `lint`, `test`) run everything, always. CI runs the essentials, types, lint and build of what changed; with the label `full-ci` it runs the tests too (`docs/tickets/INSTRUCTIONS.md` §2.2). The check to read is `ci`.

A test sees nothing of the shell, `.env` (but for `DATABASE_URL`) or `config.json`, and runs beside others: it names its own configuration (`vi.stubEnv('CONFIG_PATH', …)`), writes files only under a `mkdtemp` directory, takes port 0, and keeps to its worker's database (`useTestDb`).

- After any schema change: `pnpm db:generate`, then `pnpm db:migrate`, then `pnpm test`.
- After any change under `src/engine/`: `pnpm test`, then `pnpm backtest`.

## Architecture rules

- **A learner's values reach the engine as a map,** as taste does. The engine never calls the learner service: the backtest asks it through a cache (`src/backtest/learner-cache.ts`).
- **The engine is pure.** `src/engine/` imports nothing from `src/db/`, `src/sources/`, `src/jobs/`, `src/addon/`, `src/api/`, `src/auth/` or Hono, except row types from `src/db/` through `import type`. Functions take rows and a date and return values. The current date is always a parameter, never `new Date()` inside the engine.
- **Parameters are data.** Every tunable lives in `src/engine/params.ts` and is listed in `docs/SPEC.md`. Never inline a threshold or weight.
- **Jobs write, the addon reads.** Request handlers read the latest recommendation run. They never call Stremio, TMDB, IMDb, an embedding API or the engine. The only writes on a request path are impressions from the catalog route and the players' events (both non-fatal), a member's own actions (their answers, and putting a title in the household's row or taking it out), and admin actions. There are four exceptions (SPEC §8.3): connecting Trakt, whose routes under `/api/outside/:viewer/trakt`, with `/api/outside/trakt/return`, ask Trakt for a code, or trade what Trakt sent back for tokens, and read who signed in; connecting Stremio, whose routes under `/api/stremio` ask Stremio for the code and read the library before the key is stored; the search by description, which calls the embedding API and keeps the words for a day; and the TVs, whose routes under `/api/tv` call a paired TV or one being paired.
- **Parse at the boundary.** Each client in `src/sources/` exports Zod schemas and returns parsed values. Nothing outside `src/sources/` sees an unparsed upstream response.
- **Append-only history.** Never update or delete rows in `library_snapshots`, `impressions`, `curator_runs`, `curator_picks`, `curator_pick_sources`, `curator_traces` and its three child tables, or `taste_dossiers`. The one exception: the rows of a household that leaves, in the transaction that removes it (SPEC §10.3).
- **Idempotent jobs.** Running a job twice with no upstream change writes nothing. A failed job leaves the previous data in place and records the failure in `job_runs`.

## The front end

The design is in `docs/design/` (guide, tokens, mock-ups). Where a new page goes:

| What | Where |
|---|---|
| Schema of a request or reply | `src/api/schema/<area>.ts`. Imports Zod and pure modules only |
| API route | `src/api/<area>.ts`, mounted in `src/api/index.ts` under `/api`. It parses the request with the schema and writes the reply as `satisfies z.infer<typeof …>` |
| Page address | `src/api/pages.ts`: every address answers with the same shell |
| Who may call either | a rule in `src/auth/access.ts` and a line in `src/auth/access.test.ts`, or it answers 404. A segment named `:viewer` is what a `viewer` rule checks |
| Page | `web/src/pages/<name>.tsx`, named in `web/src/app.tsx`. A link to another page is a plain `<a>`: every navigation is a page load |
| Components | `web/src/components/`; shadcn/ui's in `components/ui/`, added with `pnpm dlx shadcn@<version> add <component> -c web` (then pin the versions and keep imports of `cn` from `@/lib/utils`) |
| Reading and writing | `useLoad` (`web/src/lib/use-load.ts`) and `postJson` (`web/src/lib/api.ts`). Answering one card at a time: `web/src/deck/` |
| Types | `import type` from `@schema/<area>` and `z.infer`. Lint refuses a value import from `src/`, but for `src/auth/limits.ts` |
| Tests | the route beside it in `src/api/*.test.ts`, with `signedInApp`; logic that needs no DOM beside it in `web/src/**/*.test.ts` |

- `web/src/pages/more.tsx` links every page that has no tab, and `UNDER_MORE` in `web/src/lib/tabs.ts` marks _More_ as current on them.
- `src/api/index.ts`, `src/api/pages.ts`, `src/auth/access.ts` and `web/src/app.tsx` take a line or two per page. When two branches meet there, keep both.
- The content security policy (`src/api/shell.ts`) allows no inline script or style and no other host but the posters'. A poster carries `referrerPolicy="no-referrer"`.
- The TMDB and IMDb notices, with TMDB's logo, stand on _About_ alone, linked from _More_ (SPEC §10.9).
- Browser storage holds answers not yet saved and whose pages the admin is on. Never a session or the token.

## Type & Schema System

Use the shallowest layer that exists. Never retype what can be derived.

1. **Drizzle tables** (`src/db/schema/*.ts`) are the source of truth for row shapes: `typeof table.$inferSelect` / `$inferInsert`.
2. **Zod schemas** in `src/sources/` and `curator/` are the source of truth for upstream shapes: `z.infer<typeof schema>`.
3. **Engine input types** are picked from layers 1 and 2. The engine does not define its own copy of a row.
4. **Custom types** are a last resort. Ask before adding a standalone type.

Never use `any`. Use the `/zod4` skill for Zod syntax.

## Database

The rules for every schema change are in `.claude/rules/database.md`.

- 3NF is the default. A denormalised copy is allowed only where it is practical and the database keeps it right; `docs/SPEC.md` §10.3 lists each one.
- Never edit a merged migration.
- A household's data is read through `householdDb`, handed down as `db`, and inside a transaction as `tx`. `getDb()` is for shared tables.
- A film's date at home is read through `homeRelease`, never from `titles.home_release_date`.
- Vectors: one `title_embeddings` row per title per model. Never compare vectors from different models.

## Generic by construction

The repository is public. One instance serves one household. Several are an option that `SEVERAL_HOUSEHOLDS` turns on, in any country (SPEC §8.3, §10.3, D83, D89; T143 to T145, T149, T150, T151). Code is written for several all the same, and no household's particulars ever enter it.

- The first household's viewers, region, language, timezone, addon id and row names start as `config.json` has them, read through `src/config.ts`; what the admin saves in the app wins, through `src/db/settings.ts`. Never hard-code a viewer slug or name, a region, a hostname or a row title.
- Code handles one to N viewers. Never branch on a viewer's identity or assume exactly two. Test viewer logic with one viewer and with two.
- Fixtures, examples, tests and documents use the invented viewers Alex and Sam and synthetic histories.
- Host-specific deployment settings go in `deploy/local/` (git-ignored). The committed `deploy/` works on any Docker host.

## Privacy and secrets

- A watch history is personal data. Real captures from the account go in `.private/` (git-ignored). Committed fixtures are synthetic.
- Secrets come from the environment through `src/env.ts`. The exceptions are the key of the Stremio account connected in the app, the tokens of connected Trakt accounts and the keys of the paired TVs, stored encrypted (SPEC §10.5). Never log `STREMIO_AUTH_KEY`, `ADDON_TOKEN` or `AUTH_SECRET`; strip the token from request logs.
- The token opens the addon only. Every page and write needs a session, and `src/auth/access.ts` says who may call each route: a new one is added there and to the table of `src/auth/access.test.ts`. Never write password hashing or session handling by hand.
- Never read, store or log the URLs of other installed Stremio addons. Some contain a debrid API key.
- Never commit `.env`, `config.json`, `deploy/local/`, `.private/` or a database dump.

## Production host

- Implementers do not SSH to the production host. Deployment steps are carried out by the orchestrator after the user approves, or by the user.
- The host's conventions and commands are in the server docs (`.private/infra/`, git-ignored). Read them before any deploy.
- Any change to the host is written into the server docs in the same ticket.
- Nothing about the host is written into a committed file, a ticket, a report or a commit message: no name, address, topology, installed software, schedule or account. Say "the production host" and "see the server docs".

## Code Style

- Self-documenting code, minimal comments. A formula from the spec gets a one-line reference (`// SPEC §6.5`), not an explanation.
- No abstraction until a second implementation exists.
- Scope changes to the ticket. Do not modify working code outside it.
