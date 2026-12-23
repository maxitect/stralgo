---
id: T030
title: Because You Watched X
type: feat
milestone: M3
epic: E6
depends_on: [T027]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §2.3", "SPEC §6.8", "SPEC §6.1", "SPEC §6.9", "SPEC §9.1"]
skills: []
---

# T030: Because You Watched X

## Context

The last row of `SPEC §2.3` answers a different question from the others: what sits closest to one title the household just finished and liked. It is filled last, from whatever the earlier rows left.

## Scope

**In**

- `src/engine/rows.ts`: `pickAnchor(libraryItems, date)` and step 5 of `SPEC §6.8` inside `assembleRows`.
- Anchor candidates: titles finished within `because_window_days` with kind `watched`, `rewatched`, `completed` or `committed`, ordered by engagement, then by `lastWatched`.
- Rotation by date: the anchor is taken from the top `because_rotation_size` candidates, indexed by the day number, so consecutive days differ whenever two or more qualify.
- The row itself: the anchor's nearest neighbours by cosine similarity that pass `eligible` and are not already placed, at most `row_size`, in similarity order. Each carries the similarity in its breakdown and the anchor as its exemplar.
- `src/engine/params.ts`: `because_window_days`, and a new `because_rotation_size = 3`. List it in `SPEC §6.8`, with one sentence on how the rotation is derived.

**Out**

- The row's catalog in the manifest and its reason text (T031). Diversity and exploration inside this row beyond what `assembleRows` already applies (T028, T029).

## Notes

- `SPEC §6.8` says the same X is not used two days running and names no place to remember yesterday's X. Deriving the choice from the date keeps the engine pure and needs no column. With a single qualifying title the same anchor repeats; that is accepted.
- The row serves the viewers in the anchor's audience, and dismissals apply for them: a row built from a title whose audience is Alex alone serves Alex. With one viewer configured, every anchor's audience is that viewer.
- The row exists for any number of viewers. Nothing here reads a slug or counts viewers.
- The anchor is in the library, so eligibility already keeps it out of its own row. Assert it anyway.
- A catalog's name lives in the manifest, which clients cache. Do not plan on the row title naming X each day. The anchor's name reaches the viewer through each title's reason; T031 wires that and checks T004's finding on manifest caching.
- No qualifying anchor gives an empty row. The other rows are unaffected.
- This row does not enter the per-viewer ranking, so the backtest figures must not move.

## Acceptance criteria

- [ ] **AC1**: The anchor is the best-engaged title finished inside the window.
  - _Verify (unit):_ `src/engine/rows.test.ts`: with one qualifying title it is chosen; a title finished 61 days before the date is never chosen and one finished 60 days before is; a dropped or in-progress title is never chosen.
- [ ] **AC2**: The anchor rotates and is deterministic.
  - _Verify (unit):_ property test: for any library with two or more qualifying titles and any date, the anchors for that date and the next differ; the same date and library always give the same anchor.
- [ ] **AC3**: The row holds the anchor's eligible neighbours, in order, with no overlap.
  - _Verify (unit):_ on a fixture pool the row is in non-increasing cosine similarity to the anchor, has at most `row_size` titles, contains no title placed in _For Us_ or in a viewer row, contains no title failing `eligible`, and does not contain the anchor. The test runs with Alex and Sam and with Alex alone; with Alex alone the output is Alex's row and this one.
- [ ] **AC4**: Each title in the row points at the anchor.
  - _Verify (unit):_ every item's exemplar is the anchor and its breakdown holds the similarity value. With Alex and Sam, a title dismissed for Sam is absent when the anchor's audience includes Sam and present when the anchor's audience is Alex alone.
- [ ] **AC5**: With nothing finished in the window the row is empty and the rest is untouched.
  - _Verify (unit):_ `assembleRows` on a fixture with no recent finish returns an empty _Because You Watched_ row, and every other row equals the output of the same call before this ticket's change (snapshot from T027's fixture).
- [ ] **AC6**: The backtest report is included and recall@100 is unchanged.
  - _Verify (backtest):_ `pnpm backtest`: the engine row for each viewer equals the row in the report of the previous merged ticket (T027, T028 or T029).
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
