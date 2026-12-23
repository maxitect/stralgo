---
id: T038
title: Conversion tracking and the Stats page
type: feat
milestone: M5
epic: E8
depends_on: [T029]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.6", "SPEC §8.3", "SPEC §9.3", "SPEC §4.4", "SPEC §2.3", "SPEC §10.8"]
skills: []
---

# T038: Conversion tracking and the Stats page

## Context

Impressions have been logged since T029, and nothing reads them back as a result. This ticket turns them into the weekly conversion figures of `SPEC §8.3` and the live measure of `SPEC §9.3`, which T041 tunes against.

## Scope

**In**

- A conversion query in `src/admin/`, computed from `impressions` and `library_snapshots` at request time. No new table.
- Per week and per row: titles shown, titles opened, and the rate. "Opened" is the definition in `SPEC §6.6`. An opened title is credited to the row of its last impression before the first play.
- The `SPEC §9.3` measure per week and over the trailing four weeks: of the titles newly started in Stremio, the share that had an impression before their first play, with a mark for whether it reaches one in three.
- Stats page at `/{token}/admin/stats` in the admin shell: the headline measure, then a table of the last 12 weeks by row. The rows are those the instance serves (`SPEC §2.3`), under their configured names; a film row and a series row are two rows, told apart by their type.
- Fixture scenarios for the tests, added to the synthetic seed.

**Out**

- Impression logging (T029). Acting on the numbers (T041). Dismissals (T037).

## Notes

- A title is "newly started" in the week of its first play. A rewatch of a title played before our first impression is not a new start. A title started with no prior impression counts in the denominator only.
- The sync runs daily, so the time of the first play comes from `state.lastWatched` in the snapshot where play first appears, never from the snapshot's own timestamp.
- Weeks start on Monday in the configured timezone (`SPEC §10.8`). The containers keep UTC, so convert in SQL with the timezone passed as a query parameter.
- A watchlist title opened after being shown is a conversion: it was shown, and it was started.
- The handler reads the database and nothing else. It imports nothing from `src/engine/` or `src/sources/`.
- Check the query plan against a year of impressions (rows × `impression_depth` × days). If it needs an index, stop and report: this ticket carries no migration.
- Production figures describe the household's viewing. The report shows fixture numbers only.

## Acceptance criteria

- [ ] **AC1**: Conversions are counted and credited per row.
  - _Verify (unit):_ `src/admin/stats.test.ts` against local Postgres: a title shown in _For Us_ on Monday and played on Wednesday counts as opened for _For Us_; a title shown and never played counts as shown only; a title played before its first impression is no conversion; a title shown in _For Alex_, then in _For Us_, then played is credited to _For Us_.
- [ ] **AC2**: The `SPEC §9.3` measure is computed as defined.
  - _Verify (unit):_ with three titles newly started in a week and one of them shown first, the measure is one in three and the mark is set; with one in four it is unset; a rewatch is excluded from the denominator.
- [ ] **AC3**: Weeks follow the configured timezone.
  - _Verify (unit):_ a first play at 23:30 UTC on a Sunday in July falls in the week starting the next day when the timezone is `Europe/London`, and in the week ending that Sunday when it is `UTC`. _Verify (code):_ `grep -n "Europe/" src/admin/stats.ts` returns nothing.
- [ ] **AC4**: The page renders the figures behind the token, for the rows the instance serves.
  - _Verify (api):_ with Alex and Sam configured, `curl -i http://localhost:5038/<token>/admin/stats` returns `200` with the headline measure and one table line per row of `SPEC §2.3`, a split row's line naming its type. With Alex alone it shows the _For You_ lines and no _For Us_ line. A wrong token returns `404` with an empty body.
- [ ] **AC5**: The page reads only.
  - _Verify (code):_ `grep -n "engine\|sources" src/admin/stats.ts` returns nothing. _Verify (db):_ row counts of `impressions`, `library_snapshots` and `job_runs` are equal before and after ten page loads.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
