---
id: T048
title: "Interest answers give way to a later play"
type: feat
milestone: M3
epic: E5
depends_on: [T047]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §5.1", "SPEC §5.3", "SPEC §6.1"]
skills: []
---

# T048: Interest answers give way to a later play

## Context

A viewer's own answer replaces the library value for good (`SPEC §5.1`, T047). That is right for _favourite_, _liked_ and _didn't like_, which judge a title the viewer has seen. _Interested_ and _not interested_ are about a title not yet seen: once it is played, what happened says more. Today a title answered _interested_ and then finished stays at 0.4 instead of 0.9, and one then abandoned still counts as liked.

## Scope

**In**

- `src/engine/profile.ts`: for a viewer in the title's audience, an `interested` or `not_interested` answer gives way to the library value when the title was played after the answer. The value, the kind and the date are then the library's.
- `docs/SPEC.md` §5.1 and §5.3: the rule.

**Out**

- The other answers, the skip, and the "seen before" mark. Eligibility: a played title already leaves the rows through the library. Any change to the stored answer.

## Notes

- "Played after the answer" compares the time the engine already uses to date the play with the time of the answer. A play before the answer changes nothing, and neither does an item that was only opened.
- `lastWatched` is also set on titles that were never played: use the engagement kind, not the date alone.
- A play counts only for a viewer in the audience. An unlabelled title weighs `unconfirmed_audience_weight`, as before, so an answer there stands until the title is labelled.
- With no answers, every profile and backtest figure stays the same.

## Acceptance criteria

- [ ] **AC1**: A later play takes over, for these two answers alone.
  - _Verify (unit):_ `src/engine/profile.test.ts`: _interested_ then finished gives the finished value and date; _interested_ then abandoned gives an anti-exemplar; _not interested_ then finished gives an exemplar; _liked_ then abandoned stays liked; a play before the answer changes nothing.
- [ ] **AC2**: It holds for the viewer who watched.
  - _Verify (unit):_ a title labelled for Sam alone and finished after Alex's _interested_ leaves Alex's value as it was; so does an unlabelled one.
- [ ] **AC3**: Nothing changes without answers.
  - _Verify (backtest):_ the figures equal those before the change.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
