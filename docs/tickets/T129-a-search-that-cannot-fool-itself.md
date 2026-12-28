---
id: T129
title: "Search the learner's settings overnight, on answers kept apart for it"
type: feat
milestone: M5
epic: E6
depends_on: [T128]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.3", "SPEC §6.4", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T129: Search the learner's settings overnight, on answers kept apart for it

## Context

T126 to T128 tried a handful of settings, each written down first, because a thousand answers and 55 hidden watches cannot bear more: whoever tries two hundred settings and keeps the best finds one that is good by luck. This ticket lets a program try many, and stays honest by a split in three. It searches on one part of the answers, scores its single best on a second part it never searched on, and confirms on answers nobody had given when the search ran.

**Read `docs/research/learned-taste.md`, then T126, T127 and T128 with their reports.** The search is a script with its budget in its code. The implementer writes and runs the script. The implementer does not try settings by hand, before or after it.

## Scope

**In**

- `scripts/search-learned.ts`: the search, the one scoring of its best, and the one confirmation.
- `src/engine/learned.ts` and `params.ts`: the two new settings below, both off by default.
- SPEC §9.2: the protocol, copied from this ticket and committed alone before the first trial, then the results. §11: a decision row.
- If a setting is adopted: what T128 step 6 lists for the learner in question, where T128 has not done it already.
- `docs/research/learned-taste.md`: the _Result_ section gets a paragraph.

**Out**

- A setting, a range or a learner not in the tables below. A network of any kind. Another model in the service.
- Any trial outside the script. Any second search.
- `w_quality`, `w_fresh`, `w_people`, `w_intent`, `w_curator`, `w_concept` and every parameter of taste.

## The protocol

Written before any trial. Copy it into SPEC §9.2 as it stands.

**Who is searched.** `linear` always. `tabpfn-open` if T127 reported a call of 3 minutes or less. `tabpfn-latest` never.

**Three parts of the answers.**

| Part | Which answers | Read by |
|---|---|---|
| Inner | Open answers whose title is in quarter 0 or 2 (`foldOf`, `src/backtest/opinion-order.ts`) | The search, as often as its budget allows |
| Outer | Open answers of quarters 1 and 3, and every answer of T126's sealed list | Once, for the best setting of each learner |
| Fresh | Every answer changed after T128 was merged (`gh pr view <T128's pull request> --json mergedAt`) | Once, for a setting that passed on the outer part |

- While the search runs, the outer and fresh answers leave before anything is worked out, as sealed answers do (`sealAnswers`, `src/backtest/splits.ts`). The models of the search are therefore fitted on about half the answers. A setting that suits half may regularise a little too much for all: that is the price, and it errs on the cautious side.
- **Next watches.** Windows of 5 (`FIVES`, `src/backtest/trial.ts`). The latest 4 of each viewer are outer, the earlier ones inner. All have been read by earlier tests, so they can refuse a setting and cannot adopt one.

**What is searched.**

| Setting | Range | Learner |
|---|---|---|
| `learned_l2` | 0.0001 to 1, evenly in its logarithm | linear |
| `w_learned` | 0.05 to 0.55 | both |
| `w_taste` | 0 to 0.55 | both |
| `learned_plain_weights` | 0 or 1: every row weighs the same within its side | both |
| `learned_negatives` | 0, 0.5, 1 or 2: titles drawn from the candidates as not liked, as a multiple of the liked rows | both |
| `dimensions` | 32, 64, 128 or 256 | tabpfn-open |

**Drawn negatives** (research §5.10) are built so that no title teaches its own score. The candidates are split in two halves by the parity of `eighthOf(titleId)` (`src/backtest/splits.ts`). One model draws its negatives from the first half, by `seeded` (`src/engine/clusters.ts`) from `learned_seed = 1`, and scores the second; another does the reverse. The drawn titles together weigh as much as the anti-exemplars together. The raw values of both halves are ranked as one. With `learned_negatives = 0` nothing of this runs and the values are those of T126 to the last bit.

**The search.** Seeded and written in the script: nothing about it is decided while it runs.

1. 150 trials for `linear`, each setting drawn independently from its range. Then 50 more, drawn within a fifth of each range around the best so far.
2. For `tabpfn-open`, 12 settings of what the service is asked (`dimensions`, `learned_negatives`, `learned_plain_weights`), drawn once, each with 10 draws of the two weights: 120 trials, 12 sets of requests. The cache of T127 is used, so nothing is fetched twice.
3. A trial is **refused** if, on the inner windows, the viewers together have fewer titles in the first 100 than the engine has. Among the others the **figure** is liked over disliked on the inner answers, all pairs, a quarter held out in turn, summed over the viewers with a model.
4. Every trial is a line of `<main checkout>/.private/learned-search/trials.csv`: learner, settings, refused or not, figure. The file is not committed. The script will not start if the file exists: a search is run once.
5. The best trial of each learner goes on. Of trials within 0.005 of the best, the one with the largest `learned_l2`, then the smallest `learned_negatives`, then the smallest `w_learned`.

**The outer part.** For the best of each learner, once: points 1 to 5 of T128's rule, against the engine as `params.ts` has it after T128, with the models fitted on the inner and outer answers together, a quarter of the outer held out in turn, and the next watches of the outer windows. Point 2 can be met by order alone.

**The fresh part.** For a setting that passed, once: point 6 of T128's rule on the fresh answers. With fewer than 10 pairs for every viewer it cannot be read: the setting is recorded and not adopted, and the step under _After the deploy_ reads it later.

**Adoption.** As T128: ties go to `linear`; `tabpfn-open` is recorded for its own ticket and changes no parameter here. If nothing passes, nothing changes.

**What it can show.** The inner part is about half the answers of 25 December 2026, so the search is noisy and its best figure is too high by what luck gave it: only the outer and fresh figures are reported as results. Two hundred trials are scored on the same inner answers, which is why none of them counts as evidence.

## How it is built

1. Commit the protocol to SPEC §9.2 alone.
2. `learned_plain_weights`, `learned_negatives` and `learned_seed` in `params.ts` and `src/engine/learned.ts`, with unit tests: off, every value of T126 is unchanged; on, a drawn title is never scored by the model that drew it; two runs draw the same titles.
3. The script, with `--part inner | outer | fresh`. `outer` and `fresh` take `--trial <line>` and refuse to run without the trials file, or a second time for the same line (they write a marker beside it).
4. Dry run on the synthetic fixtures (`pnpm db:seed:fixtures`), with a budget of 5 trials, to prove the script end to end. Only then the real run.
5. The real run of `--part inner` in the background. It prints a line every 10 trials and no title.
6. `--part outer` for each learner's best, then the table, then `--part fresh` for what passed.
7. Results into SPEC §9.2 and §11.

## Notes

- **The implementer changes no setting by hand and reruns nothing because a figure disappoints.** A crash is fixed and the search restarted from an empty trials file with the same seed, and the report says so.
- The trials file, the cache and the sealed lists hold a viewing history: `.private/` in the main checkout, by absolute path, quoted nowhere.
- Figures per viewer are `viewer-1`, `viewer-2`.
- The service must run against this ticket's database for the pretrained learner (T127).
- The fits of a linear trial take seconds. If the whole search of `linear` would take more than 3 hours, report the time of the first 10 trials and stop.

## After the deploy

Nothing here holds up the build or the merge.

1. If a setting passed the outer part and the fresh answers were too few, `--part fresh` is run once when each viewer has given 10 pairs of liked and disliked answers since T128 merged. The orchestrator notes the date in `.private/checks-after-deploy.md`.

## Acceptance criteria

- [ ] **AC1**: The protocol was written first.
  - _Verify (code):_ the commit that adds it to SPEC §9.2 holds no figure and comes before every other commit of the branch.
- [ ] **AC2**: With the new settings off, nothing changes.
  - _Verify (unit):_ the values of T126's tests are equal to the last bit; `pnpm backtest --anonymise` prints the report it printed before.
- [ ] **AC3**: A drawn title never teaches its own score, and draws repeat.
  - _Verify (unit):_ the two tests of step 2.
- [ ] **AC4**: The search read the inner part alone.
  - _Verify (unit):_ on fixtures, no outer or fresh answer is in any profile or any scored pair of `--part inner`.
  - _Verify (code):_ the report lists every command run with a weight above 0.
- [ ] **AC5**: The budget held.
  - _Verify (cli):_ the trials file has 200 lines for `linear` and, if searched, 120 for `tabpfn-open` over 12 sets of requests; a second start of `--part inner` is refused.
- [ ] **AC6**: The outer and fresh parts were read once each.
  - _Verify (cli):_ a second run of either for the same trial is refused; the report gives the time of each reading.
- [ ] **AC7**: The decision follows the rule.
  - _Verify (code):_ the table in SPEC §9.2 gives, per learner, the best trial's settings, its inner figure marked as not a result, each point of the outer part passed or failed, and the fresh part read or not; the decision row of §11 and `params.ts` agree with it.
- [ ] **AC8**: If a setting of the linear learner is adopted, T128's AC5 and AC6 hold for it.
  - _Verify (db, api, cli):_ as written there.
- [ ] **AC9**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2), and `pnpm backtest --anonymise` runs.
