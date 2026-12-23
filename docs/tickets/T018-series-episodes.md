---
id: T018
title: Episode data for library series
type: feat
milestone: M2
epic: E4
depends_on: [T010]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §5.1", "SPEC §10.3", "SPEC §10.4"]
skills: ["zod4"]
---

# T018: Episode data for library series

## Context

The series rules in `SPEC §5.1` ask how many episodes have aired, whether the last episode played is a season finale, and how many seasons were reached. Stremio's item holds only a bitfield and a `video_id`. This ticket stores the episode list for every series in the library, as the second half of the `enrich` job (`SPEC §10.4`).

## Scope

**In**

- Migration for `series_episodes`: series title, season number, episode number, air date (nullable), unique on series, season and episode.
- `src/sources/tmdb.ts` extended with the season details call and its Zod schema.
- The `enrich` job extended: for every series in `library_items`, including removed items, fetch each season and upsert its episodes. An unchanged episode writes nothing. The `job_runs` counts gain episodes added and episodes updated.
- A series refreshes on every run, so a newly aired episode or a filled-in air date arrives within a day.
- Recorded TMDB season responses under `fixtures/tmdb/`, and a second version of one season with an extra episode. Episode rows for the series in the synthetic library, loaded by `pnpm db:seed:fixtures`.

**Out**

- Episodes for series outside the library: the engine never needs them. Decoding `state.watched` (done in T003). Deciding what counts as aired, a finale or a season reached (T019); those are computed from these rows and never stored.

## Notes

- Check the current TMDB documentation for the season endpoint and for fetching several seasons in one request.
- Store season 0 (specials) as TMDB returns it. Whether specials count towards `depth` is T019's decision.
- An episode with no air date yet is stored with a null date. Do not guess one.
- T019 picks its episode input type from this table. Keep the columns to what `SPEC §5.1` uses; a `raw` column is not needed here.
- AC6 needs the developer's real `TMDB_API_KEY` and a local database already synced and enriched.

## Acceptance criteria

- [ ] **AC1**: The table exists with its uniqueness rule.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "\d series_episodes"` shows the columns and the unique constraint. Inside `BEGIN; … ROLLBACK;`, inserting the same series, season and episode twice fails with a unique violation; a single insert succeeds.
- [ ] **AC2**: Episodes are stored for library series only.
  - _Verify (unit):_ `src/jobs/enrich.test.ts`, on the seeded fixtures with a mocked client: every library series has its fixture episodes; a series that is in `titles` and absent from `library_items` has none and triggers no season call.
- [ ] **AC3**: The episode step is idempotent.
  - _Verify (unit):_ two runs on the same fixtures leave the `series_episodes` count equal before the second run and after it, and the second `job_runs` row reports zero episodes added and zero updated.
- [ ] **AC4**: A new episode upstream adds exactly one row.
  - _Verify (unit):_ after swapping in the season fixture with the extra episode, the count rises by 1 and no other row changes.
- [ ] **AC5**: The season response is parsed at the boundary.
  - _Verify (unit):_ `src/sources/tmdb.test.ts` parses the recorded season fixtures; one with a string episode number rejects, and the job logs a warning, leaves that series' existing rows in place and succeeds.
- [ ] **AC6**: Every real library series has episodes.
  - _Verify (cli):_ `pnpm job enrich` exits 0. _Verify (db):_ the count of library series with no `series_episodes` row is 0, or each miss is explained in the report by count and cause.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
