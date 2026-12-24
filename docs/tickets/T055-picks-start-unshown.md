---
id: T055
title: "A curator pick starts its week as if never shown"
type: fix
milestone: M4
epic: E7
depends_on: [T036, T052, T054]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §6.6", "SPEC §6.8", "SPEC §7.3", "SPEC §9.4"]
skills: []
---

# T055: A curator pick starts its week as if never shown

## Context

A title shown on ten days rests for 45, and curator picks are not exempt (`SPEC §6.6`). In the replay of T054, about 400 titles reached that rest within 45 days, and they are the titles the engine ranks highest, so the curator is likely to pick some of them. Such a pick is ineligible on the day it is made, and one already shown on several days can go to rest within its week. Each run is paid for. The brief cannot list 400 resting titles within its length limit, so the engine has to handle it.

## Scope

**In**

- For a valid pick of the current curator run, only the days shown from the day of that run on count, in the configured timezone, for both decay and cooldown. The current run is the one that fills _This Week's Picks_.
- When a newer successful run replaces it, the title's whole history counts again.
- `SPEC §6.6`, and check 3 of `SPEC §9.4`, which gains the exception. The same exception in AC4 of T041.

**Out**

- The values of decay and cooldown, and every other eligibility rule.
- The brief, the prompt and the validation of picks.
- Picks that rest because one run stays current for more than ten shown days.

## Notes

- The engine stays pure: the day of the run reaches it as data, like the impressions.
- `impressions` is append-only: nothing is deleted or rewritten.
- To undo this, revert the pull request.

## Acceptance criteria

- [ ] **AC1**: A resting title that the current run picks is eligible again.
  - _Verify (unit):_ a title shown on ten days before the run is eligible and has no decay on the day of the run when it is a pick, and is in cooldown when it is not.
- [ ] **AC2**: A pick still rests on its own showings.
  - _Verify (unit):_ a pick shown on ten days from the day of the run on is in cooldown the day after the tenth.
- [ ] **AC3**: The exception ends with the run.
  - _Verify (unit):_ once a newer successful run without the title is current, the state of the title is the one its whole history gives. A failed newer run changes nothing.
- [ ] **AC4**: The rows show it.
  - _Verify (db):_ on seeded synthetic data, `pnpm job rebuild` places a picked title that was resting in _This Week's Picks_, with one viewer and with two. The same data without the pick leaves the title out of every row.
- [ ] **AC5**: The backtest is unchanged.
  - _Verify (backtest):_ the engine's figures equal those before the change.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
