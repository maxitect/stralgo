---
id: T097
title: "Genres go by what IMDb says"
type: feat
milestone: M6
epic: E10
depends_on: [T077, T089]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.3", "SPEC §8.3", "SPEC §11"]
skills: []
---

# T097: Genres go by what IMDb says

## Context

A title's genres are a matter of judgement, and a model's judgement is no better founded than IMDb's. Today IMDb's genres (T072, `title_imdb_genres`) are one mark among others for the rules. The model gets them mixed with TMDB's, under the words "often wrong, incidental or missing", and its answer stands over them. The maintainer wants genres to follow IMDb quite strictly, and IMDb to guide the model for the rest (27 December 2026).

## Scope

**In**

- **A genre that IMDb gives a title, the title has**, for each of our genres that is the same thing as one of IMDb's. The order of authority becomes: a person's correction, IMDb's genre, the stored judgement, the rules.
- A list in the code of which of our categories is which IMDb genre, and which has no counterpart. A category that is narrower or wider than the genre is no counterpart: IMDb's genre guides there and does not decide.
- **The model is told** which genres are IMDb's, apart from TMDB's and the keywords, and to go by them unless they are plainly wrong for a narrower category.
- A title's categories on _Wrong title?_ say when IMDb is the reason.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Judging again what was paid for. IMDb's genres act on the stored judgements as they are read, at no cost.
- Themes and universes, which IMDb has no genre for, and new categories.

## Notes

- **IMDb's file names three genres at most.** On 27 December 2026, 15,382 of 27,582 titles had all three places taken. So a genre that is there decides, and one that is missing says little: there the judgement or the rules go on deciding. With fewer than three genres a missing one says more: measure whether it should count against, and change nothing if it does not help.
- The new wording for the model must not make the stored judgements count as out of date, or the next full run costs about $40 again. It holds for titles that are judged from now on.
- `inputHash` leaves IMDb's genres out because they come a day after the title. A title judged before they came gets them all the same, since they act when the categories are read.
- Some of IMDb's genres are used widely: Music for talk shows with a band, Drama for nearly anything. The named cases (`namedCases`) and `fixtures/concepts/` must go on passing. A genre that fails them is a guide and not a counterpart, and the report names it.
- A _never_ keeps a title out of the rows, so a wider horror or romance removes more. Give the numbers.
- Judge by counts for each genre: titles that join and leave, and a sample of each read by hand.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at a few titles whose genres changed.

## Acceptance criteria

- [ ] **AC1**: IMDb decides where it has the genre.
  - _Verify (unit):_ for each counterpart, a title with IMDb's genre is in the category against the judgement and the rules, and a person's correction still wins.
- [ ] **AC2**: A missing genre is not a no.
  - _Verify (unit):_ a title with three other IMDb genres keeps a genre that the judgement gave it.
- [ ] **AC3**: Nothing is paid for again.
  - _Verify (unit):_ after the change no stored judgement counts as out of date. _Verify (db):_ the stored judgements are the same before and after.
- [ ] **AC4**: The effect is known.
  - _Verify (db):_ on a copy of the real library, for each genre the titles that join and leave, the change in the rows of each viewer, and what a _never_ now removes.
- [ ] **AC5**: The model gets IMDb's genres as IMDb's.
  - _Verify (unit):_ the request names them apart, for the Claude API and for Claude Code.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
