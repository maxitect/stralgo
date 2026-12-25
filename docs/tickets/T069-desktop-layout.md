---
id: T069
title: "Desktop layout: every page designed for a large window"
type: fix
milestone: M6
epic: E10
depends_on: [T059, T063, T064, T065, T067]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3"]
skills: []
---

# T069: Desktop layout: every page designed for a large window

## Context

The pages were built and checked for the phone. The maintainer finds the phone version great and the desktop version in need of work (25 December 2026). No automatic check caught it: axe, sideways scroll and console errors all pass on a page that is badly laid out, and nobody looked at desktop screenshots of the finished app.

## Scope

**In**

- Every page and state from 900 px up: Home, Rate, Tastes with its three tabs, the verdicts, Label, Rows with its sheet, Stats, People, Not for me, Dossier, More, Accounts, sign-in, first admin, invite, the guided setup, and the empty, loading, error and offline states.
- Known faults, as examples and not as the list:
  - Rate, Tastes and the verdicts: the card stretches to the height of the window, so on Tastes the posters and the name sit at the bottom left while the answers float at mid-height on the right. The question and its answers must read as one group at any height.
  - The "You are answering for" bar touches the navigation.
  - Home is one narrow phone column, where the mock-up has two.
- `docs/design/`: the desktop mock-ups and the guide follow what is built, with rules for wide windows (content width, columns, alignment, vertical placement).

**Out**

- Anything below 900 px. New features. Colours, type and wording.

## Notes

- Start from the desktop mock-ups in `docs/design/`, and improve on them where they do not hold in a tall or wide window. Use the `frontend-design` skill.
- The implementer and the reviewer each open the screenshots and judge them by eye, page by page. The report says what each of them saw and changed. A passing script is no evidence here.
- Use real data shapes: long titles, one to three posters, hundreds of answers, 28 titles to label, 280 titles in Rows. Check with loaded poster images: drawn placeholders hid faults before. Images of real titles stay in the artefacts and are never committed.
- The maintainer approved the desktop views in advance (25 December 2026): do not wait for them. The orchestrator opens the contact sheet in their place, sends back what looks wrong, and shows it to them after the merge.
- Sizes: 900x700, 1280x800, 1440x900, 1700x1050 and 2560x1440, in Chromium and WebKit, light and dark, with and without the "You are answering for" bar.

## Acceptance criteria

- [ ] **AC1**: The phone version does not change.
  - _Verify (browser):_ screenshots of every page at 390x664 and 390x844, before and after, are equal pixel for pixel on the same data.
- [ ] **AC2**: Every page works in a large window.
  - _Verify (browser):_ a contact sheet of every page and state at each size, with the implementer's and the reviewer's remarks for each page. No overlap, no element cut off, and related controls stand together.
- [ ] **AC3**: Nothing else broke.
  - _Verify (browser):_ no serious accessibility fault, no console error, keyboard order follows what is seen, and answering, undo and the sheets work on desktop.
- [ ] **AC4**: The orchestrator has looked.
  - _Verify (browser):_ their remarks on the contact sheet, page by page, each resolved or listed. The report says that the approval was given in advance.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
