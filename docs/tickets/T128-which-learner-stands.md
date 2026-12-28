---
id: T128
title: "Which learner stands: the linear one, the pretrained one, or neither"
type: feat
milestone: M5
epic: E6
depends_on: [T126, T127]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.3", "SPEC §6.4", "SPEC §6.5", "SPEC §9.2", "SPEC §9.7", "SPEC §10.3", "SPEC §11"]
skills: []
---

# T128: Which learner stands: the linear one, the pretrained one, or neither

## Context

T126 built a linear model of each viewer's taste and T127 a pretrained one, both behind the part `learned` of the score, which weighs nothing yet. This ticket measures them against the engine as it is, by a rule fixed here before any figure, and adopts one, or neither.

**Read `docs/research/learned-taste.md` first, all of it, then T126 and T127 and their reports.** Section 6 of the research says what this test can and cannot show.

## Scope

**In**

- `scripts/test-learned.ts`: the sections below.
- SPEC §9.2: the protocol, copied from this ticket **before the first figure and committed alone**, then the results.
- If the linear learner stands: its weight in `params.ts`; a column `learned` on `recommendation_items`, written by `rebuild`; the part named wherever the parts of a score are listed (`src/api/rows.ts`, `src/api/schema/rows.ts`, and where the front end shows them), so that the concept part is still the total less the stored parts; SPEC §6.3, §6.4, §10.3 and a decision row in §11.
- If the pretrained learner stands: the decision in SPEC §11 and nothing in `params.ts`. Its daily job, table and container are the next ticket, which the orchestrator writes from this one's report.
- If neither stands: the decision in SPEC §11 and no other change.
- `docs/research/learned-taste.md`: a last section, _Result_, of a few lines.

**Out**

- Any value, setting or candidate that is not in the table below.
- Weak negatives, another model, another weight (research §5.10). Each is another test.
- A reason (SPEC §6.9) from the learner.
- Anything on the production host.

## The protocol

Written before any figure. Copy it into SPEC §9.2 as it stands.

**The candidates.** For each learner that reached this ticket (`linear` with the `learned_l2` of T126; `tabpfn-open` and, if T127 measured it, `tabpfn-latest`, each with the one setting T127 sent on), two forms:

| Form | `w_taste` | `w_learned` | Why |
|---|---|---|---|
| `added` | 0.55 | 0.20 | The learner beside taste, at the weight of quality and of people. Taste keeps its say |
| `in place` | 0 | 0.55 | The learner instead of taste. For information: it is adopted only as written below |

That is four to six candidates. Every other weight and parameter stays as `params.ts` has it.

**Splits.** Those of the test of the scale of taste (SPEC §9.2, T084): windows of 5 finished titles for the next watches, windows of 15 as a check, and every open answer held out a quarter at a time. The sealed answers are those of `.private/labels/sealed-learned.csv` as T126 made it, made again by T126's command if this ticket's database is newer. They leave before anything is worked out.

**Equal terms.** Every candidate gets the same hidden titles, held out answers and pool as the engine it is compared with.

**A candidate is adopted only if all of this holds.**

1. _Nothing gets worse._ For each viewer, the 95% paired intervals of recall@100 and of the mean change in log2 rank on the windows of 5, of recall@100 on those of 15, and of liked over disliked over all pairs, do not lie wholly on the worse side. Liked over disliked does not fall by more than 0.02.
2. _Something gets better._ Next watches: over the viewers together, a two-sided sign test below 0.05 on titles gained and lost, with the interval of recall@100 wholly above zero. Or order: liked over disliked with an interval wholly above zero for a viewer.
3. _It is not popularity._ For each viewer, liked over disliked over the pairs of similar votes does not fall by more than 0.02.
4. _The rows stay good._ In the first 20 places of _For Us_ and of each own row, held out titles that were liked or wanted are not fewer, and refused ones not more, beyond the interval.
5. _The viewers stay comparable._ Of the first 100 titles of the _For Us_ film row and of the series row together, the same viewer is not the lower one for more than 80%, or for more than now if that is higher.
6. _The sealed answers agree._ On them, liked over disliked has an interval wholly above zero for a viewer with at least 10 pairs, and falls for no such viewer by more than 0.02.

- A candidate that passes points 1 to 5 by its next watches alone is not adopted: the hidden watches have been read by every earlier test, and no unread ones exist to confirm it.
- **The sealed answers are read once**, after points 1 to 5 are settled for every candidate, and only for the candidates that passed them. If none passed, they stay unread.
- `in place` is adopted only if it passes and the `added` form of the same learner does not.
- **Of several that pass**, the larger gain in liked over disliked on the sealed answers, summed over the viewers with at least 10 pairs, stands. If the 95% paired interval of the difference between the two best includes zero, they are equal, and of equals: `linear` before `tabpfn-open` before `tabpfn-latest`, and `added` before `in place`. The cheaper and the freer one wins a tie.
- **`tabpfn-latest` is never adopted here.** If it would stand, the decision row says so with its figures and its licence, the best candidate of the other two is adopted in its place if one passed, and the report asks the maintainer.
- If none passes, nothing changes.

**What it can show.** As research §6: about 6 titles gained and none lost of 55 are needed for the sign test; the sealed answers are mostly of one viewer and say nothing about next watches; the regularisation and the dimensions were chosen on the open answers, which flatters points 1 and 2 a little and not point 6.

**Comparisons planned.** Up to six candidates, one test of next watches each and two of order: up to 18. By chance alone about one or two would pass a single test at 0.05. Point 6 is the guard.

**For information, deciding nothing.** For each candidate: the titles of each finished row's first 20 that differ from the engine's; and the same between two builds of the same candidate, one with and one without each viewer's 10 latest open answers, beside the engine's own figure. The second says how much a day's answers move a row.

## How it is built

1. Commit the protocol to SPEC §9.2 alone, before running anything with a weight above 0.
2. Add to `scripts/test-learned.ts`, on the pattern of `scripts/test-taste-scale.ts` and with what `src/backtest/trial.ts`, `full-rows.ts` and `row-order.ts` export:

| Section | What it prints | Point |
|---|---|---|
| `watches` | `watchLines` on `FIVES` and `FIFTEENS`, each candidate against `engine` | 1, 2 |
| `answers` | `orderLines`, all pairs and pairs of similar votes | 1, 2, 3 |
| `rows` | `rowTable`, the engine and each candidate | 4 |
| `compare` | `lowestCounts` for _For Us_, and the titles changed | 5, information |
| `moved` | the rows with and without the 10 latest open answers | information |
| `sealed` | the one reading, for `--candidate <name>` alone | 6 |

   A candidate is a `Variant` with `settings` (the weights of its form) and, for the pretrained learner, `learned` from the cache of T127.
3. Run the pretrained learner's sections through the record, fetch and read passes of T127. Start the service against this ticket's database. Use T127's cache directory: what it holds is not fetched again.
4. If T127 reported more than 3 minutes for a call, the `rows` and `moved` sections build one day's rows and not seven, **for every candidate and the engine alike**. Write that into SPEC §9.2 before running them.
5. Settle points 1 to 5 for every candidate and write the table. Only then run `--section sealed`, once for each candidate that passed. The report gives the time of each reading.
6. Adopt by the rule. Then, in this order:
   - **`linear`**: the weights of its form in `params.ts`; `pnpm db:generate` for the column (a real, nullable, as the other parts are; old rows keep null); `rebuild` writes it; the parts listed by `src/api/rows.ts` include it, and the concept part stays the total less every stored part. A test proves that for a row with the new part and for an old row without it. Then `pnpm db:migrate`, `pnpm test`, `pnpm backtest --anonymise`, and `pnpm job rebuild` twice (the second writes nothing).
   - **`tabpfn-open`**: nothing in `params.ts`. The report gives the next ticket what it needs: the setting, the time and memory of a call from T127, and that `rebuild` must get the values as rows, written by a job, since no request handler and nothing under `src/engine/` may call the service.
7. SPEC §9.2 gets the result as the earlier tests have theirs: one table of every candidate's figures per viewer, `*` on an interval that leaves out zero, and a sentence saying what stands. §11 gets the next free decision row.

## Notes

- **Never give the part a weight on the real pool by any other command than `scripts/test-learned.ts` with `--sealed-ids`** (T126 §6), until point 6 has been read. After an adoption `pnpm backtest` may run as always.
- Figures are per viewer as `viewer-1`, `viewer-2`. No title is named anywhere.
- The migration, if there is one, adds a nullable column: the version that still serves ignores it.
- `w_quality`, `w_fresh` and `w_people` are not touched, whatever stands. If something is adopted, each is run at half and at one and a half times on it, for information, as T084 planned. Changing one is another test.

## After the deploy

Nothing here holds up the build or the merge.

1. If a learner was adopted, the blind verdicts on a version of the engine (SPEC §9.7) are set to compare the rows with and without it, and the report on them is read when enough have come in.

## Acceptance criteria

- [ ] **AC1**: The protocol was written first.
  - _Verify (code):_ the commit that adds it to SPEC §9.2 holds no figure and comes before every other commit of the branch.
- [ ] **AC2**: Points 1 to 5 are settled for every candidate.
  - _Verify (backtest):_ the output of `watches`, `answers`, `rows` and `compare`, and the table in SPEC §9.2 with each point passed or failed per candidate.
- [ ] **AC3**: The sealed answers were read once, or not at all.
  - _Verify (code):_ the report lists every run of `--section sealed` with its time and candidate: one for each candidate that passed points 1 to 5, none for the others, none before the table of AC2.
- [ ] **AC4**: The decision follows the rule.
  - _Verify (code):_ the decision row of SPEC §11 names what stands and the point each other candidate failed, and `params.ts` agrees with it.
- [ ] **AC5**: If the linear learner stands, the part is stored and shown.
  - _Verify (db):_ after `pnpm job rebuild`, `recommendation_items.learned` is not null on the new run and null on the runs before it.
  - _Verify (api):_ the breakdown of a title lists the part, and its parts sum to its score.
  - _Verify (unit):_ the concept part is right for a row with the new part and for one without.
- [ ] **AC6**: If the linear learner stands, a rebuild is still idempotent and within its limits.
  - _Verify (cli):_ `pnpm job rebuild` twice: the row counts before, between and after; its time and the memory at its peak against SPEC §10.6.
- [ ] **AC7**: If nothing stands, nothing changed.
  - _Verify (backtest):_ `pnpm backtest --anonymise` prints the report it printed before the ticket, and the branch touches no file under `src/` but the script's own needs.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2), and `pnpm backtest --anonymise` runs.
