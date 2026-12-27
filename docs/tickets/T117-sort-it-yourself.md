---
id: T117
title: "Sort titles into categories yourself, and let the model learn from it"
type: feat
milestone: M6
epic: E10
depends_on: [T100, T101, T106, T116]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [claude-api, zod4]
---

# T117: Sort titles into categories yourself, and let the model learn from it

## Context

A person can already take a title out of a genre, concept or universe or put one in, behind _Wrong title?_ on a card of _Tastes_. It is hard to find, works from the category's side alone, and nothing learns from it: a correction holds for its one title. The maintainer wants more of it, for those who enjoy it and never as a duty (28 December 2026).

## Scope

**In**

- **A page for each category**: a genre, concept or universe, and the same without corrections for a person, a studio and a channel. It shows its titles, the best known first, the viewer's own answer about it (_all-time favourite_ to _never_) to change there, and a search within it.
- **Titles are taken out and put in there**, several one after another, each with an undo.
- **From the other side**: a title's page (T105) lists the categories it is in, each with a way to take it out, and _Add_ to put it in another. It says who says so: a person, IMDb, the model with its reason, or the rules.
- **The model learns from it.** Corrections go along as examples when new titles are judged: for a category, a few that people put in and took out, with the definition. For Jev each category's question is tuned with them (see the notes).
- **Nobody is asked to do this.** No question, notification, count or badge invites to it.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Categories that people make up themselves, corrections for each viewer (they are a fact for the household), and training a model.
- Judging again what was paid for.

## Notes

- Order of authority as it is: a person's correction stands above IMDb, the judgement and the rules, in both directions.
- **Jev is made for this.** Its guide _Question tuning_ (`cookbooks/question_tuning`, saved with the test of T074) takes a yes/no question and its criteria, adds examples that it got confidently wrong, lets a language model rewrite the rules, and keeps a change only if it scores better on labels that it was not built from. In the guide's own case that went from 86% to 98% right. Two things to know: the rewritten rules made almost all of the gain and the examples little, and it used hundreds of labels for one question.
  - The questions of T074 and T090 were tuned as a whole and never for each category, and held no examples. The labels of both tests have been read and can be used for tuning now. What is tuned needs labels of its own to be checked.
  - Most categories have few labels and few corrections. Tune those that have enough, by a least number in `params.ts`, and leave the others as they are.
  - A question tuned for Jev is Jev's alone: it must not change the definitions that Claude's judgements are hashed by.
  - It is run by a person, as a script, with its cost said before. It does not run by itself after a correction.
- **For Claude "learning" is examples in the request**, and no more. Does it help? Try it before it is kept: take corrections and labels there are, give the model some, and judge others, with and without examples. Do the same for Jev with the tuning above. Paid, under $5 for both, with a hard stop that a stand-in has proved. If it does not help, leave it out, and say so in the report and the decision row.
- With few corrections there is little to show: from how many on for a category, a value in `params.ts`. A single wrong tap must not teach the model anything lasting: the newest state counts, and one that was undone is gone.
- **The examples must not make stored judgements count as out of date** (`categoriesHash`, `inputHash`), or each tap would cost $40. Store with a judgement that examples were given, if that is cheap.
- **What goes out is public**: a title, a category, in or out. Never who said it, nor a name, an answer or what was watched. That a household corrected a title says a little about what it knows: weigh that, and name it in the spec.
- For the British categories (T101), which are worked out from others, say on the page which of the two halves is wrong.
- `CategoryTitles` in `web/src/deck/category-titles.tsx` and `src/api/category-titles.ts` do most of the first part. _Wrong title?_ on a card then leads to the category's page.
- Every member may correct. A member takes back their own, and the admin any, as today.
- Corrections move titles in and out of rows with the next `rebuild`, a _never_ above all: say it where it is done.
- A change needs a connection, as today.

## After the deploy

Nothing here holds up the build or the merge.

1. Whoever likes to puts a few categories right. After some weeks `job categories --status` and the log say how often new titles went against a correction.

## Acceptance criteria

- [ ] **AC1**: Both sides work.
  - _Verify (browser):_ at 390×844, a title is taken out and put in from the category's page and from its own, each undone, as member and as admin. In Chromium and WebKit, light and dark.
- [ ] **AC2**: It says who says so.
  - _Verify (unit):_ for a title that a person, IMDb, the model and the rules each put in a category, the page names the right one.
- [ ] **AC3**: The model learns, or it is left out.
  - _Verify (db):_ the trial with and without, for Claude and for Jev, by category, on labels that were not used to build it, with the cost. _Verify (unit):_ if it is kept, a request for a new title holds the examples of its category, and nothing about people.
- [ ] **AC4**: Nothing is paid for again.
  - _Verify (unit):_ a hundred corrections leave no stored judgement out of date.
- [ ] **AC5**: Nobody has to.
  - _Verify (code):_ no question, notification or number asks for corrections, and the app does all it did without one.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
