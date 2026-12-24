---
id: T052
title: "This Week's Picks is filled before the other rows"
type: feat
milestone: M4
epic: E7
depends_on: [T036]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §2.3", "SPEC §6.8"]
skills: []
---

# T052: This Week's Picks is filled before the other rows

## Context

Rows fill in board order and a title appears once, so _For Us_ takes the curator's best shared picks before their own row is filled. On a real library with synthetic picks, the row held a median of 0 to 2 titles on the day of the run (T036's report). The household pays for these picks and is told to look for them there.

## Scope

**In**

- `assembleRows`: the picks row is filled first. The order of the rows on the board and in the manifest stays as it is.
- `docs/SPEC.md` §2.3 and §6.8: the filling order, apart from the board order.
- T036's hand-back steps and `deploy/README.md`, where they say that the row fills up over the week.

**Out**

- Which picks qualify, the median rule, the order inside the row, decay, cooldown and exploration.

## Notes

- With no picks, or with the curator off, every other row must be the same as before.
- A pick that the median rule removes stays a candidate for the other rows, with the curator's sentence as its reason (`SPEC §6.9`).
- _For Us_ still fills to `row_size`: it takes the next titles.
- To undo this, revert its one pull request.

## Acceptance criteria

- [ ] **AC1**: A pick that tops the shared score is in the picks row and in no other.
  - _Verify (unit):_ `src/engine/rows.test.ts`, with two viewers and with one; the rows come out in board order.
- [ ] **AC2**: A pick removed by the median rule can still be placed elsewhere.
  - _Verify (unit):_ same file.
- [ ] **AC3**: Without picks nothing changes.
  - _Verify (unit):_ the rows equal those of the same call before the change. _Verify (backtest):_ the engine's figures are equal.
- [ ] **AC4**: The row is full on the day of the run.
  - _Verify (cli):_ on a copy of the real library, with 15 synthetic picks from the best 300, 1000 and 3000 titles by shared score, the report gives the size of the picks row on the first day, before and after, and the size of the _For Us_ rows. Counts only.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
