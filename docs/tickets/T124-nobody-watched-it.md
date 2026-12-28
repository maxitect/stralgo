---
id: T124
title: "Who watched what: nobody"
type: feat
milestone: M6
epic: E10
depends_on: [T104, T115, T123]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.5", "SPEC §5.1", "SPEC §5.4", "SPEC §6.1", "SPEC §8.3", "SPEC §10.3"]
skills: [pg-trigger]
---

# T124: Who watched what: nobody

## Context

_Who watched what_ lets the household name one viewer, several or all, and never none. Some titles there were not watched by anybody: opened to check that they play, left running, or only added to the library. The first labelling pass asked about every library title, so those had to be given to somebody. The maintainer asked for a way to say that no one watched it (28 December 2026).

In the maintainer's local copy (library of 23 December, labels of 26 December 2026), 36 of the 141 labelled titles hold no watch by the rules of today: 32 were never played, and 4 were only looked at.

## Scope

**In**

- **_Nobody_ is an answer to "who watched it?"**, beside the viewers, on _Who watched what_ (to label and labelled), in Home's question and the bell's, and where _I didn't watch this_ asks who did.
- **What it means**: the play counts as a look does (5.1). It is no watch of anybody's, says nothing about taste, and does not keep the title out of the rows. Every viewer is offered every answer on _Rate_.
- **It is a stored answer**, apart from "not labelled yet": the title is not asked about again, on Home, in the bell or on _From the library_.
- **A later play asks again**: once the title is watched after the answer, more than a look, the household is asked who watched, as for a new title.
- **It can be changed and undone** as any other label can.
- **The list shows what needs a look**: on _Who watched what_, labelled titles that were never played or only looked at stand in a group of their own, so that they can be gone through. No label is changed without a person.
- The export and the import of labels carry it, and a file from before still imports.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Removing a title from the Stremio library, or erasing what was played there.
- Changing labels by rule.
- Households of one viewer, who have no labels.

## Notes

- **An empty audience is refused today**, by `min(1)` in `src/api/schema/label.ts`, by `writeManualAudience`, and by the two triggers of `0008_strict_3nf_reload.sql`. The new answer must not weaken that rule for the others: the database has to tell "nobody" from an audience that lost its viewers by mistake, and refuse a "nobody" that names somebody.
- **`readAudiences` joins the viewers**, so an audience with none reads as no label: the title would be asked about again and count at half weight for everybody. The same reading is right for a label whose viewers are all deactivated (4.5). Go through every use of `readAudiences`, `readLabels` and `titleAudienceViewers`.
- If a value is added to the enum `audience_source`, PostgreSQL does not let the same transaction use it, and the migrations may run in one.
- The previous version serves for a minute during the migration: say what it does with such a row.
- **Ratings.** Where a viewer has rated the title as seen, that rating is their own word and may be of a watch elsewhere. Keep it, and say on the page that it stays.
- **Stremio.** An audience named by a person counts as seen by the household where the film was played as a watch, so it can mark the film there. With _Nobody_ it is not seen, for the marks and the likes, unless a viewer rated it as seen. What was played is never erased (T115).
- The guess never proposes _Nobody_, and such titles teach the guess nothing.
- On a small phone the extra button must not push the question's buttons out of sight (T120).
- Test with two viewers and with three.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer goes through the group of titles never played or only looked at, and answers _Nobody_ where it is true.

## Acceptance criteria

- [ ] **AC1**: Nobody can be said, everywhere the question is asked.
  - _Verify (browser):_ at 390×844 and 375×667, on _Who watched what_, on Home, in the bell and after _I didn't watch this_. It is saved, shown as _Nobody_, changed to Alex and undone.
- [ ] **AC2**: The database keeps the two apart.
  - _Verify (db):_ an audience of viewers with none is refused at commit, "nobody" with a viewer is refused, and "nobody" alone is stored.
- [ ] **AC3**: It is no watch.
  - _Verify (unit):_ a finished film that nobody watched is in no viewer's profile, may enter each viewer's rows and the shared ones, and offers every answer to each. A rating that a viewer gave stays and counts.
- [ ] **AC4**: It is not asked again, until it is watched.
  - _Verify (unit):_ no question on Home, in the bell or on _From the library_ after the answer, nor after a later look. A later watch asks who.
- [ ] **AC5**: Stremio follows.
  - _Verify (unit):_ no mark or like is sent for such a title unless a viewer rated it as seen, and no play time or count from a real play is changed.
- [ ] **AC6**: The labels travel.
  - _Verify (cli):_ an export and an import give the same labels, _Nobody_ included, and a file from before imports.
- [ ] **AC7**: Nothing moves by itself.
  - _Verify (db):_ on a copy of the real library, labels and rows are the same before and after the migration.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
