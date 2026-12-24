---
id: T054
title: "A title shown once no longer leaves the front of its row"
type: feat
milestone: M3
epic: E6
depends_on: [T029, T031]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.6", "SPEC §9.4"]
skills: []
---

# T054: A title shown once no longer leaves the front of its row

## Context

One shown day costs a title 0.0375 of its score (`decay_max = 0.25`, `decay_rate = 0.85`), which is about the gap between place 1 and place 40 of a row. In a replay of 45 days on a real library, a median of 0 of a row's first 20 titles were there the day before, and 19 of 2,496 titles reached the ten-day cooldown that `SPEC §9.4` describes. With `decay_max = 0.01`, 10 of 20 stay, 411 of 964 titles reach the cooldown, and the mean score of the first 20 is higher (0.745 against 0.709).

## Scope

**In**

- `decay_max = 0.01` in `src/engine/params.ts` and `docs/SPEC.md` §6.6, with the replay's figures for the settings compared, in a short table.
- The tests that rely on a large decay: their setup, not their meaning.

**Out**

- The formula, `decay_rate`, the cooldown and exploration.

## Notes

- The compared settings and the method are in the report of the whole-system check, given in the brief.
- To undo this, set the value back to 0.25.

## Acceptance criteria

- [ ] **AC1**: The parameter has the same value in the code and the spec.
  - _Verify (code):_ `grep -n decay_max src/engine/params.ts docs/SPEC.md`.
- [ ] **AC2**: Decay and cooldown still behave as specified.
  - _Verify (unit):_ the property tests and the simulation of T029 pass; a test shows that a title shown once keeps its place against one that scores 0.01 less, and that a title shown on ten days rests for 45.
- [ ] **AC3**: The backtest is unchanged.
  - _Verify (backtest):_ the engine's figures equal those before the change.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
