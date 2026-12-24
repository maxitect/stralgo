---
id: T049
title: "Because You Watched alternates between films and series"
type: feat
milestone: M3
epic: E6
depends_on: [T030]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.8"]
skills: []
---

# T049: Because You Watched alternates between films and series

## Context

The anchor rotates over the three best-engaged titles of the window (`SPEC §6.8`, T030). A committed series is worth 1.0 and a film watched once 0.9, so three committed series shut every film out. On a real library the anchor was a series on 45 of 46 days, and the row became a third series row.

## Scope

**In**

- `pickAnchor` in `src/engine/because.ts`: keep the best `because_rotation_size` films and the best `because_rotation_size` series apart, and alternate between the two types from day to day. Within a type the order stays as it is: engagement, then `lastWatched`.
- With titles of one type only, the anchor rotates over that type, as before.
- `docs/SPEC.md` §6.8.

**Out**

- The window, the kinds that qualify, and the order and contents of the row. A rating floor for this row.

## Notes

- The rule that consecutive days never share an anchor holds when two or more titles qualify, also when a title enters or leaves the window, and when one type runs out from one day to the next. T030's tests cover the first cases: keep them.
- The anchor stays a pure function of the library and the date.

## Acceptance criteria

- [ ] **AC1**: Films and series take turns.
  - _Verify (unit):_ `src/engine/because.test.ts`: with three committed series and three films watched once, any two consecutive days have one film and one series, and over six days each of the six is the anchor once.
- [ ] **AC2**: One type alone still rotates.
  - _Verify (unit):_ with films only, and with series only, the anchors are those of T030's rule.
- [ ] **AC3**: No anchor repeats on consecutive days.
  - _Verify (unit):_ T030's property test passes on libraries that mix the types, with titles entering and leaving the window.
- [ ] **AC4**: The other rows and the backtest are unchanged.
  - _Verify (backtest):_ the engine's figures equal those before the change. _Verify (cli):_ on a copy of the real library, the report gives the number of film and series anchors over the last 46 days, before and after.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
