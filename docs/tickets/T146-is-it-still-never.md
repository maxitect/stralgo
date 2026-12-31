---
id: T146
title: "Is it still never? A rare check that a never holds"
type: feat
milestone: M6
epic: E10
depends_on: [T138, T139]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.1", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T146: Is it still never? A rare check that a never holds

## Context

With T138 a _never_ keeps titles out of the rows and ends the questions about them. It then hides everything that could show it was too broad, or that a taste has changed. This ticket looks for that in two ways: it reads the answers a viewer gives anyway, and once in a long while it asks about one title that fits them unusually well.

## Scope

**In**

- For every kind of _never_ (genre or concept, language, universe, studio, channel, keyword, person): a rare question on _Rate_, and an offer to think again.
- `docs/SPEC.md`: §6.1, §8.3, §10.3, the parameters, §11.

**Out**

- **Lifting a _never_ without a tap.** No title of one enters a row because of this ticket.
- Rows, notifications, Home and the curator: none of them shows a check.
- _Less of this_, which has its own surprise (§6.6).

## How it is built

1. **What the answers say.** At each load of _Rate_ or _Tastes_, a pure function compares each _never_ of the viewer with their own answers on its titles, whenever given: from the library, the search, another service or a check. When `never_doubt_titles = 3` of them are liked, loved or a favourite, a franchise counting once, it offers: "You liked 3 of the Bollywood films you have seen. Still never?", with their posters.
   - The answers: _Still never_, _Less of this_, _Take it back_. After _Still never_ it is not offered again until as many new ones have come.
   - Not in the first `never_rest_days = 30` days after the _never_ was given.
2. **The rare question.** _Discover_ may ask about one title behind a _never_:
   - one every `never_check_days = 30` days for a viewer, over all their _nevers_ together, which take turns;
   - only a title that would stand high without the _never_: `taste` of `surprise_min_taste` or more and a weighted rating of `surprise_min_rating` or more (§6.6), not answered, and kept out by that one _never_ alone. With no such title, nothing is asked;
   - the card says why it is there: "You said never to Bollywood. This one looks like you all the same." It offers every answer of _Rate_, and _Still never_, which answers for the group and leaves the title unanswered.
3. **It gives up.** _Wouldn't watch it_, _didn't like it_ or _Still never_ doubles the wait for that _never_, up to `never_check_max_days = 365`. _I'd watch it_ or a good rating counts for step 1, _I'd watch it_ as one of the three.
4. **What an answer does.** The _never_ holds until it is changed. After _I'd watch it_ the card says that the title stays out while the _never_ stands, with _Less of this_ and _Take it back_ beside it.
5. **Stored**: when each _never_ was last checked, by which title, and what came of it. Taking a _never_ back, or giving it anew, starts over.

## Notes

- T138 has the questions hold no title of a _never_. This is the one exception, so its test is changed to allow the check and nothing else.
- The taste of a hidden title is worked out by `rebuild`, which has the scores, and stored as a candidate for the check. A request handler computes no score (`CLAUDE.md`, jobs write).
- The numbers are starting values. Give in the report how many checks and offers the real answers would bring in a year, by counts alone.

## Acceptance criteria

- [ ] **AC1**: The check is rare.
  - _Verify (unit):_ over a simulated year of daily use with five _nevers_ and every check refused, no two checks are less than 30 days apart, and each _never_ is asked about less and less often.
- [ ] **AC2**: Only a title that fits is asked about.
  - _Verify (unit):_ below either threshold, or behind two _nevers_, nothing is asked.
- [ ] **AC3**: Good ratings behind a _never_ bring the offer.
  - _Verify (unit):_ three liked titles do, two do not, three of one franchise do not; none in the first 30 days; none again after _Still never_ until three more.
- [ ] **AC4**: A _never_ holds until the viewer changes it.
  - _Verify (db):_ with a check answered _I'd watch it_ and an offer standing, `rebuild` puts no title of the _never_ in a row that serves the viewer. After _Take it back_ it may.
- [ ] **AC5**: It works on the page.
  - _Verify (browser):_ at 390×844, the card with its reason, _Still never_, the offer with its three answers, and undo of each.
- [ ] **AC6**: It is each viewer's own.
  - _Verify (unit):_ with one viewer and with two, one's answers bring no check or offer to the other.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
