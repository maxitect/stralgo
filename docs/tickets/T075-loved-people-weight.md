---
id: T075
title: "Loved people fill half as much of a viewer's own rows"
type: fix
milestone: M5
epic: E6
depends_on: [T070]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.3", "SPEC §6.3", "SPEC §6.4", "SPEC §11"]
skills: []
---

# T075: Loved people fill half as much of a viewer's own rows

## Context

T070 measured the rows with the viewers' real answers. Titles of loved people take 16 of the first 20 places of one viewer's own rows and 11 of the other's. The maintainer chose to halve their weight (26 December 2026), which gives about 12 and 6.

## Scope

**In**

- A loved person counts half of what they do now.
- `SPEC` §6.4 with the new value, and a decision row in §11.

**Out**

- What `less` and `never` do for a person, the concepts, and every other weight.

## Notes

- `w_people` carries both the loved side and the _less_ side. Halving it alone would weaken _less_ too, which nobody asked for: keep the effect of _less_ as it is, with the parameters that exist if possible.
- The curator, the reasons shown under a title and the Rows page read the same part of the score: check that they still agree.

## Acceptance criteria

- [ ] **AC1**: Loved people take fewer places.
  - _Verify (db):_ on a copy of the real library with the real tastes, titles of loved people in the first 20 places of the own rows, before and after: near 16 and 11 before, 12 and 6 after.
- [ ] **AC2**: _Less_ and _never_ do what they did.
  - _Verify (unit):_ the part of the score of a _less_ person is the same as before. _Verify (db):_ no title of a _never_ person in a row.
- [ ] **AC3**: Nothing else changes.
  - _Verify (db):_ with no answers about people, a rebuild gives the same rows as before.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
