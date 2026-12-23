---
id: T025
title: Taste match
type: feat
milestone: M3
epic: E6
depends_on: [T024, T047]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.2", "SPEC §5.3", "SPEC §9.1", "SPEC §9.2"]
skills: []
---

# T025: Taste match

## Context

Taste carries more than half of the viewer score (`SPEC §6.4`). This ticket builds it alone and puts the first engine figure beside the baselines, so the embeddings and profiles are judged before anything is layered on top.

## Scope

**In**

- `src/engine/score.ts`: `like`, `dislike` and `taste` per `SPEC §6.2`, taking a viewer profile (T022) and a candidate vector. Neighbour weights are the exemplar weights from the profile.
- `dislikeThreshold(profile)`: the percentile of exemplar-to-anti-exemplar similarity named in `SPEC §6.2`.
- `rescaleTaste`: percentile rank across the pool, per viewer, to `[0, 1]`.
- The exemplars behind each score (the `like_neighbours` nearest), returned in order of their share of `like`, for the reason in `SPEC §6.9`.
- A comparison in the backtest of how much of the history feeds one score: `like_neighbours` at 5, 10 and 20, and every exemplar. Keep the value with the best recall@100, by the rule of T031's Notes (it helps at least one viewer and hurts none); on a tie keep 5. Write the figures and the choice in `SPEC §6.2`.
- `src/engine/params.ts`: `anti_weight`, plus three new tunables for values the spec gives as numbers: `like_neighbours = 5`, `dislike_neighbours = 3`, `dislike_threshold_percentile = 0.9`. List them in `SPEC §6.2`.
- The engine ranker registered in `src/backtest/run.ts`: ranks the pool by rescaled taste.
- `SPEC §11` row D11: the engine's first result, beside the baselines from T024.

**Out**

- Quality, freshness, intent and eligibility (T026). The weighted viewer score (T027). Writing reasons to rows (T031).

## Notes

- The engine receives vectors as arguments. Similarity is computed in TypeScript over typed arrays; no pgvector query happens inside `src/engine/`.
- The pool is 20,000 to 50,000 vectors and the `app` and `scheduler` containers are sized at 768 MB each (`SPEC §10.6`). Record the peak memory of `pnpm backtest` in the report. If it nears the cap, say so under follow-ups; the fix belongs to T031.
- A profile with no exemplars gives `taste = 0` and no nearest exemplar. A profile with no anti-exemplars gives `taste = like`.
- Ties in the percentile rank share the same value, so two identical vectors never get different scores.
- Every function takes one viewer's profile. Rescaling is per viewer, so one viewer's values never depend on another viewer's profile or on how many viewers are configured.
- The backtest needs the real-data database described in T024 Notes. The committed report uses `pnpm backtest --anonymise`.

- Films and series inform each other: neighbours are never filtered by type. The embedded text holds the type (`SPEC §4.6`), which may pull neighbours towards the same type. Report, per viewer, the share of the top 100 whose nearest exemplar is of the other type.

## Acceptance criteria

- [ ] **AC1**: A candidate close to a viewer's exemplars outscores a distant one, and the exemplars behind the score are returned in order.
  - _Verify (unit):_ `src/engine/score.test.ts`, fixture with two exemplar groups: the near candidate's `taste` exceeds the far candidate's, and its first exemplar is the expected fixture title. A film candidate next to a series exemplar has that series among its exemplars.
- [ ] **AC2**: An anti-exemplar counts only above the threshold.
  - _Verify (unit):_ a candidate whose `dislike` is at or below the threshold has `taste` equal to `like`; one above it is lower by `anti_weight` times the excess.
- [ ] **AC3**: The taste properties hold for generated input.
  - _Verify (unit):_ property tests pass: `taste` never exceeds `like`; adding an anti-exemplar never raises `taste`; rescaled values lie in `[0, 1]`; a higher raw taste never gets a lower rescaled value; the same input gives the same output. The suite runs on a one-viewer fixture and on a two-viewer one; Alex's rescaled values are equal in the two.
- [ ] **AC4**: Every number in the formula is a named parameter.
  - _Verify (code):_ `grep -n "anti_weight\|like_neighbours\|dislike_neighbours\|dislike_threshold_percentile" src/engine/params.ts` shows all four, and `SPEC §6.2` lists the three new ones with their starting values.
- [ ] **AC5**: The engine stays pure.
  - _Verify (code):_ `grep -rn "new Date(\|Date.now\|Math.random" src/engine --include=*.ts --exclude=*.test.ts` returns nothing; `pnpm lint` passes the engine import rule.
- [ ] **AC6**: The backtest report is included and the engine row is filled for every viewer.
  - _Verify (backtest):_ `pnpm backtest` shows a recall@100 and median rank on the `engine` row for each configured viewer, and D11 records them. This is the first engine figure, so there is no earlier one to compare. If it is below the best baseline for any viewer, the report says so under Deviations and the orchestrator escalates before T027 starts.
- [ ] **AC7**: The number of neighbours is chosen on evidence.
  - _Verify (backtest):_ the report shows recall@100 and median rank per `viewer-<n>` for 5, 10, 20 and every exemplar, and the share of the top 100 whose nearest exemplar is of the other type. `params.ts` and `SPEC §6.2` hold the chosen value.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
