---
id: T139
title: "stralgo notices what you keep turning down, and offers to stop"
type: feat
milestone: M6
epic: E10
depends_on: [T138]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.8", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T139: stralgo notices what you keep turning down, and offers to stop

## Context

T138 gives a viewer a _never_ for Bollywood, once they know to look for it. This ticket has stralgo see the pattern and ask: "You turned down 14 of the 14 Bollywood films you were asked about. Keep them out?" One tap answers. Where no category fits the pattern, it makes one out of what is stored about the titles.

## Scope

**In**

- A pure function that finds, for one viewer, the groups of titles they turn down nearly always.
- Groups from every category there is (T138's included), and from TMDB's keywords, which become categories only when a viewer answers about one.
- The offer, on _Rate_ and first on _Tastes_.
- `docs/SPEC.md`: §6.1, §8.3, §10.3, the parameters, §11.

**Out**

- **Acting without a tap.** Nothing is kept out, or held back, because of a pattern alone.
- Offering a _love_ from what a viewer likes: the profile does that work already (§5.3).
- A language model that names groups. If the keywords prove too poor, say so with figures in the report.
- People.

## How it is built

1. **What counts.** Against: _wouldn't watch_ and _didn't like_. For: every other answer but a skip, _I'd watch it_ included. A skip counts nowhere.
2. **When a group is offered**, all of these, as parameters:
   - `refused_min_titles = 8` answers or more in the group, a franchise counting once;
   - `refused_min_share = 0.9` of them against, and no title loved or an all-time favourite;
   - clearly more than the viewer turns down elsewhere. Many viewers refuse most of what they are asked, so a share alone says little: compare with their answers outside the group, by an interval and not by a point;
   - the viewer has not answered about it, nor about a narrower or wider category that settles it.
   
   The numbers are starting values. Try them on the real answers and give the offers' number and precision in the report, by counts.
3. **Which one.** Groups overlap. Offer the one that explains most refusals with the fewest titles nobody was asked about, so _Bollywood_ before _Romance_. One offer at a time, one a day at most.
4. **Groups from keywords.** A TMDB keyword with at least `taste_placed_min_titles` titles over `min_votes`, under a key `keyword-<id>` on the pattern of `studio-<id>`, in a table of tastes on the pattern of `company_tastes`. Offered only; _Tastes_ never asks about one by itself. Leave out keywords that describe a production and not a story ("aftercreditsstinger", "based on novel or book"). Once answered, it has a page and stands in _Your answers_ as others do.
5. **The offer** says the count, shows six posters of the group and how many titles of the catalogue it would keep out. The answers: _Never_, _Less of this_, _No, keep asking_. The last is stored, and the group is not offered again until `refused_min_titles` more answers have come and still fit.
   - On _Rate_: a line between two cards that the next answer passes over, as the one after _I'd watch it_ is (D60). It never stands in the way.
   - On _Tastes_: the first card of its tab, once.
   - Only the viewer sees it. The admin answering for them sees it as they do the rest.
6. **Undo** as on _Tastes_.

## Notes

- With T138, a _never_ stops the questions too. Say so on the offer: "You won't be asked about them again."
- Reports give counts by `viewer-1` and `viewer-2`. No title and no category that tells a taste.

## Acceptance criteria

- [ ] **AC1**: A clear pattern is found, and a weak one is not.
  - _Verify (unit):_ 14 of 14 against is offered; 7 of 7 is not; 14 of 16 with one loved is not; 9 of 10 for a viewer who refuses 9 of 10 everywhere is not.
- [ ] **AC2**: The most telling group is the one offered.
  - _Verify (unit):_ with refusals in _Bollywood_ that are also romances and dramas, the offer is _Bollywood_.
- [ ] **AC3**: A group nobody listed can be kept out.
  - _Verify (unit, db):_ a pattern that only a keyword explains is offered under its name. After _Never_, no row that serves the viewer and no question holds such a title.
- [ ] **AC4**: Nothing happens without a tap.
  - _Verify (db):_ with an offer standing, `rebuild` writes the rows it wrote before.
- [ ] **AC5**: It does not nag.
  - _Verify (unit):_ one a day; none again after _No, keep asking_ until enough new answers fit.
- [ ] **AC6**: It works on the page.
  - _Verify (browser):_ at 390×844, the offer on _Rate_, each of the three answers, and undo. The next answer passes over it.
- [ ] **AC7**: It is right on real answers.
  - _Verify (db):_ on a copy of the real answers, the number of offers for each viewer, and for each the share against inside and outside the group. No title or category named.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
