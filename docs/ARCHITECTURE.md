# How the code is laid out

A short tour for somebody about to read the code. [`SPEC.md`](SPEC.md) is the full account of what it does and why.

## The parts

```mermaid
graph LR
  UP[Stremio, TMDB, IMDb, Gemini] -->|src/sources| JOBS[Jobs, daily and on Sundays]
  JOBS <--> DB[(PostgreSQL with pgvector)]
  JOBS -->|what the database holds, and a date| ENG[Engine, pure]
  ENG -->|ranked rows| JOBS
  DB --> ADDON[Addon]
  ADDON -->|catalog rows| TV[Stremio]
  DB <--> API[API]
  API <--> WEB[Web app]
```

Two processes share one database. `scheduler` runs the jobs: they fetch, rank and store a finished set of rows, a _recommendation run_. `app` serves the addon and the web app, and reads the latest run. So Stremio never waits for a ranking, and the rows are there when TMDB or Gemini is not. One image runs as either, by the command it is given (`src/index.ts`).

## Where things are

| Folder | What it holds |
|---|---|
| `src/sources/` | A client for each outside service, with the Zod schemas that check its replies. Nothing else sees an unchecked reply |
| `src/jobs/` | The jobs, listed in `registry.ts`. `src/schedule.ts` says when each runs |
| `src/engine/` | The ranking: functions that take what the database holds and a date, and return values. It reads no database, clock or network. Every weight and threshold is in `params.ts` |
| `src/db/` | The Drizzle schema, the migrations and the queries |
| `src/addon/` | What Stremio calls: the manifest, the catalogs and the players' events |
| `src/api/` | What the web app calls. `schema/` holds the shape of each request and reply, shared with `web/` |
| `src/auth/` | Accounts, and `access.ts`, which says who may call each route |
| `src/backtest/` | The test of the engine: hide what was watched lately, and see whether the rows would have found it |
| `web/` | The web app: React, Vite, Tailwind and shadcn/ui, in a package of its own |
| `curator/` | The prompts of the weekly curator and of the dossiers, and scripts to run them with Claude Code |
| `learner/` | An optional model service in Python, for experiments. It changes no row |
| `deploy/` | The production compose file, the update script and the guide |
| `fixtures/` | Invented data for the tests and the made-up library |
| `docs/` | The specification, the plan, the research, the design and the tickets |

Tests stand beside what they test, as `*.test.ts`.

## One title, from Stremio to a row

1. `sync` reads the household's library from Stremio and stores what changed.
2. `enrich` asks TMDB for the details, and `ratings` takes the vote from IMDb's file.
3. `expand` adds titles related to those, and `embed` turns each title's text into a vector.
4. `rebuild` reads all of it, and the engine works out each viewer's profile, drops what cannot be shown, scores the rest and fills the rows.
5. Stremio asks `/{token}/catalog/…`, and `src/addon/catalog.ts` answers from the stored run.

An answer in the web app goes into the database at once, and about half an hour after the last one the rows are made again.

`pnpm job <name>` runs any job once. With the [made-up data](../README.md#try-it-with-made-up-data), `pnpm job rebuild` is the one to run: it needs no key and calls no outside service.

## Where to begin

- **A page:** `web/src/pages/<name>.tsx`, its route in `src/api/<area>.ts` and its schema in `src/api/schema/<area>.ts`.
- **Why a title ranks where it does:** `src/engine/score.ts` and `rows.ts`, with [SPEC §6](SPEC.md#6-recommendation-engine). In the web app, _Why this?_ shows the admin every part of a score.
- **A new outside service:** a client in `src/sources/`, a job in `src/jobs/`, and a line under [_What leaves your machine_](../README.md#what-leaves-your-machine).
- **A table:** `src/db/schema/`, and the rules in [`.claude/rules/database.md`](../.claude/rules/database.md).
