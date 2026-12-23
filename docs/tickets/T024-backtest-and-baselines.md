---
id: T024
title: Backtest harness and the three baselines
type: feat
milestone: M3
epic: E6
depends_on: [T015, T022]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §9.2", "SPEC §5.3", "SPEC §4.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: []
---

# T024: Backtest harness and the three baselines

## Context

PLAN principle 2 says a number decides every scoring change. This ticket produces that number before any scoring exists: the harness of `SPEC §9.2`, the three baselines, and the first figures in D11. T025 to T031 each quote its report.

## Scope

**In**

- `src/backtest/split.ts`: for one viewer, pick the 15 most recently finished, positively engaged titles (kinds `watched`, `rewatched`, `completed`, `committed`; audience includes the viewer; ordered by `lastWatched`). The cutoff is the earliest `lastWatched` among them. A title the viewer has marked as seen before is never hidden, because the mark's date says nothing about when it was watched; it stays in the visible profile. The visible library is every other item last touched before the cutoff; the profile is rebuilt from it with T022's builder, passing the cutoff as the date.
- `src/backtest/metrics.ts`: `recallAtK` and `medianRank`, pure.
- `src/backtest/baselines.ts`: three rankers over the pool. IMDb votes; IMDb weighted rating (T015's function, reused); TMDB recommendations of the visible history (T011's naive ranking, fed the visible library only).
- `src/backtest/run.ts` and the `pnpm backtest` script: loads the pool, library, audiences, vectors and ratings from `DATABASE_URL`, runs every ranker for each configured viewer, prints one table per viewer under its slug and exits 0. Rows: `engine`, `imdb_votes`, `imdb_weighted_rating`, `tmdb_recommendations`. Columns: recall@100, median rank. A header line gives the hidden count and the pool size.
- An `engine` slot in the runner that prints `n/a` until T025 registers a ranker.
- `--detail`: writes each hidden title's rank per ranker to `.private/backtest/<date>.md`. Nothing with a title name goes to stdout.
- `--anonymise`: prints `viewer-1`, `viewer-2` and so on, in configuration order, in place of the slugs. Committed reports and D11 use this output.
- `SPEC §11` row D11: the baseline recall@100 and median rank per viewer (as `viewer-1`, `viewer-2`), the pool size and the date measured.

**Out**

- Any scoring (T025 onwards). Eligibility inside the engine ranker (T026). Parameter tuning (T031).

## Notes

- The harness needs real data: the labelled library, the embedded pool and the ratings. A fresh `stralgo_t024` holds none of it. Create the ticket database as a copy of the local database on which the M2 exit criteria were verified (`createdb -T <source> stralgo_t024`); ask the orchestrator for its name. The same applies to every later ticket that runs `pnpm backtest`.
- The ranked pool is every title with a vector and an IMDb rating, minus the visible library. A hidden title missing from the pool counts as a miss; the header line reports how many.
- A ranker that leaves a hidden title unranked (the TMDB baseline ranks only recommended titles) gives it rank `pool size + 1` for the median.
- Leakage: nothing built from the full history may reach a ranker. Profiles, clusters and the TMDB baseline all start from the visible library.
- The TMDB baseline needs to know which library title recommended which candidate. Use what T011 stored. If T011 fetched recommendations at run time, cache the responses under `.private/backtest/tmdb/` so a rerun is offline and identical.
- With 15 hidden titles, recall@100 moves in steps of 1/15. Report it as a fraction (`4/15`) beside the decimal.
- If a viewer has fewer than 15 qualifying titles, exit non-zero and name the viewer and the count.
- The viewers are read from `src/config.ts`. The runner loops over them and works with one viewer or several; with one, every library title is that viewer's and the split needs no labels.
- Unit tests use the synthetic fixtures. The report and the pull request are read by others (INSTRUCTIONS §4): it holds numbers per `viewer-<n>` only, with no title, slug or real name (`SPEC §10.5`).

## Acceptance criteria

- [ ] **AC1**: `pnpm backtest` prints a table per viewer with the engine slot and all three baselines.
  - _Verify (backtest):_ `pnpm backtest` exits 0; the output has one table per configured viewer, each with four rows, `engine` showing `n/a`, and a header line with hidden count 15 and the pool size.
- [ ] **AC2**: The split hides the right titles and leaks nothing.
  - _Verify (unit):_ `src/backtest/split.test.ts` on the fixture library: the 15 hidden titles are the latest finished positive ones for the viewer; no visible item has `lastWatched` on or after the cutoff; with Alex and Sam, a title labelled for Sam alone is never hidden for Alex; a title with an `external_watches` row for Alex is never hidden for Alex and stays in the profile. With Alex alone configured and no labels, the split draws from the whole library. `src/backtest/run.test.ts` runs the runner on synthetic inputs with one viewer and with two, and gets one table and two.
- [ ] **AC3**: The metrics and each baseline are correct on known input.
  - _Verify (unit):_ `src/backtest/metrics.test.ts`: a ranking with hidden titles at ranks 1, 50, 100, 101 and one unranked gives recall@100 of 3/5 and the expected median. `src/backtest/baselines.test.ts`: each baseline orders a six-title fixture as written in the test.
- [ ] **AC4**: The report is deterministic.
  - _Verify (cli):_ `pnpm backtest > a.txt; pnpm backtest > b.txt; diff a.txt b.txt` prints nothing.
- [ ] **AC5**: No viewing history leaves the machine.
  - _Verify (cli):_ `pnpm backtest | grep -c "tt[0-9]"` prints 0, and `pnpm backtest --anonymise` contains no configured slug or display name. _Verify (code):_ after `pnpm backtest --detail`, `git status --short` shows nothing under `.private/`.
- [ ] **AC6**: D11 holds the baseline numbers.
  - _Verify (code):_ `SPEC §11` row D11 lists recall@100 and median rank for each baseline and each `viewer-<n>`, the pool size and the date, matching the report table.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
