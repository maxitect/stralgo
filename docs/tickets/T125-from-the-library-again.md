---
id: T125
title: "From the library asks about the library again"
type: fix
milestone: M6
epic: E10
depends_on: [T112]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3"]
skills: []
---

# T125: From the library asks about the library again

## Context

On _Rate_, a tap on _From the library_ selects the tab and the same title stays on the card, so the tab seems broken. The maintainer met it on both viewers' pages (28 December 2026). It came with T112.

## The cause

- `rateQuestions` in `src/api/rate-questions.ts` mixes the titles another viewer rated (`othersRated`) into both lists. `askedOfOthers` does not ask which list it is for, so both get the same titles in the same order, whether or not they are in the library.
- `takeTurns` gives the first card to those titles, so both lists open with the same one. For a viewer who has answered their own library titles, _From the library_ holds nothing else, most of it from outside the library.
- A title marked in Stremio leads both lists on purpose (T096), with the same effect.
- The tests of T112 look at each list alone.

In the maintainer's local copy (library of 23 December, answers up to 26 December 2026), 187 such titles wait for one viewer and 32 of them are in the library. For the other it is 8 of 19.

## Scope

**In**

- **_From the library_ holds library titles alone.** Of what another viewer rated, it takes the titles of the library, and _Discover_ those outside it.
- **A tap on a tab is seen to do something**: the two lists never open with the same title while the chosen one has another to ask. This holds for marked titles too, which stay first in the list the page opens with.
- **An empty list says so in its own words**: with no library title left, _From the library_ says that, and that _Discover_ has more where it does. It does not fill up with other titles.
- `docs/SPEC.md` §8.3: _What another rated_, _Marked titles come first_ and _Two lists_.

**Out**

- The order of what another rated, and how often such a title comes (`question_others_every`).
- _Look again_.

## Notes

- Decide what "in the library" means by one rule for both lists, so that no title falls between them. A title that was only looked at is left out of _From the library_ today (T104), and _Discover_'s pool leaves out every library title.
- _Discover_ gives a new viewer the opening block first (`question_spread_count`). A title moved out of _From the library_ waits for that, which is right.
- The page loads each list by itself and removes an answered title from all: keep that.
- Test with one viewer, with two and with three.

## Acceptance criteria

- [ ] **AC1**: Each list holds its own.
  - _Verify (unit):_ with titles that Sam rated both in and outside the library, Alex's _From the library_ holds only the first kind and _Discover_ only the second, no title is in both but a marked one, and none is lost.
- [ ] **AC2**: The tab changes the card.
  - _Verify (browser):_ at 390×844, with titles rated by the other, with marked titles, and with both, a tap on each tab shows another title, and going back shows the first again.
- [ ] **AC3**: An empty library list says so.
  - _Verify (browser):_ a viewer who has answered every library title reads that on _From the library_, and _Discover_ goes on.
- [ ] **AC4**: The turns stay.
  - _Verify (unit):_ within each list, what another rated still takes every second card and the first, the most telling first.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
