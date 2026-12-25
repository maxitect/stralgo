---
id: T060
title: "Tune the engine on real ratings"
type: feat
milestone: M5
epic: E6
depends_on: [T055]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §5.1", "SPEC §6.2", "SPEC §6.4", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T060: Tune the engine on real ratings

## Context

The engine's values were chosen before anyone had rated a title. With 913 real answers loaded (24 December 2026), the engine orders 70% of `viewer-1`'s held-out pairs correctly, against 69% for IMDb votes, and 59% of `viewer-2`'s, against 56% for the best baseline. On favourites over liked titles, the IMDb rating beats it for `viewer-1` (85% against 72%). Nobody can say yet whether ratings help, because the backtest hides other titles once answers are loaded.

## Scope

**In**

- A comparison in `pnpm backtest` that holds the hidden titles, the held-out answers and the ranked pool fixed, and builds the profile once with the visible answers and once without them. It reports recall@100, median rank and opinion order for both.
- Tuning on the ratings: `like_neighbours`, `anti_weight`, `dislike_threshold_percentile`, the weights of the answers (`SPEC §5.1`), `opinion_favourite_weight`, and the weights of quality and taste.
- An interval for each figure, by resampling titles, since the samples are small.
- `src/engine/params.ts`, `SPEC §9.2` and a row in `SPEC §11` with the figures before and after, as ratios.

**Out**

- New signals or formulas: report what the figures suggest, and a new ticket follows. Concepts and people: T058.

## Notes

- Titles that get rated are mostly well known, which favours the votes baseline. Report opinion order within bands of similar votes too.
- A value changes only if it helps at least one viewer beyond its interval and lowers neither viewer's recall@100 or opinion order. Leaving every value as it is counts as a result.
- Tune on part of the answers and confirm on a part that no choice has seen. The values ship as defaults to every instance, so prefer few changes.
- Work on a copy of the real library with the newest export imported. The export is personal data: reports give counts and ratios only.

## Human steps

1. Export the newest ratings (`.private/tools/README.md`), once `viewer-2` has rated more titles, and above all more they did not like.

## Acceptance criteria

- [ ] **AC1**: The comparison is fair.
  - _Verify (unit):_ on synthetic data, the hidden titles, held-out answers and ranked pool are equal in both runs; only the profile differs. An answer to a hidden title never reaches either profile.
- [ ] **AC2**: It says whether ratings help.
  - _Verify (backtest):_ both runs per `viewer-<n>`, with intervals and with the bands of similar votes.
- [ ] **AC3**: Each change is justified.
  - _Verify (backtest):_ a table of the values tried, the choice on the tuning part and its figures on the confirming part. `params.ts` and the spec agree.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
