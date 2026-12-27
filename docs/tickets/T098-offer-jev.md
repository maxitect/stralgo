---
id: T098
title: "Jev as a choice for the categories"
type: feat
milestone: M6
epic: E10
depends_on: [T090, T097]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T098: Jev as a choice for the categories

## Context

T090 tested Jev and did not offer it, by a limit that its own review found weakly founded (D37). The maintainer decided on 27 December 2026 to offer it: which category a title belongs to is a matter of judgement, the labels of the test were a Claude model's own, and a household may prefer either.

## Scope

**In**

- Jev beside the Claude API and Claude Code, for the categories, with `TYPESAFE_API_KEY` from `src/env.ts`. The model is `jev-1.16.0`, pinned, and the cut 0.75.
- One request a title with a yes/no question for each category, on the definitions that are there. Stored: the probability and the cut, beside what is stored today, so that a new cut needs no new run.
- **The page tells the choice neutrally**: what it costs, that it is faster, that it gives a probability and no reason, and that the two sort some titles differently. It calls neither more accurate.
- A title's categories show the probability where Claude gives a reason.
- `docs/SPEC.md`: the sections above. A new decision row in §11 takes the place of D37's outcome and keeps its figures.

**Out**

- Another paid test, Jev as the default, a mix of the two models, and Jev for the curator or the dossiers: it writes no text and searches no web.
- Judging again what Claude has judged.

## Notes

- Keep Jev's question and criteria for each category apart from the definitions that Claude reads, even while they say the same: T117 tunes them one by one.
- `reports/T089.md`, "Contract", says where a provider is added. The wording of the questions, the client and the replies of the tests are with the orchestrator's reports T074 and T090.
- IMDb's genres decide over Jev as they do over Claude (T097).
- **Public facts about titles only.** No watch history, no answer and no viewer is sent.
- Switching to Jev touches new titles only. Stored judgements and people's corrections stay.
- Cost is counted from input tokens, about 7,600 a title. Show the standard price: the halved one ends on 31 December 2026.

## After the deploy

Nothing here holds up the build or the merge.

1. `TYPESAFE_API_KEY` is set on the production host, if Jev is to be used there.

## Acceptance criteria

- [ ] **AC1**: It can be chosen, and the page is fair to both.
  - _Verify (browser):_ at 390×844, Jev chosen and left again, with the text as above.
- [ ] **AC2**: New titles are sorted.
  - _Verify (unit):_ with a stand-in, a title added today has its categories before the next rebuild, and with Jev down it keeps the rules and is asked again.
- [ ] **AC3**: What was paid for stays.
  - _Verify (db):_ after a switch to Jev and back, no judgement of Claude and no correction has changed.
- [ ] **AC4**: Nothing private leaves, and nothing is paid by accident.
  - _Verify (unit):_ a request holds the title's public facts alone, the limits hold, the key is never logged, and without it Jev cannot be chosen.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
