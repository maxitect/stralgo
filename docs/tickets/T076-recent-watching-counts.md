---
id: T076
title: "Recent watching counts beside hundreds of ratings"
type: feat
milestone: M5
epic: E6
depends_on: [T070, T071]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §5.1", "SPEC §6.2", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T076: Recent watching counts beside hundreds of ratings

## Context

Ratings make the engine better at telling liked from disliked and worse at finding what is watched next. For `viewer-1`, 17 of the 45 next watches were in the top 100 without the ratings and 7 with them, while the order of liked over disliked rose from 0.58 to 0.77. For `viewer-2` it is 8 and 4 of 30, which may be chance (T070).

T070 showed that the number of answers does it and no single kind of answer. The likely mechanism was read from the code and not tested: taste picks the nearest liked titles by similarity alone, and weight and age only enter their mean. Hundreds of rated titles from any year then crowd out the few that were watched lately.

## Scope

**In**

- Test the mechanism first: does recent watching lose its place among the nearest titles, and does the loss come from there?
- At most four candidate changes to how taste is built, each with its reason, written down before any figure. For instance a part of the nearest places kept for recent watches, weight and age used when picking them, or two tastes, one from watching and one from ratings, joined in the score.
- Adopt one only if it wins back next watches and costs no measurable order of liked over disliked. Otherwise change nothing and say so.
- `SPEC` §5.1 and §6.2 where the method changes, and a decision row in §11.

**Out**

- The vectors (T071), the other parts of the score, and what the rating pages ask.

## Notes

- Use T070's splits (`src/backtest/splits.ts`, `full.ts`). Quarter 1 and the reserved eighth have been read by T070 and T071. New answers given since are the only blind ones: export the ratings and tastes again, and seal the new part.
- T070 tried two simple fixes. Leaving out the likes on titles never played won back 7 of 10 and cost much of the order; a mean of both won back 5 for one viewer and none for the other. Do not repeat them.
- The audit of 26 December 2026 (`.private/decisions/2026-12-26-recommender-audit.md`) argues for two of the four candidates. One is a score in which every near title counts by its closeness, weight, age and grade, pulled to neutral where few are near. The other is a separate term for closeness to titles watched recently, with the taste from answers left as it is; the mean of T070 diluted that instead.
- `nearest` in `src/engine/score.ts` picks ten titles by similarity alone, then takes a weighted mean. So the grade of an answer hardly acts, and a finer grade (T082) helps no row until this changes.
- The samples are small: 45 and 30 watches. Use more windows further back where the history allows, and say what size of gain could be seen at all.

## Human steps

1. Export the newest ratings, labels, verdicts and tastes (`.private/tools/README.md`).

## Acceptance criteria

- [ ] **AC1**: The cause is tested.
  - _Verify (backtest):_ figures that confirm or rule out the mechanism above.
- [ ] **AC2**: The candidates had a fair test.
  - _Verify (backtest):_ the candidates and the rule for "better" were committed before any figure; hits and order per viewer with intervals, and the reviewer's own code agrees.
- [ ] **AC3**: What was adopted holds on answers nobody had seen.
  - _Verify (backtest):_ one reading of the sealed part, at the end.
- [ ] **AC4**: The rows stay good.
  - _Verify (db):_ the finished rows before and after: titles changed, and titles rated liked and disliked in the first 20.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
