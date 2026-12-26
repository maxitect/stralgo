---
id: T079
title: "A title marked as watched by hand counts as watched"
type: fix
milestone: M5
epic: E6
depends_on: []
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §1.3", "SPEC §5.1", "SPEC §5.4"]
skills: []
---

# T079: A title marked as watched by hand counts as watched

## Context

People mark titles they saw elsewhere as watched in Stremio. By the source of `stremio-core`, that adds 1 to `timesWatched`, sets `lastWatched` to now and `timeOffset` to 0. It does not set `flaggedWatched`, which is what the engine reads for a film. Run through `engagement()` on 26 December 2026, such a film has the value 0, so it leaves the rows and teaches nothing. A series marked as a whole, with no episode marked, turns from +0.4 to −0.3 once it is stale, so it counts as a mild dislike.

## Scope

**In**

- A film or a whole series marked by hand counts as watched, with no play time needed.
- Such a mark is not dated as a play on the day of the mark: the day says when it was marked and not when it was seen. Decide how it ages, and write the reason in the spec.
- `docs/SPEC.md` §1.3 and §5.1.

**Out**

- Writing to Stremio (T080), and what ratings and plays weigh against each other (T076).

## Notes

- The source read was the development branch, and each app may differ. Take a new capture first and look for marks made by hand. The one of 23 December 2026 holds none; if there is still none, build from the source and say so.
- A film that was played and then abandoned also has counters above 0. It must not become watched.
- Marking a season or an episode sets the bitfield, which is read already.
- `isFinished` in the backtest and the "Who watched this?" question read the same fields. A mark must not become a hidden title of the backtest as if it were a recent watch.

## After the deploy

Nothing here holds up the build or the merge.

1. A film and a whole series marked as watched in Stremio by hand read as watched after the next `sync`.

## Acceptance criteria

- [ ] **AC1**: The fields are known.
  - _Verify (code):_ from a real mark where the capture holds one, else from the `stremio-core` source, with the version read.
- [ ] **AC2**: Marks count.
  - _Verify (unit):_ a marked film and a marked series are positive 3 and 40 days later, and neither ever turns negative.
- [ ] **AC3**: Nothing else moves.
  - _Verify (unit):_ sampled, abandoned and dropped titles keep their kinds. _Verify (db):_ on a copy of the real library, only marked items change kind.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
