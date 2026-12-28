---
id: T120
title: "Where the pages meet: the right person, and one story on every page"
type: fix
milestone: M6
epic: E10
depends_on: [T105, T111, T112, T116, T118]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §8.3"]
skills: []
---

# T120: Where the pages meet: the right person, and one story on every page

## Context

Eight tickets changed the pages in one night, each reviewed alone. A walk through all pages on `main` afterwards (28 December 2026) found faults that show only where two of them meet.

## Scope

**In**, the faults first:

- **A title opened from the notification centre keeps its person.** While the admin answers for Sam, the centre is the admin's own, and a title opened from it is a card for the admin. After a reload the same address is Sam's page, and an answer there goes to Sam. Whoever the card was for when it was opened, it is for after a reload, after going back and forward, and says so.
- **The announcement about Stremio tells the truth.** It says that nothing has been sent and when it starts, also where likes are switched on, which wait for no day, and where the configuration switches the marks on.
- **_Accounts_ and _People_ know the leave** to answer for somebody: _Accounts_ says who gave it and leads there, and _People_ links the tastes of everybody the admin may answer for.
- **A title's page follows an answer to "Who did watch this?"** without a reload.
- **_Not for me_ and _Wouldn't watch it_ on a title's page** store the same answer: one of them stays, the page says that the title leaves the rows, and it no longer gives a reason to watch it.
- **Home's question fits at 390×664** with the line "Skipped. Undo" above it: the poster gives way, and the next question starts at its top.
- A result of the search on _Rate_ says one thing once: two of its lines about a played title say nearly the same.
- _Skip_ on a title's page looks chosen when it is. The same title says the same from _Your answers_ as after a reload. _Setup_ marks the tab that its back link leads to. Home and _Setup_ count ratings alike.
- One main landmark where a title is open over a list, and a heading for an address with no title.
- The test "lets the admin answer for a viewer who allows it" in `src/auth/access.test.ts` takes nearly its 60 seconds on a busy machine: split it, with nothing left out.

**Out**

- New features, the pages of T106 to T110, wording that is a matter of taste, and heights below 390×664.

## Notes

- `currentViewer` in `web/src/components/session.ts` decides by the address and the viewer that the tab keeps. The history's own state carries the marked tab already and can carry the person. The address stays the same for everybody. Whatever the browser says, the server checks the leave with each request.
- An answer that was begun for one person must never be stored for another: when in doubt show the page again and store nothing.
- Likely places: `web/src/pages/notifications.tsx` (`Stremio`), `web/src/pages/accounts.tsx`, `src/api/people.ts` (`viewersFor` against `answerableBy`), `web/src/title/loaded.tsx`, `web/src/title/view.tsx`, `web/src/pages/dismiss.tsx`, `web/src/who/questions.tsx`, `describeResult` in `web/src/deck/rate-answers.tsx`, `web/src/lib/tabs.ts`, `src/api/session.ts` (`countOpinions` against `countRatings`), `web/src/deck/layout.tsx`.

## Acceptance criteria

- [ ] **AC1**: The right person, always.
  - _Verify (browser):_ as the admin answering for Sam, with leave and with it taken back, a title is opened from the notification centre, from _Watch_, _Rate_, _In common_ and a link, then reloaded, left and come back to. Card, name, colour and the stored answer belong to one person each time. In Chromium and WebKit.
- [ ] **AC2**: The announcement is true.
  - _Verify (unit):_ for each pair of switches, before and after the start, and with a configuration that says true, false or nothing.
- [ ] **AC3**: One page follows another.
  - _Verify (browser):_ each of the other points above, before and after, at 390×664 and 390×844.
- [ ] **AC4**: Nothing else moves.
  - _Verify (browser):_ at 390×664 no card that did not scroll scrolls now, and axe finds nothing new.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
