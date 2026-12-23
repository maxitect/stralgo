---
id: T009
title: "`sync` job: Stremio library and append-only snapshots"
type: feat
milestone: M1
epic: E3
depends_on: [T008]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §4.4", "SPEC §10.4", "SPEC §10.5"]
skills: []
---

# T009: `sync` job: Stremio library and append-only snapshots

## Context

The sync is how the knowledge base learns what was watched. It runs daily, and its first run imports the whole history, removed items included.

## Scope

**In**

- `src/jobs/sync.ts`, registered as `sync`:
  1. fetch the library with `fetchLibrary` (T003);
  2. skip items whose id is not a `tt` id, counting them;
  3. upsert a `titles` row (IMDb id, type, name) and a `title_sources` row with source `library` for each new title;
  4. compare each item's state with its `library_items` row; where any tracked field differs, or the row is new, append a `library_snapshots` row and update `library_items`;
  5. record counts through `withJobRun`: fetched items as read, new and changed items as written, non-`tt` items as skipped. Log the new titles and unchanged items.
- A pure function `diffLibraryItem(previous, next)` in `src/jobs/` deciding whether a snapshot is due, with unit tests. `_mtime` alone changing does not count as a change.
- A guard: if the fetch returns fewer than half the items already in `library_items`, the job fails without writing. An empty or truncated response must not look like a mass deletion.
- `STREMIO_AUTH_KEY` becomes required for this job; a missing key fails with a clear message.

**Out**

- TMDB details (T010). Deriving engagement (T019). Scheduling (T013).

## Notes

- All writes for one run happen in a single transaction.
- A sync never overwrites `titles.type` on an enriched title (`SPEC §4.1`).
- The job never calls `datastorePut` and never writes to the Stremio account.
- An item that disappears from the upstream response is left untouched in `library_items`. Stremio soft-deletes, so this should not happen; count and log it if it does.
- Tests inject the fetch function and use `fixtures/stremio/library.json` plus a second fixture representing the next day (two changed items, one new, the rest identical).

## Acceptance criteria

- [ ] **AC1**: The first run imports every `tt` item, removed ones included.
  - _Verify (unit):_ `src/jobs/sync.test.ts`, first-run case: `library_items` and `library_snapshots` each hold one row per `tt` item in the fixture, and removed items are present.
- [ ] **AC2**: A second run with no change writes nothing.
  - _Verify (unit):_ the idempotency case: row counts in `titles`, `library_items` and `library_snapshots` are identical before and after, and the `job_runs` row reports zero written.
- [ ] **AC3**: A changed item appends exactly one snapshot and keeps the old one.
  - _Verify (unit):_ the next-day case: two changed items gain one snapshot each, the new item gains one, and every earlier snapshot row is unchanged.
- [ ] **AC4**: A truncated response writes nothing.
  - _Verify (unit):_ a fetch returning 10% of the items leaves all three tables unchanged and a `failed` `job_runs` row.
- [ ] **AC5**: The job runs against the real account.
  - _Verify (cli):_ `pnpm job sync` with the real key exits 0. _Verify (db):_ `select count(*), count(*) filter (where removed) from library_items` returns at least the total and the removed count the S1 capture reported (T003). Running it again reports zero changed. The report gives the two counts and no title.
- [ ] **AC6**: The key never reaches the logs.
  - _Verify (cli):_ `pnpm job sync 2>&1 | grep -c "$STREMIO_AUTH_KEY"` prints `0`.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
