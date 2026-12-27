---
id: T112
title: "The same titles for both, and what you like in common"
type: feat
milestone: M6
epic: E10
depends_on: [T103, T104, T105]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §11"]
skills: [zod4]
---

# T112: The same titles for both, and what you like in common

## Context

When one viewer has seen and rated a title, nobody asks the other whether they have seen it too. _Discover_ on _Rate_ opens with the same titles for everybody and then goes its own way for each. So the two have few titles in common to be compared on. The maintainer wants those titles asked first, and to see what both like, what neither likes, and where they differ (28 December 2026).

## Scope

**In**

- **_Rate_ asks first about what another viewer has rated as seen** and this viewer has not answered. All the answers are offered, seen and not seen, as for any title. It comes after the titles marked in Stremio (T096) and before the rest, in both lists.
- **The most telling come first**: the all-time favourites and the disliked of the other, then the loved, the liked and the fine, and among each the best known.
- **They take turns with the other questions**, so that _Discover_ does not turn into the other's list: every second card at first, a value in `params.ts`.
- **The other's answer is not shown** before one has answered: the card says "Rated by Sam" and not how. After the answer the page may say it in a word, such as "You both loved it".
- **A page _In common_**, under _More_, that every viewer can open: what both love or like, what both dislike, what one likes and the other does not, and what one liked and the other would watch. Each with its number, the titles as posters that open the title's card (T105), and the genres and people that stand out in each.
- With three or more viewers the page compares two that are chosen. With one viewer neither exists.
- `docs/SPEC.md`: §8.3, and a decision row in §11.

**Out**

- Changing the engine or _For Us_ by what the page finds. Say in the report whether the pairs would help the backtest.
- Notifications for it, and any number that somebody is asked to reach.

## Notes

- **Nobody is pushed to rate hundreds of titles** (the maintainer, 25 December 2026). The questions come when somebody opens _Rate_, and nothing reminds them.
- **An answer about a title is no answer about who watched what in Stremio.** "I've seen it" from the second viewer says that they saw it somewhere. It does not add them to the audience of a title that was played, as today (SPEC §5.4).
- `pickQuestions` in `src/engine/questions.ts` looks for regions where the viewers disagree, and knows each one's answers. Its opening block gives everybody the same titles on purpose: leave that block as it is, for a new viewer above all.
- The titles of the library are not in the pool of _Discover_, and _From the library_ leaves out what somebody else is labelled to have watched. Both keep a title out that the other has rated, so take these titles from the answers and not from the pool. T103 gives such a title the right answers.
- Skipped by the viewer means asked: it does not come again.
- In the local copy of the library (answers up to 26 December 2026) `viewer-1` had rated 512 titles as seen and `viewer-2` 172, and 151 of them were the same. `viewer-2` was never asked about 282 of the first's, and `viewer-1` about 13 of the second's. So one of them gets nearly all of these questions: the turns matter. Give the counts again in the report.
- "What stands out" is a comparison with everything the two have rated: a genre that is common everywhere says nothing. With few titles say nothing, by a least number in `params.ts`.
- An old answer from before the five levels counts as what it says today (T082).
- The two may each see the page: it shows answers of the other. They share the account and _Rows_ shows reasons from both already, but ask in the report whether a viewer should be able to keep theirs out.

## After the deploy

Nothing here holds up the build or the merge.

1. Each viewer opens _Rate_ and is asked about titles that the other rated. After a few dozen answers they look at _In common_.

## Acceptance criteria

- [ ] **AC1**: The other's titles are asked first.
  - _Verify (unit):_ a title that Sam rated as seen comes to Alex before the rest, in turns with it, the favourites and the disliked first. One that Alex answered or skipped does not come, nor one that Sam would only watch. A new viewer gets the opening block as before.
- [ ] **AC2**: It does not lead the answer.
  - _Verify (api):_ no reply of _Rate_ holds the other's answer before one's own.
- [ ] **AC3**: The page is right.
  - _Verify (unit):_ on synthetic answers, each title stands in the right group, for every pair of answers. _Verify (db):_ on a copy of the real library, the groups add up to the titles that both answered.
- [ ] **AC4**: It can be used.
  - _Verify (browser):_ at 390×844, in Chromium and WebKit, light and dark: the questions, the word after an answer, the page with many titles, with few and with none.
- [ ] **AC5**: One viewer, two and three.
  - _Verify (unit):_ with one viewer nothing changes, with three a pair is chosen.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
