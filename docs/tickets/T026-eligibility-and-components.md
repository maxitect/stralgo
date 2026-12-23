---
id: T026
title: Eligibility, quality, freshness and intent
type: feat
milestone: M3
epic: E6
depends_on: [T024]
serial: [params]
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §6.1", "SPEC §6.3", "SPEC §9.1", "SPEC §10.2", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8"]
skills: ["zod4"]
---

# T026: Eligibility, quality, freshness and intent

## Context

Eligibility decides what may be recommended at all, and three of the five score components need no taste. Eligibility and freshness read one fact the database does not hold yet: the date a film became watchable at home (`SPEC §6.1`).

## Scope

**In**

- Migration: two nullable columns on `titles`. `home_release_date` (date): the earliest release of TMDB type 4, 5 or 6 in one of the configured `releaseRegions` (`SPEC §10.8`). `home_release_checked_at` (timestamp): when TMDB was last asked.
- `src/sources/tmdb.ts`: a Zod schema for TMDB's release dates and a function that reduces them to that one date. It takes the release regions as an argument.
- `enrich` job extended to fill the two columns for films, passing `releaseRegions` from `src/config.ts`: new films as they are enriched; a one-off backfill of films released in the last 3 years; a re-check of films that still have no home date and were released within `film_home_window_days`, at most once every 7 days per title.
- `src/engine/eligibility.ts`: one predicate per rule of `SPEC §6.1` except cooldown, and `eligible(candidate, context, date)` returning the verdict and the name of the rule that failed. The context names the viewers the row serves, so the dismissal rule works for a row serving one viewer or several.
- `src/engine/score.ts`: `quality`, `freshness` and `intent` per `SPEC §6.3`. Quality reuses T015's weighted rating.
- `src/engine/params.ts`: `film_home_window_days`, `quality_floor`, `min_votes`, and new tunables for the numbers in `SPEC §6.3`: `quality_m_film = 5000`, `quality_m_series = 2000`, `fresh_full_days = 60`, `fresh_zero_days = 1095`. List the new ones in the spec.
- The backtest engine ranker applies eligibility at the cutoff date. The header line gains a count of hidden titles removed by each rule.

**Out**

- The cooldown rule (T029). The `dismissals` table and page (T037). Curator picks (T034, T036). Combining components into a score (T027).

## Notes

- The dismissal list and the set of curator picks are inputs to `eligible`. Callers pass them empty until T037 and T036 supply data. The dismissal rule and the curator exemptions are still implemented and tested here.
- "Watchable at home" gives one date used by both eligibility and freshness. Film: `home_release_date`, else release date plus `film_home_window_days`. Series: first-air date.
- Films older than 3 years need no TMDB call: the window rule makes them eligible and freshness is 0.
- TMDB's details request can carry release dates in the same call. Check the current TMDB documentation (Context7) and T005's findings before adding a second request per title.
- The 7-day re-check interval is a job constant, since the engine never reads it.
- No region code is written in `src/`. The stored date depends on `releaseRegions`: after the setting changes, `pnpm job enrich --recheck-home-release` asks TMDB again for every film inside the backfill window. Record that in `SPEC §6.1`.
- In the backtest the hidden titles are absent from the library the engine sees, so the library rule does not remove them. Baseline rows stay unfiltered, which keeps D11 comparable.
- A hidden title removed by the quality floor or the vote minimum is evidence that the starting value cuts into real taste. Report the counts; T031 tunes them.
- This ticket and T025 can merge in either order. Each touches `score.ts` and `params.ts`; rebase before merging.

## Acceptance criteria

- [ ] **AC1**: The columns exist and `enrich` fills them idempotently.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "\d titles"` lists the two columns. _Verify (cli):_ run `pnpm job enrich` twice; `select count(*), max(home_release_checked_at) from titles where home_release_date is not null` is above zero after the first run and unchanged after the second.
- [ ] **AC2**: The reduction picks the right date for the configured regions and rejects a malformed payload.
  - _Verify (unit):_ `src/sources/tmdb.test.ts` on a recorded response under `fixtures/tmdb/`: with regions `GB` and `US` passed in, a GB type 4 date wins over an earlier US type 3; with `FR` alone the same payload yields the FR type 4 date, or null when FR has none; a film with only types 1 to 3 yields null; a payload with a non-date string fails to parse. _Verify (code):_ `grep -rnE "['\"](GB|US)['\"]" src/sources src/jobs src/engine --include=*.ts --exclude=*.test.ts` returns nothing.
- [ ] **AC3**: Every rule has a test that fails when the rule is removed.
  - _Verify (unit):_ `src/engine/eligibility.test.ts` has one fixture candidate per rule, ineligible by that rule alone, with the failing rule's name asserted. Curator picks pass the floor and the vote minimum and fail every other rule.
- [ ] **AC4**: The date boundaries match `SPEC §6.1`.
  - _Verify (unit):_ a film with a home date of today is eligible and of tomorrow is not; a film with no home date is ineligible 120 days after release and eligible at 121; a series airing today is eligible.
- [ ] **AC5**: The three components hold their properties.
  - _Verify (unit):_ property tests pass: `quality` lies in `[0, 1]` and never falls as the rating rises with votes fixed; `freshness` is 1 inside `fresh_full_days`, 0 from `fresh_zero_days`, and never rises with age; `intent` is 1 for a watchlist title and 0 otherwise.
- [ ] **AC6**: The backtest report is included, with the hidden titles removed per rule.
  - _Verify (backtest):_ `pnpm backtest` prints the per-rule counts for every viewer. If T025 has merged, engine recall@100 is not below the figure in the T025 report for any viewer, except by the number of hidden titles the floor or vote rule removed; the report states that number. If T025 has not merged, the engine row is `n/a` and the counts alone are reported.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
