---
id: T152
title: "The first load of IMDb's ratings takes seconds, whatever came before it"
type: fix
milestone: M7
epic: E11
depends_on: [T151]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.2", "SPEC §10.4"]
skills: []
---

# T152: The first load of IMDb's ratings takes seconds, whatever came before it

## Context

The `ratings` job loads IMDb's file into a temporary table and merges it into `imdb_ratings` (`src/jobs/ratings.ts`). On a new instance that merge can run for more than an hour and keep the processor busy. It was found on 2 January 2027 in two test databases.

PostgreSQL takes a table that was vacuumed or analysed while it was empty for one of a single row. It then picks a nested loop that reads `imdb_ratings` again for each loaded row, and the table grows while it is read. It happens when a first run is cut off and rolled back, PostgreSQL vacuums the table, and the job runs again. Measured with made-up rows on PostgreSQL 19:

| `imdb_ratings` | Rows loaded | Time |
|---|---|---|
| never vacuumed | 1,750,000 | 4.4 s |
| vacuumed while empty | 5,000 | 0.07 s |
| vacuumed while empty | 10,000 | 0.22 s |
| vacuumed while empty | 20,000 | 0.77 s |

Twice the rows take more than three times as long, so the whole file takes well over an hour. The statement also goes on in the database when the app that sent it is gone.

## Scope

**In**

- A merge whose time grows with the file and not with its square, whatever PostgreSQL believes about `imdb_ratings`.
- A look at every other job that compares a loaded list with a stored table, `imdb-genres` first, for the same fault. It is mended where it is shown by a measurement, and named in the report where it is not.

**Out**

- A change of schema, of PostgreSQL's settings for the whole server, or of what the job stores and counts.
- Ending a statement when the app that sent it goes away.

## How it is built

1. Show the fault first, with a test that fails on the code as it is: vacuum the empty table, then load enough made-up rows. The test looks at the plan or at the work done, not at the clock, so that a busy machine does not fail it.
2. Mend it in the statement or right around it. Statistics alone are no mend where the table is empty: they are what misleads PostgreSQL. The simplest way that holds in all of the cases of AC1 is the right one.
3. An unchanged rating is still not written, and a failed run still leaves the table as it was.
4. SPEC §4.2 or §10.4 changes only if it describes what changes here.

## Acceptance criteria

- [ ] **AC1**: The first load is quick in every state of the table.
  - _Verify (cli):_ 1,750,000 made-up rows into `imdb_ratings` when it was never vacuumed, vacuumed while empty, analysed while empty, and after a run that was cut off and rolled back and then vacuumed: each within 30 seconds, with the plan in the report.
- [ ] **AC2**: The daily run is no slower.
  - _Verify (cli):_ the same file again, and one with 1% of its rows changed, on a full table: times before and after the change. Nothing is written for an unchanged row.
- [ ] **AC3**: What the job stores and counts is as before.
  - _Verify (unit):_ `src/jobs/ratings.test.ts` passes with no expectation changed, and the new test fails without the mend.
- [ ] **AC4**: No other job has the fault unseen.
  - _Verify (code, cli):_ the list of the statements looked at, with the plan or the time of each that could have it.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
