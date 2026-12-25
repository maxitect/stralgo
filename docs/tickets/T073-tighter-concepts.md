---
id: T073
title: "Tighter categories: a title belongs to a concept only when it is about it"
type: fix
milestone: M5
epic: E9
depends_on: [T058, T059]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.1", "SPEC §6.3", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [pg-trigger]
---

# T073: Tighter categories: a title belongs to a concept only when it is about it

## Context

The maintainer went through the Tastes page and found the categories loose: _Sherlock_ stands under "Doctors and hospitals". Two causes, both in the design of T057:

- A title belongs to a concept as soon as it has **one** of its TMDB keywords (`src/engine/concepts.ts`). Keywords say that something occurs, not that the title is about it, and several are broad: `doctor`, `hospital`, `police`, `prison`, `revenge`, `survival`, `magic`, `space`.
- The card shows the three members with the most IMDb votes. Famous titles carry the most keywords, so the examples tend to be the worst fits.

It is more than looks: `never` removes every member from the rows, and `love` and `less` move every member's score.

## Scope

**In**

- **How strongly a title belongs.** A measure from what is stored already: how many of the concept's keywords and genres it has and how telling each one is, the other tags that go with or against it, the overview, and closeness to clear examples by the stored vectors. Choose the simplest one that passes the acceptance criteria.
- **Clear members and loose ones.** `never` removes the clear members, `love` and `less` act on them alone, and a loose member is no member. The threshold is a parameter, or one per concept where it must be.
- **The examples** on a card are the most typical well known members, not the most voted.
- **The list itself.** Go through all 74 concepts: narrow the broad keywords, split or drop what stays vague, and rename where the name promises something else than its members.
- **Universes, studios and channels** get the same look: a universe takes no unrelated title, and a studio or channel shows examples that people connect with it.
- Answers already given stay. An answer to a concept that is dropped or split is not applied to something else: the page asks about the new ones.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- New concepts beyond splits. The weights of T058. Learning concepts from the ratings.

## Notes

- **A test set first.** For every concept, well known public titles that clearly belong, and ones that clearly do not though they carry a keyword (_Sherlock_ for doctors). The implementer writes it before touching the rule, the reviewer adds titles of their own without seeing the results, and it is committed as a fixture: public facts, nothing of the household.
- TMDB gives series no horror, thriller or romance genre, so a stricter rule must not lose the series that were found by keyword: report what is lost as well as what is gained.
- Where the two kinds of error compete, `never` missing a borderline title is better than removing one that does not belong. Genres such as horror are the exception: there a miss breaks a promise.
- IMDb's `title.basics` lists genres for series, horror included, and is free. Load it if the test set shows that it is needed.
- Read T057's and T059's reports. Closeness by vectors must be worked out again when the vectors change (T071).
- No paid call: a language model judging titles is not part of this ticket. If nothing free passes, say what it would cost and hand back.
- T070 measures the engine with these concepts, so this ticket goes first where both are open.

## Acceptance criteria

- [ ] **AC1**: Members are about the concept.
  - _Verify (unit):_ on the test set, at least 90% of the titles taken in belong, for the list as a whole, and no concept is under 80%. _Sherlock_ is not under "Doctors and hospitals".
- [ ] **AC2**: Clear members are not lost.
  - _Verify (unit):_ at least 80% of the titles that clearly belong are found, and at least 90% for horror, films and series apart. _Verify (db):_ members per concept before and after, on a copy of the real pool.
- [ ] **AC3**: The examples speak for themselves.
  - _Verify (browser):_ a sheet of every card with its three examples, looked through by the implementer and by the reviewer, who each say which examples do not fit. None is left that both reject.
- [ ] **AC4**: Answers act on clear members only.
  - _Verify (db):_ on a copy of the real pool, `never`, `less` and `love` on five concepts: every title they remove or move is a clear member, and `never` leaves no clear member in a row.
- [ ] **AC5**: Nothing else changes.
  - _Verify (backtest):_ with no answers stored, the engine's figures equal those before. _Verify (unit):_ an answer to a kept concept still acts, and one to a dropped concept does nothing and breaks nothing.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
