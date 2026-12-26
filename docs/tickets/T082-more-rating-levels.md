---
id: T082
title: "More ways to answer: loved it, it was fine, and like"
type: feat
milestone: M6
epic: E10
depends_on: []
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §5.1", "SPEC §5.3", "SPEC §6.1", "SPEC §6.3", "SPEC §8.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T082: More ways to answer: loved it, it was fine, and like

## Context

On _Rate_, _Liked it_ holds 653 answers and _All-time favourite_ 38, so _Liked it_ covers everything from fine to loved. A seen title that was only all right must be called liked or disliked today, or be skipped and recommended again. On _Tastes_, a person is loved in full or not at all. The maintainer asked for a level between (26 December 2026), and the audit of that day gives the reasons (`.private/decisions/2026-12-26-recommender-audit.md`).

## Scope

**In**

- _Rate_, seen answers: _All-time favourite_, _Loved it_ (new), _Liked it_, _It was fine_ (new), _Didn't like it_.
- _It was fine_ has the value 0: the title counts as seen and leaves the rows, is neither an exemplar nor an anti-exemplar, and replaces the library value of a finished title.
- _Loved it_ acts as _Liked it_ does, until a scorer uses grades (T076). The page does not promise more.
- _Tastes_: _Like_ (new) between _Fine_ and _Love it_, worth half a _Love it_ (`liked_person_affinity = 0.5`, and the same share for a concept).
- **Asked again** (the maintainer's request, 26 December 2026): each title a viewer answered _Liked it_, and each person, category, universe, studio or channel they answered _Fine_, from before the new levels. The card asks whether that still fits, with the earlier answer selected: one tap keeps it, another answer replaces it. It is a list of its own on _Rate_ and on _Tastes_, with the number left, and goes when it is empty.
- Every place that names the answers: search, _Your answers_, the home page question, export and import, the dossier and the curator brief.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Numbers out of 5 or 10, asking again about any other answer unless human step 1 adds it, and a scorer that uses the grades (T076).

## Notes

- No stored answer changes until the viewer answers again. Until then an older _Liked it_ means "liked or loved, not said which", and the spec says so.
- There are 449 and 204 such titles, so nobody has to finish. The earlier answer counts until then, new questions go on as before, and the titles that shape the present rows most come first.
- Whether an answer was looked at again has to be stored, or a kept one would be asked for ever.
- **Going through old answers must not make them recent.** An answer ages from `updated_at` (SPEC §5.2), so keeping or refining hundreds in one evening would date them all today. Keep the first date for the age.
- Five seen answers and two unseen ones must fit a phone without taking the picture's room (T081).
- A liked and a _less_ person of the same role weight no longer cancel: _less_ wins. That is intended.

## Human steps

1. Decide whether loved people are asked again too, so that some can move down to _Like_.
2. Look at the buttons on a phone before the merge.

## Acceptance criteria

- [ ] **AC1**: Fine means seen and neutral.
  - _Verify (unit):_ such a title leaves the viewer's rows and the shared ones, is in neither set of the profile, and replaces a +0.9 from the library.
- [ ] **AC2**: A like is half a love.
  - _Verify (unit):_ for a person and for a concept, with _less_ and _never_ as before.
- [ ] **AC3**: Nothing else moves.
  - _Verify (db):_ on a copy of the real library, the rows before and after the migration are the same.
- [ ] **AC4**: The answers travel.
  - _Verify (cli):_ an export and import of every level gives the same rows, and a file from before still imports.
- [ ] **AC5**: It fits a phone.
  - _Verify (browser):_ at 390×844 and 375×667, every answer in reach with no scrolling that was not there before.
- [ ] **AC6**: Old answers are asked again, once.
  - _Verify (browser):_ the earlier answer is selected, one tap keeps it, and the title does not come back, also after a reload and an undo. An answer given after the new levels is never asked again.
- [ ] **AC7**: Looking again changes no age.
  - _Verify (unit):_ a kept answer leaves the profile as it was, and a refined one keeps its age.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
