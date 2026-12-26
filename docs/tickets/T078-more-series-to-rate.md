---
id: T078
title: "Rate asks about as many series as films"
type: fix
milestone: M6
epic: E10
depends_on: [T072]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3"]
skills: []
---

# T078: Rate asks about as many series as films

## Context

_Discover_ on the Rate page gives series one turn in four (`question_series_every = 4`). After almost 1,000 answers, one viewer has rated 678 films and 189 series, and the other 280 and 104. Only 18 and 6 of those series are disliked, too few to test anything about series (T071). The maintainer asked for an even share (26 December 2026).

## Scope

**In**

- Films and series take turns on _Discover_, about half each over any 20 questions, for as long as both are left to ask.
- `docs/SPEC.md` §8.3 with the new value.

**Out**

- _From the library_, Tastes, the size of the pool, and asking anybody to rate more.

## Notes

- The parameter alone may not be enough. Every fifth question is the closest title to a favourite, of either type. The other turns take the most voted title of a region, which can be a series too. Count what is really asked.
- Series are the smaller part of the pool of 3,000: check how many are left for a viewer with hundreds of answers, and what happens when a region or the pool runs out of them.
- The opening block is the same for every viewer, so that their answers can be compared. Keep that, also for a household that has answered part of it already.
- No answer already given is lost or asked again.

## Acceptance criteria

- [ ] **AC1**: Series get their share.
  - _Verify (unit):_ over 100 questions on synthetic data, with and without favourites, 45 to 55 are series. _Verify (db):_ on a copy of the real library with the real answers, the next 40 questions of each viewer: 18 to 22 series.
- [ ] **AC2**: Running out is harmless.
  - _Verify (unit):_ with few series left, films fill the turns, and nothing is asked twice.
- [ ] **AC3**: The questions still spread.
  - _Verify (unit):_ the regions are covered as before, and two new viewers get the same opening block.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
