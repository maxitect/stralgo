---
id: T006
title: "Spike S4: embedding model choice"
type: chore
milestone: M0
epic: E2
depends_on: [T005]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §4.6", "SPEC §6.2", "SPEC §10.6", "SPEC §11"]
skills: ["zod4"]
---

# T006: Spike S4: embedding model choice

## Context

Taste match, attribution, diversity and _Because You Watched X_ all rest on one vector per title. The model is expensive to change later, because every title must be re-embedded. This spike picks it (D8) on evidence from the real library.

## Scope

**In**

- `src/engine/document.ts`: the pure function that builds a title's embedding document, per the template in `SPEC §4.6`, with unit tests.
- A throwaway script `scripts/spike-s4.ts` that:
  - assembles about 2,000 titles: the library, plus TMDB recommendations of the watched titles, from the S3 captures and a further fetch;
  - embeds every document with each candidate model;
  - writes vectors to `.private/embeddings/<model>/`.
- Three candidates: two current hosted embedding models from different providers, and one small model that runs on CPU within the memory sizes of `SPEC §10.6`. Choose them from current documentation and name them in the report.
- Two evaluations per model:
  - **Neighbours.** For ten favourites the user names, the 10 nearest titles. The user reads the lists blind (models labelled A, B, C) and ranks them.
  - **Retrieval.** Leave-one-out over the positively watched titles: hide one, rank the 2,000 by mean similarity to the 5 nearest remaining watched titles, record the hidden title's rank. Report the median rank and recall@100 per model.
- Per model: dimension, cost to embed 50,000 documents, time taken, and for the CPU model its peak memory.
- `SPEC §11` row D8 filled in; `SPEC §4.6` updated with the model id and dimension. If the document template changed during the spike, `SPEC §4.6` shows the final one.

**Out**

- The production pipeline, table and index (T017).

## Notes

- Check each provider's current documentation for model names, input limits and prices. Do not choose from memory.
- D8's default is a hosted API, so that an instance needs no GPU and fits the sizes in `SPEC §10.6`. The CPU model is chosen only if it clearly wins and fits those sizes.
- A watched title is "positive" here by a rough rule (flagged watched, or a series past its third episode). The real engagement engine arrives in T019; the rule only needs to be the same for every model.
- If two models are close, prefer the cheaper one with the smaller dimension.
- Vectors and neighbour lists of the real library stay in `.private/`. The report gives scores and the user's ranking, and names no watched title and no favourite.
- The document builder's unit tests use invented titles.

## Human steps

1. Create API keys for the two hosted providers the implementer proposes; put them in the local `.env`.
2. Name ten favourites, spread across the tastes of every viewer in the household.
3. Read the three blind neighbour lists for each favourite and rank the models.

## Acceptance criteria

- [ ] **AC1**: The document builder follows the spec template.
  - _Verify (unit):_ `src/engine/document.test.ts` covers a film, a series, and a title with missing keywords and cast.
- [ ] **AC2**: All three models were evaluated on the same titles.
  - _Verify (cli):_ `pnpm tsx scripts/spike-s4.ts --report` prints one row per model with title count, dimension, median rank and recall@100; the title counts match.
- [ ] **AC3**: The user's blind ranking is recorded.
  - _Verify (human):_ the report quotes the ranking and maps A, B, C back to model names.
- [ ] **AC4**: The decision is recorded with its cost.
  - _Verify (code):_ `SPEC §11` D8 reads "Decided" and names the model, dimension and estimated cost for 50,000 titles; `SPEC §4.6` names the same model.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
