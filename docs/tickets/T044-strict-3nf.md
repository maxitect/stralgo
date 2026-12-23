---
id: T044
title: 3NF schema, with redundancy guarded by the database
type: refactor
milestone: M2
epic: E5
depends_on: [T018, T020, T043]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §4.4", "SPEC §4.5", "SPEC §5.4", "SPEC §10.3", "SPEC §10.4"]
skills: []
---

# T044: 3NF schema, with redundancy guarded by the database

## Context

The rule so far was "normalised tables", with nothing on how far or who enforces it. A review of the 21 tables found four places that break third normal form. The audience table is the urgent one: T021 writes the household's labels to it, and it is still empty. This ticket fixes the four and writes the rule down.

## Scope

**In**

- **Audiences.** `source`, `confidence` and `decided_at` depend on the title alone, and repeat on every viewer's row. Split the table:
  - `title_audiences`: one row per title (primary key), with `source`, `confidence` (nullable, a `CHECK` for 0 to 1) and `decided_at`;
  - `title_audience_viewers`: title and viewer (primary key), with a foreign key to `title_audiences` that cascades on delete and one to `viewers` that does not.
  - The database rejects, at commit, an audience with no viewer.
  - `src/db/audiences.ts` keeps its exported functions and behaviour (T020), the lock that protects a manual audience included.
- **Library items.** `library_items` repeats the latest `library_snapshots` row of each title. It becomes a view over `library_snapshots`, with the same name and columns, so that readers do not change. `sync` writes snapshots only.
  If the view proves impractical (a query plan on 50,000 titles that is clearly worse, or a foreign key that needs the table), keep the table as a hedged copy instead: a trigger on `library_snapshots` maintains it and rejects any other write. Say in the report which was chosen and why.
- **Titles.** Drop `titles.season_count` and `titles.episode_count`: nothing reads them.
- **Job counts.** `episodes_added` and `episodes_updated` belong to one job. Move them to `job_run_counts`: job run, counter (an enum) and value, unique on job run and counter. `rows_read`, `rows_written` and `rows_skipped` stay, because every job has them.
- The migration carries existing data over. It stops, changing nothing, if a `library_items` row differs from its title's latest snapshot or has none.
- `CLAUDE.md`, section Database, with these rules in the repository's own words:
  - 3NF: every non-key column depends on the key, the whole key and nothing but the key;
  - nothing derivable is stored;
  - atomic cells only: no `jsonb`, arrays, or delimited or encoded text;
  - denormalisation is allowed where it is practical (a simpler or faster read, or a constraint that needs the column) and hedged: a trigger, a composite foreign key or a generated column keeps the copy right, so that it cannot drift. Application code never writes or syncs the copy. Each case is listed in `SPEC §10.3` with its reason and its guard, and has a test that the drift it guards against fails;
  - no polymorphic references: a foreign key targets one table;
  - an enum for a fixed set of names, a lookup table only when options carry attributes, a `CHECK` for numeric domains;
  - each constraint and trigger has a test that valid data passes and misuse fails;
  - the exceptions, each with its reason: the `raw` columns, Stremio's `video_id` and `watched` (the upstream value, decoded in code), and the score breakdown and `reason` on `recommendation_items` (a record of what was shown).
- `docs/SPEC.md` §4.4, §4.5, §10.3 and §10.4 to match, and the wording of the open tickets that name the changed tables or columns (T021, T022, T023, T037 and any other that `grep` finds).

**Out**

- Any change to what a job, the addon or the admin index does. Other tables. Performance work beyond an index the view needs.

## Notes

- `library_snapshots` is append-only and a trigger enforces it. Keep that.
- Row types come from the tables and the view (`$inferSelect`). The engine's input types (T019) must still compile without a copy.
- `sync` decides new, changed and unchanged by comparing with the current state. Its counts and its guard against a truncated library must not change.
- `update.sh` runs the migration while the old containers still serve. Say in the report what the old code does in that window.
- T016 is in progress and changes `src/jobs/expand.ts`, `src/jobs/enrich.ts`, `src/schedule.ts` and perhaps `src/db/job-run.ts`. Rebase on it when it merges.
- Merged migrations are never edited. This is a new one.

## Acceptance criteria

- [ ] **AC1**: An audience states its source once, and the database keeps it whole.
  - _Verify (db):_ `\d` shows the two tables. Inside transactions that roll back: a title with two viewers succeeds; a second `title_audiences` row for the title, an unknown viewer, a confidence of 1.5 and a commit with no viewer each fail.
  - _Verify (unit):_ T020's tests in `src/db/audiences.test.ts` pass with their assertions on behaviour unchanged.
- [ ] **AC2**: The library's current state is derived.
  - _Verify (db):_ `library_items` is a view, or a table that only its trigger can write. On a copy of the real library, its rows before and after the migration are identical (compare a count and a checksum over every column), and no other table's row count changes.
  - _Verify (unit):_ `sync` on the same fixtures gives the same counts as before; a changed item adds one snapshot, and the view shows it.
- [ ] **AC3**: The migration refuses inconsistent data.
  - _Verify (db):_ on a fixture database with one `library_items` row edited by hand, the migration fails and leaves every table as it was; on an unedited one it succeeds.
- [ ] **AC4**: Counts of one job live with that job.
  - _Verify (unit):_ an `enrich` run with episodes writes its counters to `job_run_counts`, and a `rebuild` run writes none. Existing non-zero counts are carried over.
- [ ] **AC5**: The jobs and the addon behave as before.
  - _Verify (cli):_ on the migrated copy, `sync`, `enrich` and `rebuild` exit 0, and a second `sync` writes nothing. _Verify (api):_ `/health`, the two catalogs and the admin index return 200 with the same counts as before the migration.
- [ ] **AC6**: The rule is written down and holds.
  - _Verify (code):_ `CLAUDE.md` lists the rules and the exceptions. The report lists every table with its key and says why each non-key column depends on it, or names the exception. `git grep -nE "season_count|seasonCount|episode_count|episodeCount"` finds nothing outside migrations, upstream schemas and closed tickets.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
