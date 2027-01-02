---
id: T160
title: "Books: what each viewer might read, from what they watched"
type: feat
milestone: M8
epic: E12
depends_on: [T159, T163]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.6", "SPEC §5.3", "SPEC §6.6", "SPEC §10.3", "SPEC §10.4"]
skills: []
---

# T160: Books: what each viewer might read, from what they watched

## Context

In a blind list, one viewer would have read 9 of 10 books picked by their taste in films, and 4 of 11 popular ones (`docs/research/other-media.md` §4.3). This ticket makes such picks each day.

## Scope

**In**

- A vector for each book of the catalogue, in the table that T163 made for those that somebody read.
- For each viewer a list of novels and one of comics, with a reason for each pick.
- What a viewer read and rated, from the files of T163 and later from the page (T161), as a part of the profile for books.

**Out**

- Books changing the rows of films and series: that is T168.
- The page (T161), a run of the curator for books, and a household's shared list.

## How it is built

1. The document of a book has the form of the trial (section 4.1). Vectors of different models are never compared, and a change of model makes them again. About $0.42 for 10,000 books: the cost is booked and stays within the limits there are.
2. `tasteMatcher` and `buildProfile` take ids and vectors already: the module calls them, and the engine learns no new word and stays pure. Every threshold is in `src/engine/params.ts`.
3. Novels and comics are ranked each among themselves. By raw similarity the kinds stand apart, and a mixed list would hold one alone (section 4.2).
4. **Popularity is not taste, and two viewers' lists are alike** (rank correlation 0.68). Look at whether what both rank high can be told from what is one person's own, and say in the report what was tried.
5. The reason names the titles or books that the pick is near to. A book whose film the viewer knows is marked as such: say how many of the first 20 may be.
6. A pick that was shown and not taken rests, as a title does, by days and not by evenings: a book is chosen every few weeks.
7. Rows of `book_picks` are a household's: the steps of `.claude/rules/database.md` hold.

## Acceptance criteria

- [ ] **AC1**: Each viewer has picks, novels and comics apart, each with its reason.
  - _Verify (db):_ with one viewer and with two, on a copy of the real library; counts alone in the report.
- [ ] **AC2**: Recommending books changes no row of films and series: they are the same to the last place, with the setting on and off.
  - _Verify (db, backtest):_ `rebuild` before and after.
- [ ] **AC3**: The paid part stops at its limit, and nothing is paid for twice.
  - _Verify (unit):_ with a stand-in for the API.
- [ ] **AC4**: One household never sees another's.
  - _Verify (unit):_ `two-households.test.ts` covers the new tables.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
