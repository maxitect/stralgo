---
id: T071
title: "Retest the embeddings on real answers"
type: chore
milestone: M5
epic: E2
depends_on: [T070]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.6", "SPEC §6.2", "SPEC §9.2", "SPEC §11"]
skills: [zod4]
---

# T071: Retest the embeddings on real answers

## Context

Taste match, diversity and _Because You Watched_ rest on one vector per title. The model was chosen (D8, T006) from 91 watched titles in a pool of 2,000, by a rough rule for what counts as liked, before anyone had rated anything. `gemini-embedding-2` won on recall, while the maintainer's blind reading of the neighbours leaned to `voyage-4`. There are now real likes, dislikes and favourites to choose by.

## Scope

**In**

- The present vectors, measured on T070's splits: does closeness tell liked from disliked, and favourites from merely liked titles? For films and series apart, and for each viewer.
- **The document** (`SPEC §4.6`): the present text against variants, such as without cast, without keywords, or with the plot alone. Each variant answers one question, decided beforehand.
- **The model:** the present one against `voyage-4` and at most two current models, chosen from today's documentation, with their price, input limit and dimension.
- Each candidate through the whole engine, with nothing else changed, as well as by similarity alone.
- A recommendation: keep, change the document or change the model, with the gain, its interval, and the cost and time to embed the whole catalogue again. `SPEC §11`, D8, gains the result.

**Out**

- Changing the stored vectors, the model in production or the column's dimension: a ticket of its own, if the result asks for it.

## Notes

- Load the answers and the library first, then a fixed random sample of the catalogue as the pool: about 6,000 titles in all. The same titles for every candidate.
- **Paid calls:** the maintainer approved the spending for this ticket in advance (25 December 2026) and need not be asked. That covers embedding calls for the candidates in scope, and nothing else. At D8's price, 6,000 titles cost about $0.20 per run of `gemini-embedding-2`. Estimate every run first, stop a run that goes far beyond its estimate, and keep all vectors in `.private/embeddings/` so that nothing is paid for twice.
- Use providers whose key is in the local `.env` already (Gemini and Voyage), and models that run locally. A candidate that needs a new key is named in the report and left out.
- The documents hold public catalogue facts only. No answer, viewer or history leaves the machine.
- Never compare vectors of two models or two documents with each other.
- Change only for a clear gain: a new model means embedding 28,000 titles again, a migration if the dimension differs, and new tuning. A tie keeps the present one.
- T070 may show that the vectors are not the weak part. If so, say it and do the first two parts of the scope only.

## Acceptance criteria

- [ ] **AC1**: Every candidate had the same test.
  - _Verify (backtest):_ equal titles, splits and pool for each, with the counts printed.
- [ ] **AC2**: The result rests on real answers.
  - _Verify (backtest):_ per candidate and viewer: liked over disliked, favourite over liked, recall@100 and median rank, by similarity alone and through the engine, with intervals, and confirmed on the sealed quarter.
- [ ] **AC3**: The spending is accounted for.
  - _Verify (cli):_ the estimate and the actual tokens and cost of each run.
- [ ] **AC4**: The decision is recorded.
  - _Verify (code):_ D8 holds the figures and the decision. The orchestrator takes the recommendation, and the briefing tells the maintainer.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
