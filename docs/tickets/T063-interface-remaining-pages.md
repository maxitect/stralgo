---
id: T063
title: "Interface: the remaining pages, and the old ones go"
type: feat
milestone: M6
epic: E10
depends_on: [T062]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.1", "SPEC §10.2"]
skills: []
---

# T063: Interface: the remaining pages, and the old ones go

## Context

After T062 two kinds of page live side by side. This ticket moves the rest and removes the old kind.

## Scope

**In**

- Label, People, Dismiss, Dossier, Rows and Stats in the new front end, in the approved design, doing all they do today (`SPEC §8.3`).
- Rows shows posters and reasons first, with the score breakdown one tap away.
- The old pages, their styles and scripts are removed, and `hono/jsx` with them if nothing else uses it.
- The README's screenshot section gains one of the new pages, with synthetic titles. `deploy/README.md` follows.

**Out**

- New features on these pages. The guided setup: T064.

## Notes

- Large pages (Rows, Label) must stay quick on a phone: measure on a copy of the real library, and report timings only.
- Each page's existing tests say what it promises: carry every one over, to the API or to the page.

## Acceptance criteria

- [ ] **AC1**: Each page does what it did.
  - _Verify (api):_ every behaviour that the old tests covered has a passing test; the report maps old to new. _Verify (browser):_ one run through each page at 390 px, with one viewer and with two.
- [ ] **AC2**: Nothing of the old pages is left.
  - _Verify (code):_ no old page, style or script remains, and old addresses lead to the new pages.
- [ ] **AC3**: They match the design.
  - _Verify (browser):_ screenshots in light and dark, and no serious accessibility fault.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
