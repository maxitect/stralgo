---
id: T140
title: "I have seen it, on Would you watch these?, and a way there from Watch"
type: feat
milestone: M6
epic: E10
depends_on: [T065, T083, T103, T116, T135]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.5", "SPEC §9.7", "SPEC §10.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T140: I have seen it, on Would you watch these?, and a way there from Watch

## Context

The library does not hold everything a viewer has watched, so the rows suggest titles they have seen. That is a good sign for the engine, and _Would you watch these?_ has no answer for it: _Yes_, _Maybe_, _No_ or _Don't know it_ would each be false. The viewer has to find the title elsewhere to say so.

The page is also hard to find: its one link is under _More_, though it is about the titles on _Watch_.

## Scope

**In**

- _I've seen it_ on _Would you watch these?_, which asks how it was and stores that as an answer of _Rate_.
- How such a card counts in the verdicts on the rows (§9.5) and in the blind comparisons (§9.7).
- A way in from _Watch_.
- `docs/SPEC.md`: §8.3, §9.5, §9.7, §10.3, §11.

**Out**

- Rating on the posters of _Watch_ without opening a title. A tap opens the title's page, which has _I've seen it_ and the levels already.
- _Rate_, which offers the seen answers now.
- The date of the watch.

## How it is built

1. **On the card.** Under _Yes_, _Maybe_ and _No_, a button _I've seen it_. A tap puts the five levels of _Rate_ (`SEEN`, `SCALE` in `web/src/deck/`) in the place of the answers, with _Back_. The card goes only once a level is tapped: "seen" alone is not stored, since how it was is what the engine needs. The levels take the place of the buttons, so nothing moves or scrolls at 390×844.
2. **What is stored, in one transaction.**
   - The level in `title_opinions`, by the same function as _Rate_'s, with its rules on older answers, `givenBy` and what a play already says. It asks for a rebuild as a rating does.
   - A verdict `seen` in `verdicts`, or in `version_verdicts` for a card of a comparison. A new value of the enum `verdict`.
   - The time is that of the tap. An answer waiting on a phone brings both or neither.
3. **Undo** takes back both, and puts back the answer that the rating replaced, if any.
4. **How it counts.**
   - _Seen_ is neither for nor against a row: it leaves the share of _yes_ and its denominator. _Stats_ shows the number seen beside it.
   - In a comparison it counts for neither side, and the report gives the number for each side. The reply still holds nothing that tells the side.
   - A title answered as seen is not asked about again in a later run or comparison.
   - `verdicts:export` and `verdicts:import` carry it.
5. **The page's words.** "Your answer changes no row by itself" is no longer true of this one answer. Once the levels show, say that the title leaves the rows.
6. **From _Watch_.** Under the heading, a button _Would you watch these?_ with the number still to judge. With none left it is not there. It goes to the page of the viewer whose rows are shown. The link under _More_ stays. `Watch` is the tab marked on the page, by `web/src/lib/tabs.ts`.

## Notes

- SPEC §8.3 says that a verdict changes no row, profile or score. That still holds for the others: _Yes_, _Maybe_, _No_ and _Don't know it_.
- `verdicts` is append-only (§10.3). A migration that adds an enum value must not use it in the same transaction.

## Acceptance criteria

- [ ] **AC1**: A title that was seen can be rated on the spot.
  - _Verify (browser):_ at 390×844 and in a wide window: _I've seen it_, a level, the next card. _Back_ leaves the card unanswered. Nothing scrolls or moves.
  - _Verify (db):_ one row in `title_opinions` and one verdict `seen`, with the same time.
- [ ] **AC2**: The engine learns it.
  - _Verify (db):_ after `rebuild`, the title is in no row that serves the viewer and is an exemplar of theirs if it was liked.
- [ ] **AC3**: Undo leaves nothing behind.
  - _Verify (unit, db):_ with no earlier answer, and with an earlier _I'd watch it_, which comes back with its date.
- [ ] **AC4**: The figures are not bent.
  - _Verify (unit):_ ten verdicts of which four are _seen_ give a share over six on _Stats_; in a comparison, _seen_ moves neither side's share, and the reply does not tell the side.
- [ ] **AC5**: It holds with no connection, and when answered for somebody else.
  - _Verify (browser, unit):_ offline, then online: both are stored once. An answer given by the admin never replaces the viewer's own.
- [ ] **AC6**: The page is one tap from _Watch_.
  - _Verify (browser):_ the button with the right number, gone when there is none; for the admin answering for a viewer it leads to that viewer's page.
- [ ] **AC7**: It works with one viewer and with two.
  - _Verify (unit, api):_ the questions, the answer and the figures, with each.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
