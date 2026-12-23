---
id: T029
title: Impressions, decay, cooldown and exploration
type: feat
milestone: M3
epic: E6
depends_on: [T027]
serial: [params]
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §2.1", "SPEC §6.6", "SPEC §6.1", "SPEC §8.1", "SPEC §9.1", "SPEC §9.4", "SPEC §10.2", "SPEC §10.3", "SPEC §10.8"]
skills: []
---

# T029: Impressions, decay, cooldown and exploration

## Context

Goal 3 of the product is rows that change (`SPEC §2.1`). A catalog request carries no click signal, so the only feedback is what was served and what was later played. This ticket records the first and turns it into decay, cooldown and seeded exploration.

## Scope

**In**

- Migration: `impressions` with the title, the row (catalog id), the position, `shown_on` (a date in the configured timezone, `SPEC §10.8`) and `created_at`. A unique key on title, row and `shown_on`.
- Catalog route (T012): after building the response for a request without `skip`, insert an impression for each of the first `impression_depth` titles, ignoring conflicts.
- `src/engine/rotation.ts` (`SPEC §10.2`):
  - `shownDays(impressions, libraryItem)`: distinct days shown and not opened, per `SPEC §6.6`.
  - `rotationState(impressionDays, date)`: replays the history and returns the current `d` and, if cooling, the date the cooldown ends.
  - `decay(d)`.
  - `explore(row, ranking, date, rowId)`: fills `explore_slots` positions from the configured rank band using a generator seeded by the date and the row id.
- The cooldown rule added to `eligible` (T026), with its removal test. `decay` wired into `score` in place of T027's zero.
- `src/engine/params.ts`: `impression_depth`, `decay_max`, `decay_rate`, `cooldown_after_days`, `cooldown_days`, `explore_slots`, and new tunables `explore_rank_min = 50`, `explore_rank_max = 300`, `explore_top_n = 20`. List the new ones in `SPEC §6.6`.

**Out**

- `watchlist_cap` (T027). Conversion counting and the Stats page (T038). Loading impressions in `rebuild` (T031).

## Notes

- Cooldown state is computed, never stored. `rotationState` walks the shown days in order: at the day `d` reaches `cooldown_after_days` the cooldown starts, and `d` restarts at half when it ends.
- The insert is the one write on a request path. It must never fail or slow the response: catch and log the error, and return the catalog regardless. The table is append-only; no code updates or deletes a row.
- The route computes today's date in the `timezone` from `src/config.ts` and passes it down. No timezone name is written outside `src/config.ts`. The engine never reads the clock, and its generator is written in `src/engine/`; `Math.random` is not used.
- Every request with the token counts, including `curl` and the Stremio MCP. Verify against the local server only. Production checks belong to T031.
- Exploration runs last, after MMR and the caps if T028 has merged. A draw that would break a T028 cap is replaced by the next draw from the same generator. Whichever of T028 and T029 merges second integrates the two in `assembleRows`.
- A film row and a series row are two rows: each has its own id, impressions and exploration slots, drawn from the candidates of its type.
- Impressions are recorded per row and carry no viewer. Decay and cooldown apply to a title in every row, so nothing here depends on how many viewers are configured.
- The backtest passes an empty impression history and skips exploration, since a seeded draw is noise in a recall figure. The engine row must therefore match the previous merged ticket exactly.

## Acceptance criteria

- [ ] **AC1**: A served row is logged once per title per day, to depth 20, and only for the first page.
  - _Verify (db):_ `\d impressions` shows the unique key. _Verify (unit):_ with the test configuration's timezone set to `Pacific/Auckland` and the clock at 23:30 UTC, `shown_on` is the next calendar day; with `UTC` it is the same day. _Verify (api):_ with the fixture run loaded, `select count(*) from impressions` before; `curl -i http://localhost:5029/<token>/catalog/<type>/<id>.json` returns 200 and the count rises by 20; the same request again adds 0; the `skip=100` form adds 0; a wrong token returns 404 and adds 0.
- [ ] **AC2**: A failed insert does not break the catalog, and impressions are never rewritten.
  - _Verify (unit):_ `src/addon/catalog.test.ts`: with the insert stubbed to throw, the route still returns 200 and the metas. _Verify (code):_ `grep -rn "update(impressions\|delete(impressions" src` returns nothing.
- [ ] **AC3**: Decay and the cooldown rule behave as specified.
  - _Verify (unit):_ property tests in `src/engine/rotation.test.ts`: `decay(0)` is 0, `decay` rises with `d` and stays below `decay_max`; a day on which the title was opened adds nothing to `d`. The eligibility suite has a candidate ineligible by cooldown alone.
- [ ] **AC4**: `SPEC §9.4` check 3 holds under simulated dates.
  - _Verify (unit):_ `src/engine/rotation.simulation.test.ts` steps a fixture pool one day at a time, assembling rows and appending impressions for the top 20. A title never opened is absent from every row from the day after its tenth shown day, stays absent for 45 days, and has `d = 5` on the first day it is eligible again.
- [ ] **AC5**: The same date yields the same row.
  - _Verify (unit):_ `assembleRows` called twice with the same input and date returns identical rows; exactly `explore_slots` of each row's top 20 come from ranks 50 to 300; across 30 consecutive dates the explored titles are not all the same. _Verify (code):_ `grep -rn "Math.random\|new Date(\|Date.now" src/engine --include=*.ts --exclude=*.test.ts` returns nothing, and `grep -rn "Europe/" src --include=*.ts --exclude=*.test.ts` returns no match outside `src/config.ts`.
- [ ] **AC6**: The backtest report is included and recall@100 is unchanged.
  - _Verify (backtest):_ `pnpm backtest`: the engine row for each viewer equals the row in the report of the previous merged ticket (T027, T028 or T030). Any difference means decay or cooldown reached the path with no impressions, and is a failure.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
