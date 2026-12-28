---
id: T122
title: "One series on IMDb, two on TMDB"
type: fix
milestone: M6
epic: E10
depends_on: [T105, T106]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §4.2", "SPEC §7.2", "SPEC §8.3"]
skills: [zod4]
---

# T122: One series on IMDb, two on TMDB

## Context

TMDB sometimes splits a revived series in two, where IMDb and Stremio keep one. _Top Boy_ is the example (looked up on 28 December 2026):

| | Entry | IMDb id |
|---|---|---|
| TMDB | 41889, 2011 to 2013, 2 seasons | tt1830379 |
| TMDB | 93544, 2019 to 2023, 3 seasons | none |
| IMDb and Stremio | one series, 2011 to 2023, 5 seasons | tt1830379 |

Adding the one from 2019 ends with "TMDB gives this one no IMDb id, so it cannot be stored". That leads nowhere: the title is in the catalogue already, under the name and the year of the first half.

## Scope

**In**

- **Adding such an entry finds the title that covers it**: the page says that IMDb and Stremio keep both as one, opens that title, and stores an answer that was given with it for that title.
- **Only where it is certain**: the same name and type, and a source that shows that the one IMDb id covers the years of the other entry. Two series that only share a name stay apart, and the present sentence stays for them, without calling it a failure of the person's.
- **The title says its whole span**, such as "2011–2023", in the search, on cards and on its page, so that it is recognised as the one that was meant.
- **What is missing of the second half**: see how the seasons and episodes that TMDB lists only under the other entry count for `engagement()`, "finished" and the number of seasons, and mend what is wrong.
- The curator's resolution of a pick (`resolveTitle`) does the same: a pick of the later half resolves to the one title, and is refused only if that one is.
- `docs/SPEC.md`: the sections above.

**Out**

- Two titles, or two answers, for one IMDb id: Stremio knows one, and the catalogue is keyed by it.
- Titles that have no IMDb id under any name.

## Notes

- `storeTitle` in `src/jobs/lookup.ts` returns `no_imdb_id` as soon as TMDB's external ids hold none.
- For the proof: IMDb's free file `title.basics` has a start and an end year for a series. Stremio's public metadata lists the episodes with season and date, and numbers the second half on: 1 and 2 as TMDB, then 3, 4 and 5 for 2019, 2022 and 2023. Choose by what is read already and what the licences allow, and never read IMDb's site.
- Count on a copy of the catalogue how many series end later on IMDb than on TMDB: that is how often this happens, and a sample read by hand says whether the rule is safe.
- An answer that somebody gave to the title before is not written over without a word: show it, as the title's page does.
- Synthetic fixtures in the tests; the two TMDB replies in the shape above will do.

## Acceptance criteria

- [ ] **AC1**: The later half leads to the title.
  - _Verify (unit):_ an entry without an IMDb id, whose name, type and years are covered by a title that is held, or that can be stored by its own entry, opens that one with the answer given. _Verify (browser):_ at 390×664, from the search to the title's page.
- [ ] **AC2**: No false match.
  - _Verify (unit):_ the same name with other years, another type or two candidates stays as it is today. _Verify (db):_ of 30 matches on the copy, read by hand, none is wrong.
- [ ] **AC3**: The span is right.
  - _Verify (unit):_ a series that runs, one that ended, one with a gap, a film.
- [ ] **AC4**: Watching the later seasons counts.
  - _Verify (unit):_ for a library item of such a series, `engagement()` and "finished" for the first half alone, the second alone and both.
- [ ] **AC5**: The curator's pick resolves.
  - _Verify (unit):_ by name and the later year.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
