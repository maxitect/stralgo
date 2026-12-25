---
id: T061
title: "Interface design: clickable mock-ups to approve"
type: docs
milestone: M6
epic: E10
depends_on: [T057]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §2.2", "SPEC §8.3"]
skills: []
---

# T061: Interface design: clickable mock-ups to approve

## Context

The admin pages were specified as functional and plain, and each carries its own few lines of CSS. The product depends on viewers enjoying answering, and other households will judge it by these pages. The maintainer decided on 25 December 2026 that it gets a proper interface. This ticket settles how it looks and flows before any of it is built.

## Scope

**In**

- Clickable mock-ups in `docs/design/`, as static HTML that opens from the disk, with synthetic titles and the viewers Alex and Sam.
- Screens: home, Rate, Tastes, Rows, one form page (Dossier), one list page (Dismiss) and the guided setup of T064. Signing in, creating the admin, accepting an invite and managing accounts (T066). Also the empty, loading, error and offline states.
- Phone first at 390 px, then desktop. Light and dark.
- The navigation: what belongs to one viewer, what belongs to the household, and how a viewer gets to their own pages and stays there.
- A short guide: colours, type, spacing, the shadcn/ui components used, and how posters, answers and progress look. Written as tokens that T062 can take over.

**Out**

- Code of the app. A logo or a new name.

## Notes

- The stack is settled: React, Vite, Tailwind and shadcn/ui (T062). Design with what shadcn/ui offers before inventing a component.
- Use the `frontend-design` skill. The household watches on a TV and answers on phones: the answer buttons must be easy to reach with a thumb.
- Offer two clearly different directions for the home and Rate screens first, then carry the chosen one through.

## Human steps

1. Look at the two directions on a phone and choose one.
2. Approve the full set, or say what to change.

## Acceptance criteria

- [ ] **AC1**: The maintainer chose a direction and approved the screens.
  - _Verify (human):_ the approval is quoted in the report, with each remark resolved or listed.
- [ ] **AC2**: Every screen and state is there.
  - _Verify (browser):_ each opens at 390 px and 1280 px, light and dark, with no horizontal scroll. Screenshots in the report.
- [ ] **AC3**: It is usable by everyone.
  - _Verify (cli):_ an automated accessibility check reports no serious fault, and text contrast meets WCAG AA in both themes.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
