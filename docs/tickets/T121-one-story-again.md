---
id: T121
title: "What the pages say once everything is there"
type: fix
milestone: M6
epic: E10
depends_on: [T106, T107, T108, T109, T110, T111, T117, T118, T120]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §2.3", "SPEC §8.3"]
skills: []
---

# T121: What the pages say once everything is there

## Context

A second walk through all pages (28 December 2026), with the search, the household's row, the TV and the categories merged, found no fault that stores something wrong. It found sentences that are no longer true where two features meet, and rough edges.

## Scope

**In**, the faults first:

- **_Setup_ says what is true about Stremio.** Its sentence about marks and likes is fixed text and does not follow the switches.
- **The dossier while answering for somebody.** The header and the line name Sam, and the page holds the admin's own dossier. The server is right to keep Sam's private: the page says whose it is, or that it is not open to the admin.
- **The admin's menu names a viewer it cannot switch to yet**, and how: that person taps their own name and turns on _Let the admin answer for me_. Today such a viewer is missing from the menu with no word, and the maintainer looked for them in vain (28 December 2026). _Accounts_ says the same beside the person. The rule itself stays.
- **"Wouldn't watch it, so it leaves the rows"** is not true of a title that stands in "Picked by us". The sentence says so there; the row is right (SPEC §2.3).
- **The tab that a category's page was opened from stays marked**, as SPEC §8.3 says.
- The order of headings on the search page.
- **The small line of _Put on the TV_ beside a third button** is cut off before its point.
- **_Search by description_ in the search of the header**, as in the one of _Rate_.
- _Why this?_ of a title that was opened from a row explains that row.
- The genres under a title's name follow a correction of its categories, or the page says why they do not.
- An answer that was refused, after the leave was taken back, no longer looks chosen on a category's page.
- Home's question fits at 390×664 with an alert above it. An unknown category has a heading. The note of a search result follows an answer. _Not for me_ leaves out what stands in "Picked by us", as _Watch_ does.

**Out**

- New features, the order of the household's row on _Watch_ (SPEC §8.3 puts it first), heights below 390×664, and matters of taste.

## Notes

- Likely places: `src/api/start.ts`, `web/src/components/account.ts`, `web/src/components/user-menu.tsx`, `src/api/session.ts`, `web/src/title/view.tsx`, `web/src/lib/tabs.ts` with `web/src/title/categories.tsx`, `web/src/search/groups.tsx`, `web/src/components/put-on-tv.tsx`, `web/src/deck/find.tsx`, `src/api/rows.ts`, `src/db/opinions.ts`, `web/src/category/answer.tsx`, `web/src/pages/category.tsx`, `web/src/pages/search.tsx`, `src/api/dismiss-entries.ts`.
- _Search by description_ sends what is typed to a service and only after a tap (T107): the same words before the first use belong there.

## Acceptance criteria

- [ ] **AC1**: Each sentence is true.
  - _Verify (unit):_ _Setup_ for each pair of switches. The menu of the admin with a viewer who allows it, one who does not, and one with no account. _Verify (browser):_ the dossier as the admin answering for Sam, and a title in "Picked by us" that is answered with _Wouldn't watch it_.
- [ ] **AC2**: The right tab is marked.
  - _Verify (browser):_ a category's page opened from each tab, from the search and from a title, reloaded, left and come back to.
- [ ] **AC3**: The other points hold.
  - _Verify (browser):_ each of them, before and after, at 390×664 in Chromium and WebKit. No page scrolls that did not, and axe finds nothing.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
