---
id: T010
title: "`enrich` job: TMDB details, genres, keywords and people"
type: feat
milestone: M1
epic: E3
depends_on: [T009]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §4.1", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8"]
skills: []
---

# T010: `enrich` job: TMDB details, genres, keywords and people

## Context

A title arrives from the sync as an id, a type and a name. Enrichment adds everything the ranking, the embedding document and the eligibility rules will read.

## Scope

**In**

- A migration adding `genres`, `title_genres`, `keywords`, `title_keywords`, `people` and `title_people` (with a role enum: `cast`, `director`, `creator`, and a billing order for cast).
- The same migration adds what T008 left out: tables linking a title to its origin countries and, for series, its networks, and a column for the TMDB vote average (`SPEC §4.3`: stored, not scored). The embedding document (T017) reads the countries and networks.
- `src/jobs/enrich.ts`, registered as `enrich`:
  1. select titles with `enriched_at` null, plus titles enriched more than 30 days ago whose release or first-air date is within the last year (their details still change);
  2. resolve the TMDB id from the IMDb id where missing;
  3. fetch details with the T005 client, in the configured `language`, and write the scalar fields of `SPEC §4.1`, the genres, keywords, origin countries, networks, top five cast, and directors (films) or creators (series);
  4. set `enriched_at`.
- A title TMDB cannot resolve gets an `enrich_failed_at` timestamp and is retried weekly, so one unknown title does not block or slow every run.
- Rate limiting per the limit T005 observed, and a per-run cap on titles (default 2,000) so a large backlog from T016 spreads over several runs.
- Counts through `withJobRun`: selected as read, enriched as written, unresolved as skipped. Failed titles are the remainder, and are logged.

**Out**

- Episode lists (T018). Home-release dates for eligibility (T026). Titles beyond the library (T016 adds them; this job then enriches them unchanged).

## Notes

- Enrichment sets `titles.type` to the type TMDB lists (`SPEC §4.1`).
- Each title's writes are one transaction. A failure on one title is counted and the run continues.
- Re-enriching replaces a title's genre, keyword and people links; it never duplicates them.
- Tests inject the TMDB client and use the recorded responses under `fixtures/tmdb/`.

## Acceptance criteria

- [ ] **AC1**: A new title is fully enriched.
  - _Verify (unit):_ `src/jobs/enrich.test.ts`: after one run over a fixture title, `titles` has its TMDB id, overview, date and runtime; the link tables hold its genres, keywords, five cast in billing order, and its director or creators.
- [ ] **AC2**: Enrichment is idempotent.
  - _Verify (unit):_ a second run selects nothing and writes nothing; a forced re-enrich of one title leaves the same row counts in every link table.
- [ ] **AC3**: An unresolvable title does not stop the run.
  - _Verify (unit):_ with one id the client cannot resolve among five, four are enriched, one has `enrich_failed_at`, and the `job_runs` row is `succeeded` with 1 skipped.
- [ ] **AC4**: The real library is enriched.
  - _Verify (cli):_ `pnpm job enrich` exits 0. _Verify (code):_ `grep -rn -E "en-GB|[\"']GB[\"']" src/jobs src/sources` returns nothing: language and region reach the client from configuration. _Verify (db):_ `select count(*) filter (where enriched_at is not null)::float / count(*) from titles` is at least 0.95.
- [ ] **AC5**: The per-run cap holds.
  - _Verify (unit):_ with the cap set to 3 and 10 titles pending, one run enriches 3 and the next enriches 3 more.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
