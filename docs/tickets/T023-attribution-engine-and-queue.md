---
id: T023
title: Attribution engine, `attribute` job and the one-tap queue
type: feat
milestone: M2
epic: E5
depends_on: [T022]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §2.1", "SPEC §4.5", "SPEC §5.4", "SPEC §8.3", "SPEC §9.4", "SPEC §10.4"]
skills: []
---

# T023: Attribution engine, `attribute` job and the one-tap queue

> Closed on 25 December 2026 without merging: its accuracy target cannot be met (AC6). T067 asks the household instead.

## Context

The bootstrap labels cover today's library. Every title watched from now on needs an audience with no manual upkeep (`SPEC §2.1`, goal 2). This ticket adds the attribution engine of `SPEC §5.4`, the job that applies it, and the queue for the cases it is unsure of. It carries the last M2 exit criterion.

## Scope

**In**

- `attribute(title, profiles)` in `src/engine/attribution.ts`: pure, following the three steps of `SPEC §5.4` for any number of viewers, returning an audience (a non-empty set of viewers) and a confidence. It uses `attribution_margin` and `attribution_confidence` from `src/engine/params.ts`, plus named parameters for the neighbour count and for the constants of the confidence function.
- `leaveOneOut(labelled titles)` in the engine: for each manually labelled title, attribute it from profiles built without it, and return accuracy and coverage at a given confidence.
- `scripts/attribution-loo.ts`: runs the leave-one-out on the local database and prints a table of confidence threshold, coverage and accuracy. Counts and percentages only.
- `src/jobs/attribute.ts`, registered as `attribute`: for each library title that has a vector and no `title_audiences` row, write an `auto` audience at or above `attribution_confidence`, otherwise a `guess`. It never changes a `manual` title, skips and counts titles with no vector yet, and records a `job_runs` row with counts (auto, queued, skipped).
- With one viewer configured the job writes nothing and succeeds: there is no attribution (`SPEC §4.5`).
- The queue on the Label page: titles whose source is `guess`, each answered with one tap through T021's `POST` route and its viewer controls. The admin index shows the queue length.
- `attribute` added to the schedule definition T013 created, after `embed` (`SPEC §10.4`). The `scheduler` container runs it; this ticket adds no unit file and no host timer.

**Out**

- The audience tables and their write guards (T020, T044). The bootstrap guesser and the Label page itself (T021). Profiles (T022). Any alert for a growing queue (T039).

## Notes

- Step 1 of `SPEC §5.4` draws each viewer's exemplars only from titles labelled for that viewer alone. A title shared by two or more viewers takes no part in any `a_v`.
- Step 2 keeps every viewer within `attribution_margin` of the highest `a_v`, so the audience can be one viewer, several or all of them. Nothing compares slugs or assumes two viewers.
- `SPEC §5.4` defines confidence from the gap between the viewers kept and the viewers left out. When every viewer is kept there is no gap. Decide how confidence is computed from the level alone in that case, test it, and record it in `SPEC §5.4`.
- `attribution_confidence` stays at its SPEC value. Reach the exit criterion by calibrating the confidence function, and commit its constants to `params.ts` and `SPEC §5.4`. If the criterion cannot be met, report `BLOCKED` with the leave-one-out table; do not lower the threshold or relax the test.
- AC6 runs on a local database holding the real library with production labels loaded through `pnpm labels:import` (T021). The report holds the table of percentages and nothing else from that database.
- The job is idempotent: a title that already has a row, of any source, is left alone.

## Acceptance criteria

- [ ] **AC1**: The rules of `SPEC §5.4` hold with two viewers.
  - _Verify (unit):_ `src/engine/attribution.test.ts`, on synthetic vectors with Alex and Sam: a title close to Alex's exemplars alone returns Alex; one close to each within `attribution_margin` returns the two of them; one far from every exemplar returns a confidence below `attribution_confidence`.
- [ ] **AC2**: The same rules hold with three viewers.
  - _Verify (unit):_ with a third viewer added to the test's inputs: a title within the margin for two viewers and well below it for the third returns exactly those two; a title within the margin for all three returns all three; reordering the viewers in the input leaves the audience unchanged.
- [ ] **AC3**: Confidence is monotone.
  - _Verify (unit):_ a property test over two and three viewers shows confidence never falls when the gap between the viewers kept and the viewers left out grows at a fixed level, nor when the level rises at a fixed gap, and stays within `[0, 1]`.
- [ ] **AC4**: The job labels, queues and respects manual labels; with one viewer it does nothing.
  - _Verify (unit):_ `src/jobs/attribute.test.ts` on the seeded fixtures: a clear title gets source `auto`, an unclear one `guess`, a title with no vector gets no row, and an existing `manual` title is unchanged. With the single-viewer configuration the job succeeds, reports zero for every count and leaves `title_audiences` empty. _Verify (cli):_ `pnpm job attribute` run twice leaves `title_audiences` counts equal before the second run and after it.
- [ ] **AC5**: A queued title is answered with one tap.
  - _Verify (api):_ `curl -s http://localhost:5023/<token>/admin/label` lists the `guess` title from AC4 in the queue; one `POST` with an audience turns its audience's source to `manual`, and the next `GET` no longer lists it.
- [ ] **AC6**: Leave-one-out meets the PLAN M2 exit criterion.
  - _Verify (cli):_ `pnpm tsx scripts/attribution-loo.ts` prints, at `attribution_confidence`, an accuracy of at least 90% and a coverage of at least 50% of the manually labelled titles.
- [ ] **AC7**: A new library title is labelled or queued within one run (`SPEC §9.4`, check 2).
  - _Verify (db):_ after inserting a synthetic library title with a vector and running `pnpm job attribute`, `title_audiences` holds its row with source `auto` or `guess`, `title_audience_viewers` holds at least one viewer for it, and the latest `job_runs` row for `attribute` reports success. _Verify (code):_ the schedule definition T013 created lists `attribute` after `embed`.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
