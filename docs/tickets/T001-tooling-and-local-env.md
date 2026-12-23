---
id: T001
title: Tooling, scripts, env validation, local Postgres and Dockerfile
type: build
milestone: M0
epic: E1
depends_on: []
serial: [schedule]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §10.1", "SPEC §10.2", "SPEC §10.4", "SPEC §10.7", "SPEC §10.8"]
skills: ["zod4"]
---

# T001: Tooling, scripts, env validation, local Postgres and Dockerfile

## Context

The repository holds only documents. This ticket makes it a TypeScript project that builds, lints, tests and runs in a container, so every later ticket starts from working gates. It also sets up the two inputs every instance has: secrets from the environment and the household's configuration file.

## Scope

**In**

- `package.json` with pnpm, exact pinned versions, and the scripts `dev`, `build`, `lint`, `typecheck`, `test`, `job`, `db:generate`, `db:migrate`.
- TypeScript strict config; ESLint, including a rule that fails when a file under `src/engine/` imports from `src/db`, `src/sources`, `src/jobs`, `src/addon`, `src/admin` or `hono`.
- Vitest with one passing placeholder test under `src/engine/`.
- `src/env.ts`: a Zod schema for `DATABASE_URL`, `ADDON_TOKEN` (64 hex characters) and `PORT`; later tickets extend it. `.env.example` lists every variable with a dummy value.
- `src/config.ts`: the Zod schema for the household configuration of `SPEC §10.8`, and `loadConfig()`, which reads `./config.json` or the file named by `CONFIG_PATH`. At least one viewer; slugs are unique; `timezone` must be a valid IANA zone. Only `viewers` and `region` are required.
- `config.example.json`, committed: the example in `SPEC §10.8`, with the viewers Alex and Sam.
- `src/index.ts`: an entry point with three modes. Each validates the environment and the configuration before doing anything else.
  - `serve`: a Hono app answering `GET /health` with `{ "status": "ok" }`.
  - `job <name>`: looks the name up in a registry, runs it, and exits non-zero on failure or an unknown name.
  - `schedule`: a stub. It loads the job table from `src/schedule.ts`, which is empty, logs the configured timezone and the number of entries, and stays running until stopped.
- `src/db/index.ts`: the Drizzle client; `drizzle.config.ts`; an empty first migration that runs `CREATE EXTENSION IF NOT EXISTS vector`.
- `compose.yaml` for local development: `pgvector/pgvector:pg19`, user and password `stralgo`, port 5432.
- `Dockerfile`: multi-stage, non-root user, default command `serve`, port 8080.
- The existing root `.gitignore` extended with whatever the tooling produces (coverage output, build caches). Its current entries stay: `node_modules`, `dist`, `.env`, `.private/`, `.verification/`, `config.json`, `deploy/local/`.

**Out**

- Any table (T008). CI (T002). The deployment compose file, the contents of the schedule and the scheduling library (T013).

## Notes

- Pin the current LTS Node and current stable Hono, Drizzle, drizzle-kit, Zod 4 and Vitest. Check each with Context7 before writing config; record the versions in `SPEC §10.1`.
- Choose a default for every optional configuration field and list the defaults in `SPEC §10.8`. Defaults are neutral: `timezone` is `UTC`, `releaseRegions` is the region alone, the curator is off. The addon id, addon name and row names default to the values in `SPEC §8.2` and `§2.3`.
- Nothing reads `config.json` at import time. Tests build configuration objects through the schema, so the suite passes with no `config.json` present.
- `CONFIG_PATH` exists so a worktree can hold a second file with one viewer (`INSTRUCTIONS §3`).

## Acceptance criteria

- [ ] **AC1**: The health route answers in `serve` mode.
  - _Verify (api):_ `pnpm dev` then `curl -i http://localhost:5001/health` returns `200` and `{"status":"ok"}`.
- [ ] **AC2**: An unknown job fails; the mode exists.
  - _Verify (cli):_ `pnpm job nope` exits non-zero and names the unknown job.
- [ ] **AC3**: A missing or malformed variable stops start-up with a readable message.
  - _Verify (cli):_ `ADDON_TOKEN=short pnpm dev` exits non-zero and names `ADDON_TOKEN`. With a valid `.env` it starts.
- [ ] **AC4**: A malformed configuration stops start-up and names the field.
  - _Verify (cli):_ with `CONFIG_PATH` pointing at a copy of the example whose `viewers` is `[]`, `pnpm dev` exits non-zero and names `viewers`; with `region` removed it names `region`. With `config.example.json` it starts.
  - _Verify (unit):_ `src/config.test.ts` parses `config.example.json` and a one-viewer file holding only `viewers` and `region`, and rejects an empty viewer list, a duplicate slug and an invalid timezone.
- [ ] **AC5**: The local database has pgvector after migrating.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "select extname from pg_extension where extname = 'vector'"` returns one row.
- [ ] **AC6**: The engine import rule works.
  - _Verify (cli):_ add `import "../db"` to a scratch file under `src/engine/`; `pnpm lint` fails naming the rule. Remove the file; `pnpm lint` passes.
- [ ] **AC7**: The image builds, serves, and runs the empty schedule.
  - _Verify (cli):_ `docker build -t stralgo:t001 .` succeeds; `docker run --rm -e … -v "$PWD/config.example.json:/app/config.json:ro" -p 8080:8080 stralgo:t001` answers `/health`; the same image run with the command `schedule` logs the timezone and zero entries, stays up, and exits 0 on `docker stop`; `docker run --rm stralgo:t001 whoami` is not `root`.
- [ ] **AC8**: Private files stay ignored.
  - _Verify (code):_ `git check-ignore .env config.json .private/x .verification/x deploy/local/x` prints all five paths; `git ls-files config.example.json .env.example` prints both.
- [ ] **AC9**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
