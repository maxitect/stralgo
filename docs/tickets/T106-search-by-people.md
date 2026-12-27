---
id: T106
title: "Search titles by director, actor and genre"
type: feat
milestone: M6
epic: E10
depends_on: [T105]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3"]
skills: [zod4]
---

# T106: Search titles by director, actor and genre

## Context

The search on _Rate_ finds a title by its name alone. The maintainer wants the facts that T105 puts on a card to be found as well: the name of a director gives their films (28 December 2026).

## Scope

**In**

- **The one search field finds titles by name, by person and by category.** "Guy Ritchie" gives the films he directed, an actor's name what they are in, and "heist" or "sitcom" the titles of that category.
- **The results say why**: titles by name come first, then a group for each person found ("Directed by Guy Ritchie", "With Brad Pitt"), then the category. The best known titles come first in a group.
- A group shows a few titles and opens to all of them that the catalogue holds.
- Several words may be of more than one kind: "ritchie heist" and "brad pitt 1999" give the titles that fit all of them.
- Every search for titles does so: _Rate_, _Not for me_, and _Wrong title?_.
- `docs/SPEC.md`: §8.3.

**Out**

- Adding everything that a person made to the catalogue. The look-up at TMDB goes on by title here, and by person on _Tastes_.
- The search for people, universes and studios on _Tastes_.

## Notes

- `searchTitles` in `src/db/title-search.ts` serves the three pages. `searchPeople` in `src/db/people.ts` finds people and folds accents: use the same folding for both, so that "Almodovar" finds Almodóvar.
- The roles are `cast`, `director` and `creator` (`title_people`). Only the first five of the cast are stored, so an actor in a small part is not found by it. Say so where nothing is found, or offer the look-up at TMDB.
- On 27 December 2026 the catalogue held 9,348 directors, 7,378 creators and 64,306 of the cast. The most titles for one person were 74, more than the 20 results a search gives today.
- A name of a film can be the name of a person or of a category ("Malcolm X", "Horror"): the title comes first.
- Categories go by the same membership as everywhere: correction, IMDb's genre (T097), judgement, rules. A search must not work it out anew for the whole catalogue on each letter typed.
- Two people with one name are two groups, told apart by what they are known for.
- A search runs while somebody types, on 28,000 titles and 78,000 people: under 200 ms on the production host's kind of machine, with an index if it needs one. An index is a migration: say so and set it.
- A result keeps what it has today: the viewer's answer, why it cannot be recommended, and by T103 the right answers to give.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer searches for a director, an actor and a category on _Rate_.

## Acceptance criteria

- [ ] **AC1**: A person gives their titles.
  - _Verify (unit):_ a director, a creator and an actor, with and without accents, by part of the name, and two people of one name. _Verify (db):_ on a copy of the real catalogue, for ten well-known directors all of their stored films are there.
- [ ] **AC2**: Titles by name still come first.
  - _Verify (unit):_ every query of the existing tests gives the same first results as before.
- [ ] **AC3**: Categories and several words.
  - _Verify (unit):_ a category alone, a person with a category, a person with a year, and words that fit nothing.
- [ ] **AC4**: It can be used.
  - _Verify (browser):_ at 390×844 a director is searched for, the group opened, and one of the films rated, in Chromium and WebKit, light and dark.
- [ ] **AC5**: It is quick.
  - _Verify (db):_ on a copy of the real catalogue, 50 queries of all kinds, the median and the slowest.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
