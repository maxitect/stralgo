---
id: T090
title: "Jev as a provider for the categories"
type: feat
milestone: M6
epic: E10
depends_on: [T089]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T090: Jev as a provider for the categories

## Context

Jev, TypeSafe's classification model, was tested on 602 titles against Claude Sonnet 5.6 (26 December 2026). It got 13.0% of the judged pairs wrong against 9.9%. It names wrong categories about as rarely and leaves out about twice as many right ones (40 to 20). It costs about $5 for the titles that can reach a row against $40, and $0.06 a week for 200 new titles against $1.03. The maintainer wants it as a choice in the app (T089), not as the default.

## Scope

**In**

- Jev beside the Claude API and Claude Code, for the categories, with `TYPESAFE_API_KEY` from `src/env.ts`.
- One request a title with a yes/no question for each category, on the definitions that are there. What is stored: the probability and the cut, beside what is stored today, so that a new cut needs no new run.
- The page tells the choice plainly: cheaper and faster, and it leaves out more. A title's categories show the probability where Claude gives a reason.
- The definitions that changed in T077 tried on Jev, and the cut set again, before it can be chosen.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- **The curator and the dossier refresh.** Jev answers questions with probabilities. It writes no text and searches no web, which is what those two do, so the app does not offer it there.
- Judging again what Claude has judged, a mix of the two models (the test found none that pays), and Jev for ranking titles by taste.

## Notes

- The test on the new definitions costs under $1 and needs no permission. The report gives what it cost.
- Report of the test: `T074-jev.md` with the orchestrator's reports. Model `jev-1.16.0`, pinned; cut 0.75. A new model or a changed definition needs a new cut, so a labelled set has to stay for it.
- **Public facts about titles only.** By the reading of the terms in that report, data goes mostly to the United States with no fixed time of deletion. No watch history, no answer and no viewer is sent.
- Switching to Jev touches new titles only. The stored judgements, and people's corrections above them, stay.
- Counted from input tokens (about 7,600 a title; output is free). The price was halved until 31 December 2026: read it again, and Jev's present documentation, before building.
- The sealed labels of the audit have been read, so a check of the new definitions needs other labels.

## After the deploy

Nothing here holds up the build or the merge.

1. `TYPESAFE_API_KEY` is set on the production host, if Jev is to be used there.

## Acceptance criteria

- [ ] **AC1**: It is as good as the test said.
  - _Verify (db):_ on labels not used for the cut, errors for Jev and for Sonnet with intervals, the changed definitions apart, and every miss by name. Clearly worse than in the test: it is not offered, and the report says so.
- [ ] **AC2**: The named cases pass, or are shown.
  - _Verify (db):_ _Snatch_ and _Sherlock_ as in T077, and the list of the named cases that Jev fails.
- [ ] **AC3**: New titles are sorted.
  - _Verify (unit):_ with a stand-in, a title added today has its categories before the next rebuild, and with Jev down it keeps the rules and is asked again.
- [ ] **AC4**: What was paid for stays.
  - _Verify (db):_ after a switch to Jev and back, no judgement of Claude and no correction has changed.
- [ ] **AC5**: Nothing private leaves, and nothing is paid by accident.
  - _Verify (unit):_ a request holds the title's public facts alone, the limits hold, the key is never logged, and without it Jev cannot be chosen.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
