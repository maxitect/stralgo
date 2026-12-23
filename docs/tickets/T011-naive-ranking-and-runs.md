---
id: T011
title: Recommendation runs and the naive ranking
type: feat
milestone: M1
epic: E3
depends_on: [T010]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §2.3", "SPEC §3", "SPEC §4.2", "SPEC §6.4", "SPEC §10.3", "SPEC §10.4"]
skills: []
---

# T011: Recommendation runs and the naive ranking

## Context

The walking skeleton needs something to serve. This ticket builds the permanent output tables and the `rebuild` job, with a deliberately crude ranking inside it. The ranking is replaced in T031 and kept as a backtest baseline (T024).

## Scope

**In**

- A migration adding:
  - `recommendation_runs`: created timestamp, engine name, outcome;
  - `recommendation_items`: run, row id, rank, title, reason text, and nullable numeric columns for the score breakdown of `SPEC §6.4` (filled from T031).
- The `tmdb_related` step of `SPEC §4.2`, in `src/jobs/expand.ts`, registered as `expand` (T016 adds the other sources to the same job): for each watched library title not yet expanded, fetch TMDB recommendations, insert unknown titles with a `title_sources` row naming the seed title, and mark the seed as expanded.
- `src/engine/naive.ts`, pure: given watched titles and the `tmdb_related` links, rank each candidate by the number of distinct watched titles that led to it, breaking ties by TMDB popularity. Titles in the library are excluded.
- `src/jobs/rebuild.ts`, registered as `rebuild`: loads the inputs, calls the naive ranking, and writes one run with a single row holding the top 40. The row is the first one of `SPEC §2.3` that applies to the household: the shared row, id `for-us`, when two or more viewers are active; with one viewer, that viewer's row, id `for-<slug>`. The run is written in one transaction and marked `succeeded` last.
- `src/db/latest-run.ts`: reads the items of the most recent `succeeded` run for a row id.

**Out**

- The other expansion sources (T016). Real scoring (T025 onward). Serving (T012).

## Notes

- "Watched" here uses a rough rule: flagged watched, or a series whose last episode is past S1E3. The engagement engine (T019) replaces it; isolate the rule in one function.
- New titles from `expand` have `enriched_at` null. The naive ranking needs only their name and popularity, which the recommendations response carries; store those on insert. `enrich` fills in the rest on its next run.
- Row ids are fixed strings and never display names. The names come from configuration and are applied by the manifest (T012).
- A reason is written for every item: "Because you watched {seed}", using the seed that contributed most recently.

## Acceptance criteria

- [ ] **AC1**: Expansion adds related titles with their seed, once.
  - _Verify (unit):_ `src/jobs/expand.test.ts`: after one run, new titles exist with `title_sources.source = 'tmdb_related'` and a seed; a second run fetches nothing and writes nothing.
- [ ] **AC2**: The naive ranking orders by seed count and excludes the library.
  - _Verify (unit):_ `src/engine/naive.test.ts`: a candidate reached from three watched titles outranks one reached from one; a candidate that is in the library, watched or not, is absent.
- [ ] **AC3**: `rebuild` writes a complete run.
  - _Verify (cli):_ `pnpm job rebuild` on the fixture database exits 0. _Verify (db):_ the newest `recommendation_runs` row is `succeeded` and has up to 40 `recommendation_items` with ranks 1..n, no gaps, each with a reason, all under row id `for-us`. With the one-viewer configuration, the same command writes them under `for-alex`.
- [ ] **AC4**: A failed rebuild leaves the previous run in place.
  - _Verify (unit):_ when the ranking throws, `latest-run` still returns the earlier run's items, and no partial run is marked `succeeded`.
- [ ] **AC5**: Against the real library, the row has at least 20 titles and none are in the library.
  - _Verify (db):_ after `pnpm job expand && pnpm job rebuild`: the item count for the latest run is at least 20, and a join of those items to `library_items` returns no rows.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
