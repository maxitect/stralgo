---
id: T043
title: Separate film and series rows
type: feat
milestone: M2
epic: E3
depends_on: [T011, T012, T014]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §2.3", "SPEC §4.2", "SPEC §6.7", "SPEC §6.8", "SPEC §8.2", "SPEC §11"]
skills: []
---

# T043: Separate film and series rows

## Context

The first real row held forty series and no film: a mixed ranking lets one type fill it. This ticket reverses D9 for the ranked rows. _For Us_ and each viewer's own row become two rows, one for films and one for series. _Because You Watched_ and _This Week's Picks_ stay mixed, because each has one theme and is short.

## Scope

**In**

- Row definitions (`src/addon/rows.ts`): the shared row and each viewer row give two rows, films first, then series, one after the other. A definition gains its catalog type.
- Row ids: the present id with the title type added, `for-us-movie` and `for-us-series`, `for-<slug>-movie` and `for-<slug>-series`. `picks` and `because` keep their ids. The two rows of a pair share one configured display name, because Stremio adds the type to the name it shows.
- Manifest and catalog route: a split row is served under its own type, `movie` or `series`. A known id asked for under the wrong type returns an empty list, as an unknown id does. Mixed rows keep the type they have today.
- `rebuild` with the naive ranking (`SPEC §4.2`) writes the two rows of the first row pair that applies, each with up to `row_size` titles of its type and its own ranks. Both come from one ranking.
- `docs/SPEC.md`: §2.3 (rows, ids and the sentence on mixed catalogs), §4.2, §6.7 (the type floor applies to mixed rows only), §6.8, §8.2 where it applies, and row D9 in §11 with the reason.
- The tickets that build on it, wording only: T027, T028, T029, T031, T036 and T038, where they count, name or order rows or refer to D9.
- `deploy/README.md`: a note that an update which adds or removes a row needs the addon installed again, because Stremio keeps the manifest it was installed with. Confirm that in the current client source or documentation first.

**Out**

- The engine's own row assembly (T027), diversity (T028) and the manifest for every row (T031). A better naive ranking. Splitting _Because You Watched_ or _This Week's Picks_. Reinstalling the addon on the maintainer's account, which the orchestrator does after the deploy.

## Notes

- `recommendation_runs` and `recommendation_items` do not change. Past runs keep the old row id and are never edited (`CLAUDE.md`, append-only history). Until the first `rebuild` after an update the new rows are empty; say how the update avoids or shortens that.
- Read the type from the title, never from the row that led to it.
- A type with no candidate gives an empty row and a successful run.
- T016 is in progress and changes `src/jobs/expand.ts`, `src/jobs/enrich.ts`, `src/schedule.ts` and the schedule section of `deploy/README.md`. Leave those alone.

## Acceptance criteria

- [ ] **AC1**: The manifest lists a film row and a series row for each split row.
  - _Verify (unit):_ `src/addon/app.test.ts` (or the manifest's own test): with Alex and Sam the manifest lists `for-us-movie` under `movie`, then `for-us-series` under `series`, with the same name; with Alex alone it lists `for-alex-movie` and `for-alex-series`, and no shared row. A name overridden in `rows` shows in the two rows.
- [ ] **AC2**: Each row holds one type.
  - _Verify (unit):_ `src/jobs/rebuild.test.ts`: on a fixture where series outrank every film, the film row still holds the best films and the series row the best series, each ranked from 1 and at most `row_size` long. With no film candidate the film row is empty and the run succeeds.
- [ ] **AC3**: The routes serve each row under its type only.
  - _Verify (api):_ on the seeded fixtures, `curl -s http://localhost:5043/<token>/catalog/movie/for-us-movie.json` returns only `movie` metas and `.../catalog/series/for-us-series.json` only `series` metas, in rank order; `.../catalog/series/for-us-movie.json` returns `{"metas":[]}`. `skip` works on the two of them.
- [ ] **AC4**: The real library fills the two rows.
  - _Verify (db):_ on a copy of the real library, `pnpm job rebuild` exits 0 and the latest run's item count per row id is reported, with no title named.
- [ ] **AC5**: The documents agree.
  - _Verify (code):_ `SPEC §2.3`, `§6.7`, `§6.8` and D9 describe the split. `grep -rn "D9\|mixed" docs/` shows no sentence that still says every row is mixed, apart from closed tickets.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
