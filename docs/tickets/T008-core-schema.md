---
id: T008
title: "Core schema: viewers, titles, sources, library, snapshots, job runs"
type: feat
milestone: M1
epic: E3
depends_on: [T003, T005]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §1.3", "SPEC §4.1", "SPEC §4.2", "SPEC §4.4", "SPEC §4.5", "SPEC §10.3", "SPEC §10.8"]
skills: []
---

# T008: Core schema: viewers, titles, sources, library, snapshots, job runs

## Context

The first tables. They are shaped by what S1 and S3 found in the real data, and every M1 job writes to them. The `viewers` table is the one place where configuration becomes rows.

## Scope

**In**

- Drizzle tables in `src/db/schema/`, and one migration:
  - `viewers`: slug (unique), display name, an `active` flag and a position (the viewer's order in configuration). The migration creates it empty.
  - `titles`: keyed by IMDb id, with the TMDB id (unique, nullable until enriched), type (an enum of `movie` and `series`), and the scalar fields of `SPEC §4.1`. An `enriched_at` timestamp marks whether TMDB details are present.
  - `title_sources`: one row per title per source, the source an enum of the six in `SPEC §4.2`, with `first_seen_at` and an optional seed title (the title that led to this one).
  - `library_items`: one row per Stremio item, a foreign key to `titles`, and typed columns for every field `SPEC §1.3` lists. The decoded watched-episode list is not stored here (T018 owns episode data).
  - `library_snapshots`: the same state columns plus `captured_at`; append-only.
  - `job_runs`: job name, started and finished timestamps, outcome (an enum of `running`, `succeeded`, `failed`), an error message, and counts of rows read, written and skipped.
- A database trigger that rejects `UPDATE` and `DELETE` on `library_snapshots`.
- `src/db/viewers.ts`: `ensureViewers(config)`, which makes the table match the configured viewers (`SPEC §4.5`). It inserts a missing viewer, updates the name and position of an existing one, reactivates a viewer who returns, and sets `active = false` on a viewer no longer configured. It never deletes a row. `src/index.ts` calls it at start-up in every mode.
- `src/db/job-run.ts`: `withJobRun(name, fn)`, which opens a `job_runs` row, runs the function, and records the outcome and counts. The job registry from T001 wraps every job in it.
- A Vitest database harness (`src/db/test-db.ts`) that runs migrations against the ticket's local database and truncates between tests.
- `pnpm db:seed:fixtures`: loads `fixtures/stremio/library.json` into `titles` and `library_items`. It does not touch `viewers`.

**Out**

- Genres, keywords and people (T010). Ratings (T015). Embeddings (T017). Episodes (T018). Audiences (T020). Output tables (T011).

## Notes

- Check current Drizzle documentation for enums, triggers in custom migrations and the migration workflow.
- Stremio items whose id is not a `tt` id are skipped by the sync (T003 records the rule), so `library_items.title_id` is never null.
- No migration and no code names a viewer. Tests use Alex and Sam from `config.example.json`, and Alex alone for the one-viewer case.
- A deactivated viewer keeps every row that points at them. Later tickets read active viewers in position order.
- `ensureViewers` needs the table to exist, so the `migrate` job (T013) runs without it.
- `titles` rows are created by the sync before enrichment exists. Every TMDB-derived column is therefore nullable, and `enriched_at` says which rows are complete.

## Acceptance criteria

- [ ] **AC1**: The six tables exist, and `viewers` is filled from configuration at start-up.
  - _Verify (db):_ after `pnpm db:migrate` alone, `\dt` lists the six tables and `select count(*) from viewers` returns `0`. After `pnpm dev` has started once with `config.example.json`, `select slug, active, position from viewers order by position` returns `alex` and `sam`, both active.
- [ ] **AC2**: `ensureViewers` inserts, deactivates and never deletes.
  - _Verify (unit):_ `src/db/viewers.test.ts`: from an empty table, a one-viewer configuration leaves one active row; adding Sam leaves two in configuration order; removing Sam leaves two rows with Sam inactive; restoring Sam reactivates the same row with the same id; a renamed viewer keeps the id; running twice with the same configuration writes nothing.
- [ ] **AC3**: Snapshots are append-only at the database level.
  - _Verify (db):_ inside `BEGIN; … ROLLBACK;`, an `INSERT` into `library_snapshots` succeeds, then `UPDATE` and `DELETE` on that row each raise an error.
- [ ] **AC4**: `withJobRun` records success and failure.
  - _Verify (unit):_ `src/db/job-run.test.ts`: a function that returns counts leaves a `succeeded` row with them; a function that throws leaves a `failed` row with the message, and the error propagates.
- [ ] **AC5**: The fixture seed loads.
  - _Verify (cli):_ `pnpm db:seed:fixtures` exits 0. _Verify (db):_ `select count(*) from library_items` equals the number of `tt` items in the fixture.
- [ ] **AC6**: No `jsonb` or array columns, apart from columns named `raw`.
  - _Verify (db):_ `select table_name, column_name from information_schema.columns where table_schema = 'public' and (data_type in ('jsonb', 'json', 'ARRAY')) and column_name <> 'raw'` returns no rows.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
