---
id: T027
title: Viewer score, shared score and row assembly
type: feat
milestone: M3
epic: E6
depends_on: [T025, T026]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.4", "SPEC §6.5", "SPEC §6.8", "SPEC §2.3", "SPEC §4.5", "SPEC §6.6", "SPEC §9.1"]
skills: []
---

# T027: Viewer score, shared score and row assembly

## Context

T025 and T026 produced the components. This ticket combines them into the viewer score and the shared score, and fills the rows that need nothing else: _For Us_ and each configured viewer's, each a film row and a series row (`SPEC §2.3`).

## Scope

**In**

- `src/engine/score.ts`: `score(viewer, candidate)` per `SPEC §6.4`, returning the total and a breakdown with one entry per component (`taste`, `quality`, `freshness`, `intent`, `curator`, `decay`). `scoreUs` per `SPEC §6.5`: the minimum over all viewers plus `shared_bonus` times the mean, for any number of viewers from two up.
- `src/engine/rows.ts`: `assembleRows(input, date)` covering steps 1, 2 and 4 of `SPEC §6.8`. _For Us_ and every viewer give a film row and a series row, each filled from the candidates of its type. Each row is an ordered list of at most 40 titles, each with its breakdown and the exemplars behind its score (T025). The viewer pairs follow configuration order, films before series. With one viewer there are no shared rows and step 2 is skipped (`SPEC §4.5`).
- The one-row-per-title rule of `SPEC §2.3`: rows fill in board order and skip titles already placed.
- `watchlist_cap` from `SPEC §6.6`, applied as each row is filled.
- `src/engine/params.ts`: `w_taste`, `w_quality`, `w_fresh`, `w_intent`, `w_curator`, `shared_bonus`, `watchlist_cap`, and a new `row_size = 40` (list it in `SPEC §6.8`).
- The backtest engine ranker switches from taste alone to the viewer score over eligible candidates.

**Out**

- MMR and the hard caps (T028). Impressions, decay, cooldown and exploration (T029). _Because You Watched X_ (T030). _This Week's Picks_ and the curator component's data (T036). Writing rows to the database and reasons as text (T031).

## Notes

- `decay` and `curator` are arguments with real formulas behind them in later tickets. Until T029 and T036, callers pass 0 for both. The breakdown still carries the two entries so its shape does not change later.
- Row output types are picked from the `recommendation_items` table type (T011) and the profile types (T022). Ask before adding a standalone type.
- Rows are keyed by a stable id and a title type: one id for the shared pair and the viewer's slug for each viewer pair. Display names ("For Us", "For {name}", "For You") come from configuration and are applied in the manifest by T031; the engine never holds one.
- Nothing branches on a slug or assumes two viewers. The viewer list is an input.
- The ordering is total: ties in score break by IMDb id, so the same input always gives the same rows.
- Start from the weights in `SPEC §6.4`. If the backtest falls with them, adjust the weights in `params.ts` and `SPEC §6.4` inside this ticket and include both tables in the report. Full tuning is T031.
- The backtest needs the real-data database described in T024 Notes. The committed report uses `pnpm backtest --anonymise`.

## Acceptance criteria

- [ ] **AC1**: The viewer score is the weighted sum, and the breakdown accounts for all of it.
  - _Verify (unit):_ `src/engine/score.test.ts`: for a fixture candidate with known components the total matches the hand-computed value, and the breakdown entries sum to the total.
- [ ] **AC2**: The shared score keeps its bound for two viewers and for three.
  - _Verify (unit):_ property test over two, three and four viewer scores: `scoreUs` never exceeds the lowest viewer's score plus the bonus term, and reordering the viewers leaves it unchanged. With two viewers, a fixture title scored 0.9 and 0.1 ranks below one scored 0.5 and 0.5. With three, a title scored 0.9, 0.9 and 0.1 ranks below one scored 0.5 for each.
- [ ] **AC3**: Rows fill in board order and no title appears twice.
  - _Verify (unit):_ `src/engine/rows.test.ts`, with Alex and Sam: a title that tops `score_us` and Alex's score appears in the _For Us_ row of its type and nowhere else, and the viewer rows come out in configuration order, films before series; property test over generated pools: the rows are disjoint, each has at most `row_size` titles, and each is in non-increasing score order.
- [ ] **AC4**: With one viewer there are no shared rows.
  - _Verify (unit):_ `assembleRows` with Alex alone returns a film row and a series row, keyed by Alex's slug, each ordered by viewer score; no shared row exists in the output (`SPEC §9.1`). The same properties as AC3 hold.
- [ ] **AC5**: No ineligible title is ever placed.
  - _Verify (unit):_ property test: with random dismissals and library states, no dismissed title appears in a row serving that viewer, and no title failing `eligible` appears in any row.
- [ ] **AC6**: At most `watchlist_cap` watchlist titles sit in a row.
  - _Verify (unit):_ a fixture with five high-scoring watchlist films yields exactly two in the _For Us_ film row; the other three are not pushed into the same row lower down.
- [ ] **AC7**: The backtest report is included and recall@100 did not fall.
  - _Verify (backtest):_ `pnpm backtest`: engine recall@100 for each viewer is at or above the figure in the later of the T025 and T026 reports. Any weight changed to achieve this is listed with its old and new value.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
