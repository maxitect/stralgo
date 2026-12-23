---
id: T015
title: "`ratings` job: IMDb dataset and weighted rating"
type: feat
milestone: M2
epic: E4
depends_on: [T010]
serial: [params, schedule]
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §4.3", "SPEC §6.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.6"]
skills: ["zod4"]
---

# T015: `ratings` job: IMDb dataset and weighted rating

## Context

IMDb rating is the only quality signal the engine uses (`SPEC §4.3`). This ticket brings the daily dataset into Postgres and adds the pure weighted rating of `SPEC §6.3`, which the quality component (T026) and two backtest baselines (T024) build on.

## Scope

**In**

- Migration for `imdb_ratings`: IMDb id as primary key, average rating, vote count, updated-at. No foreign key to `titles`.
- `src/sources/imdb.ts`: downloads `title.ratings.tsv.gz`, gunzips and reads it line by line as a stream, and parses every row with a Zod schema. The file is never held in memory whole. The function takes its stream source as an argument, so tests pass a fixture file.
- `src/jobs/ratings.ts`, registered as `ratings`: upserts in batches, writes nothing for a row whose rating and votes are unchanged, and records a `job_runs` row with counts (read, inserted, updated, unchanged).
- A failed download or parse leaves `imdb_ratings` as it was: load into a temporary table and merge in one transaction, or an equivalent.
- `weightedRating` in `src/engine/score.ts`: the `wr` formula of `SPEC §6.3`, pure, taking `R`, `n`, `C` and the title type. The two `m` constants go in `src/engine/params.ts`.
- A data-access function that returns the pool mean `C` from the rated rows of `titles`.
- `fixtures/imdb/title.ratings.tsv.gz`: about 50 invented rows, plus a truncated copy and one with a malformed row.
- `ratings` added to the schedule definition T013 created, at the `SPEC §10.4` time in the configured timezone. The `scheduler` container runs it; this ticket adds no unit file and no host timer.

**Out**

- The `quality` component, `quality_floor` and `min_votes` (T026). The popularity and weighted-rating baselines (T024). The push-monitor ping (T039).

## Notes

- Check IMDb's current documentation for the dataset URL, its column names and its marker for missing values. Keep the URL as a constant in `src/sources/imdb.ts`.
- Store every row of the dataset, so a title added later by `expand` (T016) has its rating without waiting a day. T005's report holds the measured size, time and memory. If it shows the full dataset does not fit the container memory sizes of `SPEC §10.6`, stop and report.
- `SPEC §6.3` names `m` per type and does not say whether `C` is per type. Use one mean per type, name the two `m` parameters, and record both in `SPEC §6.3` in this PR.
- The dataset is licensed for personal, non-commercial use (`SPEC §4.3`). Each instance downloads it; the fixture rows are invented and no real extract is committed.
- The AC6 run downloads the real public dataset. It needs no key and no account data.

## Acceptance criteria

- [ ] **AC1**: The table exists and a fixture run fills it.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "\d imdb_ratings"` shows the four columns and the primary key; after the fixture-fed job test, `select count(*) from imdb_ratings` equals the fixture's row count.
- [ ] **AC2**: A malformed row fails loudly.
  - _Verify (unit):_ `src/sources/imdb.test.ts` parses the good fixture; the fixture with a non-numeric vote count rejects with an error naming the line.
- [ ] **AC3**: The job is idempotent.
  - _Verify (unit):_ `src/jobs/ratings.test.ts` runs the job twice on the same fixture against local Postgres: the row count is equal before the second run and after it, no `updated-at` value changes, and the second `job_runs` row reports zero inserted and zero updated.
- [ ] **AC4**: A failed run leaves the previous ratings in place.
  - _Verify (unit):_ after a good run, a run on the truncated fixture leaves every row unchanged and writes a failed `job_runs` row. A following good run succeeds.
- [ ] **AC5**: The weighted rating matches `SPEC §6.3`.
  - _Verify (unit):_ `src/engine/score.test.ts`: `n = 0` returns `C`; a very large `n` returns `R` to two decimals; a property test shows the result always lies between `R` and `C`; films and series use their own `m`.
- [ ] **AC6**: The real dataset loads and covers the library.
  - _Verify (cli):_ `pnpm job ratings` exits 0. _Verify (db):_ the count of library titles with no `imdb_ratings` row equals the misses T005 recorded; any extra miss is explained in the report by count and cause.
- [ ] **AC7**: The job is on the schedule and nothing is scheduled on the host.
  - _Verify (code):_ the schedule definition T013 created lists `ratings` daily at the `SPEC §10.4` time, and `git ls-files deploy | grep -i -E "\.(service|timer)$"` returns nothing.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
