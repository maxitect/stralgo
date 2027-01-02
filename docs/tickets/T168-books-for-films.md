---
id: T168
title: "What a viewer liked to read counts for their films and series"
type: feat
milestone: M8
epic: E12
depends_on: [T163]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §5.3", "SPEC §6.2", "SPEC §7.2", "SPEC §7.4", "SPEC §9.2", "SPEC §10.5", "SPEC §11"]
skills: []
---

# T168: What a viewer liked to read counts for their films and series

## Context

The maintainer decided on 2 January 2027 that books and comics somebody brings in (T163) serve their films and series, whether or not they want books recommended: they are more that is known of a person (D93).

The spike measured it for one viewer (`docs/research/other-media.md` §4.4). For somebody with hundreds of answers 36 loved works changed nothing that can be told from zero. For the same viewer as a newcomer, with ten or thirty liked titles known, 21 loved books put the order right by about 0.02 and 0.01 more than popular books did, in each of ten draws. So this is for the first weeks above all, and must do no harm later.

## Scope

**In**

- Liked and disliked books in the profile by which films and series are scored.
- Loved books and those given up in what the curator and the dossier are told.
- The film or series made from a book that a viewer liked, with that as its reason.
- A switch for each viewer, on by default once they have brought something in.

**Out**

- Books in any row, and recommending books (T160).
- The learned models of SPEC §10.1.

## How it is built

1. **The rule comes before the figures.** Write into SPEC §9.2 what is measured and what has to hold, and then measure: a viewer with a history loses nothing (the lower end of the interval at a bound named beforehand), and a newcomer gains more than by popular books. The sealed answers stay sealed.
2. Books and titles stand apart in the space of vectors, and a book is seldom among the nearest to a film (section 4.2). The spike tried them raw and moved to the middle of the titles. Take the simplest that holds the rule, with its weight in `src/engine/params.ts`.
3. **Their weight falls as a viewer's own answers on titles grow**, so that a library of 2,000 read books does not drown 50 films. Try it with such a library.
4. If the rule does not hold, the weight in the score is 0, the report says so, and the other parts of the scope stand by themselves.
5. **The adaptation** is known by the pairs of T159. It has to be eligible as any title is, and is a candidate and no certainty: a loved book can have a poor film. Its reason reads _From a book you liked_, with the name of the book. Where the book was given up, nothing is concluded.
6. **What the curator and the dossier are told goes to the model's provider.** The README's _What leaves your machine_ and SPEC §10.5 say so, and a viewer's switch holds for it too. The brief stays within its limits of length: the loved ones first.
7. Nothing of one viewer's books is seen by another, but for the reason on the shared row: it names a book only to whom it belongs.

## Acceptance criteria

- [ ] **AC1**: The effect is measured by the rule that was written first.
  - _Verify (backtest):_ with a history and as a newcomer, with and without adaptations, against popular books, with intervals; the commit of the rule is older than the figures.
- [ ] **AC2**: With no book brought in, or with the switch off, every row is the same to the last place.
  - _Verify (db, unit)._
- [ ] **AC3**: A large library of books does not drown the titles.
  - _Verify (cli):_ 2,000 made-up read books beside 50 answers and beside 500: how the first 100 change.
- [ ] **AC4**: A film made from a liked book can be recommended and says why.
  - _Verify (unit, browser):_ with one viewer and with two, on a viewer's own row and on the shared one.
- [ ] **AC5**: What is sent is what the documents say.
  - _Verify (unit, code):_ the brief and the input of the dossier with books, without, and with the switch off.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2), and `pnpm backtest` ran.
