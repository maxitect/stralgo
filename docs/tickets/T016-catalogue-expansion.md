---
id: T016
title: "`expand` job: catalogue growth from TMDB and people"
type: feat
milestone: M2
epic: E4
depends_on: [T010]
serial: [schedule]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §4.1", "SPEC §4.2", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8"]
skills: ["zod4"]
---

# T016: `expand` job: catalogue growth from TMDB and people

## Context

After M1 the catalogue holds the library and whatever the naive ranking pulled in. The engine needs a pool of 20,000 to 50,000 titles to rank (`SPEC §4.2`). This ticket adds the four TMDB-driven sources of that table.

## Scope

**In**

- `src/sources/tmdb.ts` extended with functions and Zod schemas for recommendations, similar titles, discover (popular, top-rated, recently released), weekly trending and a person's credits, for films and series. The discover functions take the region as an argument.
- `src/jobs/expand.ts`, registered as `expand`. It takes the sources to run as arguments; with none it runs `tmdb_related`.
  - `tmdb_related`: recommendations and similar titles for each library title that became positively engaged since the last successful `expand` run.
  - `tmdb_discover` and `tmdb_trending`: the lists named in `SPEC §4.2`. Discover is asked for the `region` in `config.json`, and for the configured `language` where TMDB accepts one (`SPEC §10.8`).
  - `people`: other work by the directors and creators of the best-engaged titles.
- Every new title is stored with its IMDb id and full details through the fetch and write path T010 built. A TMDB entry with no IMDb id is skipped and counted.
- One `title_sources` row per title and source. A title already in the catalogue gains a source row and no second `titles` row.
- A `job_runs` row with counts per source: found, added, already known, skipped.
- Recorded TMDB responses under `fixtures/tmdb/` for each endpoint, including one malformed response.
- Two entries added to the schedule definition T013 created, per `SPEC §10.4`: `expand tmdb_related` daily, and `expand tmdb_discover tmdb_trending people` on Sunday. The `scheduler` container runs them; this ticket adds no unit file and no host timer.

**Out**

- The `library` source (T009) and the `curator` source (T034). Ratings (T015). Vectors (T017). Eligibility filters such as `min_votes` (T026). Selecting seeds with the engine's `engagement()` (T031).

## Notes

- Check the current TMDB documentation for each endpoint, its paging limits, its rate limits and how to request external ids with the details call. T011 already calls the recommendations endpoint; reuse that function.
- T019 is not a dependency, so "positively engaged" and "best-engaged" use the watched predicate T011 introduced. Derive "since the last run" from `job_runs` and `library_snapshots`; this ticket adds no migration.
- `SPEC §4.2` gives no number for how deep each discover list is paged, nor for how many titles count as best-engaged. Choose values that reach the pool target, keep them as named constants in the job, and write them into `SPEC §4.2` in this PR.
- No region or language code is written in `src/`. The job reads them from `src/config.ts` and passes them down; tests pass their own.
- The first full run is the long one. It must be safe to interrupt and re-run: a re-run fetches details only for titles not yet stored.
- AC5 needs the developer's real `TMDB_API_KEY` and a local database already synced by T009.

## Acceptance criteria

- [ ] **AC1**: Each source adds its titles and records where they came from.
  - _Verify (unit):_ `src/jobs/expand.test.ts`, with recorded fixtures against local Postgres: each of the four sources adds the expected titles; a title returned by two sources has one `titles` row and two `title_sources` rows.
- [ ] **AC2**: Upstream responses are parsed at the boundary.
  - _Verify (unit):_ `src/sources/tmdb.test.ts` parses every recorded fixture; the malformed one rejects. A fixture entry with no IMDb id produces no `titles` row and a skipped count of 1.
- [ ] **AC3**: The job is idempotent.
  - _Verify (unit):_ running all four sources twice on the same fixtures leaves `titles` and `title_sources` counts equal before the second run and after it, and the second run makes zero details calls on the mocked client.
- [ ] **AC4**: A failure mid-run leaves a usable catalogue.
  - _Verify (unit):_ with the client failing on the third title, `job_runs` records a failure, the two stored titles are complete, and a re-run with a healthy client stores the rest.
- [ ] **AC5**: The pool reaches the `SPEC §4.2` target.
  - _Verify (cli):_ `pnpm job expand tmdb_related tmdb_discover tmdb_trending people` exits 0. _Verify (db):_ `psql "$DATABASE_URL" -c "select count(*) from titles"` returns between 20,000 and 50,000, and a count of `title_sources` grouped by source shows at least one row for each of the four sources.
- [ ] **AC6**: The region comes from configuration.
  - _Verify (unit):_ with the test configuration's region set to `FR`, every discover request on the mocked client carries `FR`; with `GB` it carries `GB`. _Verify (code):_ `grep -rnE "['\"](GB|US|en-GB|en-US)['\"]" src/sources src/jobs --include=*.ts --exclude=*.test.ts` returns nothing.
- [ ] **AC7**: The chosen depths and cut-offs are in the SPEC, and the job is on the schedule.
  - _Verify (code):_ `SPEC §4.2` lists every named constant the job defines, with its value. The schedule definition T013 created lists the daily and the Sunday `expand` entries with their arguments.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
