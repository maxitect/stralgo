---
id: T074
title: "Snatch is no sports film: the same word twice is one piece of evidence"
type: fix
milestone: M5
epic: E9
depends_on: [T073]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §11"]
skills: []
---

# T074: Snatch is no sports film: the same word twice is one piece of evidence

## Context

The maintainer still finds _Snatch_ under "Sport" (26 December 2026). It is a gangster film that has boxing in it, and neither TMDB nor IMDb gives it the Sport genre. T073's rule takes it in all the same. A title needs two pieces of evidence, and it has the loose keyword `boxing` and an overview that says "boxing promoters". That is one fact counted twice.

On the real pool, about 6,200 of the 33,700 memberships of the concepts with loose marks rest on one loose keyword and a word of the overview. For sport it is 99 of 661, and none of the 99 has IMDb's Sport genre. Some do belong (_Cars 3_, _Miracle_), so dropping them all is not the answer.

A viewer who wants less sport should not see gangster films held back for it, and `never` would remove them.

## Scope

**In**

- Evidence that is independent: a keyword and an overview that say the same thing do not add up to a member by themselves.
- What speaks against membership. When IMDb and TMDB both name genres for a title and neither fits the concept, weigh it, for concepts that have a genre of their own (sport, and others where it holds).
- All concepts with loose marks, not sport alone. Choose the simplest rule that passes.
- `docs/SPEC.md`: §8.3, and T073's decision row in §11.

**Out**

- New concepts, the weights of T058, and answers already given.

## Notes

- Do not fix _Snatch_ by naming it, nor by a list of exceptions.
- Extend the test set of T073 first, and commit it alone: films in which the subject occurs but which are about something else, at least three for each concept with loose marks where such films exist. The reviewer writes their own without seeing the results.
- T073's findings hold: `never` that misses a borderline title is better than removing one that does not belong, except for horror.
- No paid call.

## Acceptance criteria

- [ ] **AC1**: Titles in which the subject only occurs stay out.
  - _Verify (unit):_ _Snatch_ is under crime and gangsters and not under sport. Of the new titles that do not belong, at least 85% stay out.
- [ ] **AC2**: T073's thresholds still hold.
  - _Verify (unit):_ on the whole test set: precision at least 90%, recall at least 80%, no concept under 80% precision, horror recall at least 90% for films and series apart.
- [ ] **AC3**: What left, left rightly.
  - _Verify (db):_ members per concept before and after on a copy of the real pool, and a random sample of at least 100 titles that left, judged by the implementer and by the reviewer: at least 75% did not belong.
- [ ] **AC4**: Nothing else changes.
  - _Verify (backtest):_ with no answers about concepts, the engine's figures equal those before.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
