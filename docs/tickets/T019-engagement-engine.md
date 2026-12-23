---
id: T019
title: Engagement engine and recency weight
type: feat
milestone: M2
epic: E5
depends_on: [T008, T018]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §1.4", "SPEC §5.1", "SPEC §5.2", "SPEC §9.1", "SPEC §10.5"]
skills: []
---

# T019: Engagement engine and recency weight

## Context

Stremio stores no ratings, so every signal is read from how a title was watched. This ticket turns a library item into an engagement value and kind (`SPEC §5.1`) and a recency weight (`SPEC §5.2`). Profiles (T022), the Label page (T021) and eligibility (T026) all consume it.

## Scope

**In**

- `src/engine/engagement.ts`: `engagement(item, snapshots, episodes, today)` for films and series, returning a value in `[-1, 1]` and a `kind`, covering every row of both tables in `SPEC §5.1`, the film `unfinished` case and the series `rewatched` case.
- `recencyWeight(engagement, ageDays)` per `SPEC §5.2`.
- `src/engine/params.ts`: `film_stale_days`, `series_stale_days`, `positive_half_life_days`, and a named entry for every other threshold and value in the `SPEC §5.1` tables.
- Synthetic fixtures: one library item per kind, with episode lists for the series, under `fixtures/`. Extend T003's `fixtures/stremio/library.json` where it already has the case.
- A test that runs the engine over the real capture in `.private/stremio/` when the file is present, and is skipped when it is absent, so CI stays green.

**Out**

- Loading rows from the database (T022). The episode table and its ingest (T018). Exemplar and anti-exemplar sets (T022). The `watchlist` intent component and eligibility (T026). "Seen elsewhere" engagements (T037).

## Notes

- Input types are picked from the Drizzle tables (`library_items`, `library_snapshots`, `series_episodes`). `series_episodes` comes from T018. Do not declare a standalone episode type.
- The series `rewatched` rule compares the item with its earlier state, which is why the signature in `SPEC §5.1` takes the item's snapshots.
- Engagement is a property of a library item and knows nothing of viewers. Who the title belongs to is applied in T022.
- `SPEC §5.1` leaves three things open. Decide each, test it, and write it into the SPEC in this PR: whether season 0 counts towards `depth`; the `drifted` value outside depth 0.1 to 0.9 (clamp); the age of a `watchlist` item, which has no `lastWatched` (use the date it was added).
- `SPEC §5.2`: after the first year a negative engagement decays with age counted from day 365, so the weight has no jump. State that in the SPEC.
- `today` is always an argument. Use T003's bitfield decoder for watched episodes.
- The real capture stays in `.private/` (`SPEC §10.5`). Reports on it give counts per kind only, never titles.

## Acceptance criteria

- [ ] **AC1**: Every kind in `SPEC §5.1` has a fixture and returns its value.
  - _Verify (unit):_ `src/engine/engagement.test.ts` has one named test per kind (seven for films including `unfinished`, seven for series including `rewatched`); each asserts the kind and the value.
- [ ] **AC2**: The boundaries fall on the right side.
  - _Verify (unit):_ tests at `c` equal to each film threshold, at exactly `film_stale_days` and `series_stale_days`, at S1E3 and S1E4 for `dropped_early`, at 5 and 6 aired episodes, and at 2 and 3 seasons for `committed`.
- [ ] **AC3**: The value is always in range.
  - _Verify (unit):_ a property test over generated items and dates shows a value in `[-1, 1]` and a kind from the known set, with no throw.
- [ ] **AC4**: The recency weight matches `SPEC §5.2`.
  - _Verify (unit):_ a positive engagement weighs 1 at age 0 and 0.5 at `positive_half_life_days`; a negative one weighs 1 at 365 days and 0.5 at 365 plus the half-life; the weight never rises with age.
- [ ] **AC5**: The real library classifies cleanly.
  - _Verify (cli):_ with the capture present, `pnpm test src/engine/engagement.real.test.ts` passes and prints a count per kind that sums to the number of items with a `tt` id.
- [ ] **AC6**: The engine stays pure and no number is inlined.
  - _Verify (code):_ `grep -rnE "new Date\(\)|Date\.now" src/engine` returns nothing; `pnpm lint` passes the engine import rule; every threshold and value used in `engagement.ts` is read from `params.ts` and listed in `SPEC §5.1` or `§5.2`.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
