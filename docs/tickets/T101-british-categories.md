---
id: T101
title: "British comedies, sitcoms, gangsters and detectives"
type: feat
milestone: M6
epic: E10
depends_on: [T100]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §6.3", "SPEC §8.3", "SPEC §11"]
skills: []
---

# T101: British comedies, sitcoms, gangsters and detectives

## Context

_Tastes_ asks about comedy, sitcoms and gangsters, and nothing there says where a title comes from. For many people British comedy is a taste of its own. The maintainer asked for British comedies, sitcoms and gangster films (28 December 2026). The countries of origin are stored already (`title_countries`) and nothing uses them for a category.

## Scope

**In**

- New categories on _Genres and concepts_: **British comedies**, **British sitcoms**, **British gangsters**, and **British crime and detectives**.
- Each is worked out from what is known: the title is British, and it is in the category that is there already (`comedy`, `sitcom`, `gangsters`, `police` or `whodunnit`). No model is asked, and nothing is paid for.
- They act like any other category: a card with examples, _all-time favourite_ to _never_, the score, the dossier, corrections, and _Your answers_.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Other countries. The list is written so that one more pair of country and category is one line, but none is added until somebody asks.
- A free choice of country and category on the page.

## Notes

- **What is British?** Many films with American money name GB among their countries: on 27 December 2026 1,608 films of the catalogue named it and 943 named nothing else (962 and 880 series). Compare the rules on a sample read by hand, such as GB alone, GB first, or GB with a British studio, channel or Wikipedia category ("British gangster films", T100), and take the one that is right most often.
- Counts of that day by TMDB's and today's rules, GB among the countries and GB alone: comedies 387 and 242 films, 303 and 277 series; sitcoms 82 series by keyword alone; gangsters 29 and 17 films, 11 and 8 series, by a few keywords. After T097 and T100 they are likely to grow.
- **A small category is still worth asking about**, but _Tastes_ needs enough examples for a card. Set the least number and say what falls under it.
- **No double weight.** A British sitcom that is loved is also a British comedy, a sitcom and a comedy, each of which may have an answer. Look at how the score joins several categories of one title (SPEC §6.3), and see that a narrower answer wins over a wider one: _love_ for British comedies with _less_ for comedies must lift the British ones.
- A correction of the wider category carries over: a title taken out of _Sitcoms_ is no British sitcom. Say whether a title can be put into or taken out of the British one by itself.
- Adding a category must not make the stored judgements count as out of date (`categoriesHash`), since these are worked out and never judged.
- The new cards are asked about as any category is, and nobody is asked again about the old ones.

## After the deploy

Nothing here holds up the build or the merge.

1. Each person answers the new cards on _Tastes_, and the rows follow after the next rebuild.

## Acceptance criteria

- [ ] **AC1**: They hold the right titles.
  - _Verify (db):_ for each category, 30 titles in it and 30 just outside read by hand, with at least 9 in 10 right. The counts are in the report.
- [ ] **AC2**: They act.
  - _Verify (unit):_ _love_ lifts and _never_ removes, a narrower answer wins over a wider one, and one title with several loved categories is not counted for each.
- [ ] **AC3**: They can be answered.
  - _Verify (browser):_ at 390×844, each card with its examples is answered, changed and undone, and found by the search.
- [ ] **AC4**: Nothing is paid for, and nothing else moves.
  - _Verify (unit):_ no stored judgement counts as out of date. _Verify (db):_ with no answer to the new categories the rows are the same as before.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
