---
id: T074
title: "Which Claude model can sort titles into categories: a pilot"
type: spike
milestone: M5
epic: E9
depends_on: [T073]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §11"]
skills: [claude-api, zod4]
---

# T074: Which Claude model can sort titles into categories: a pilot

## Context

The maintainer still finds _Snatch_ under "Sport" (26 December 2026), after T073. An audit judged about 6,200 pairs of title and category. About one membership in five is wrong, many right titles are missing, and no rule over the stored tags can mend it: tags say what occurs in a title, not what it is about. An earlier plan for this ticket, a stricter rule, would have removed more right titles than wrong ones and was dropped.

The maintainer chose the audit's design: a Claude model judges each title once, for all categories, and the answer is stored with its reason. T077 builds it. This ticket finds the cheapest model that is good enough.

## Scope

**In**

- A definition of one or two lines for each concept and universe: what the title must be about, and what does not count ("Sport: the story is about athletes or a competition. Not: a match that happens in it").
- One request per title, or several titles in one if that is as good. It sends public catalogue facts only: name, year, type, genres, keywords, overview. The reply is structured, names only listed categories, gives a short reason for each, and may say "unsure", which means no member.
- Haiku 5.5, Sonnet 5.6 and Opus 5.6 on the same 600 titles of the audit's building part.
- For each model: precision and recall against the labels, for genres and themes apart and per category, the named cases, the real tokens and cost, and what the whole catalogue and a week of new titles would cost at that rate.
- A recommendation for T077, and a decision row in `SPEC §11`.

**Out**

- Storing answers in the database, a job, any page, and the run over the whole catalogue: T077. Merging, splitting or renaming categories: the maintainer decides that with T077.

## Notes

- **Money.** The maintainer approved up to $15 on the Claude API for this pilot (26 December 2026), and nothing beyond it. Count the tokens first with the free endpoint, write the estimate down, and stop in code at $13 in total over all runs. Prove the stop with a stand-in before the first paid call. Keep every raw reply, so that nothing is paid for twice.
- Look up models, prices, structured output, caching and batches in today's documentation.
- Work on the definitions with a small part of the building titles and the cheapest model, then freeze them and run the 600. Say how many titles the definitions were tuned on, and leave those out of the figures.
- The sealed files of the audit stay closed. T077 opens them once.
- The labels are the opinion of one Claude model. Where a model disagrees with a label, judge a sample of the disagreements afresh, without knowing which side is which: a wrong label must not count against a model.
- The labels name public titles only and may be committed as a fixture, if the sealed part stays out of the repository.

## Acceptance criteria

- [ ] **AC1**: The three models had the same test.
  - _Verify (cli):_ equal titles, definitions and format for each, with the counts printed.
- [ ] **AC2**: The figures can be trusted.
  - _Verify (unit):_ the scoring, on synthetic labels and replies. _Verify (cli):_ precision and recall per model with intervals, every category under 80% named, and the reviewer's own scoring from the raw replies agrees.
- [ ] **AC3**: The cases that started this come out right, or are listed.
  - _Verify (cli):_ per model: _Sherlock_ not under doctors, _Snatch_ under crime and gangsters and not under sport.
- [ ] **AC4**: The spending stayed inside the limit.
  - _Verify (cli):_ the estimate and the actual cost per run, at most $15 in all.
- [ ] **AC5**: The maintainer can decide.
  - _Verify (code):_ the report says in plain language which model to use, what it gets wrong, and what the full run and each week would cost.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
