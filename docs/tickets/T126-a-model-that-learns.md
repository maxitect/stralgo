---
id: T126
title: "A small model learns each viewer's taste, fitted again at every rebuild"
type: feat
milestone: M5
epic: E6
depends_on: [T084]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.3", "SPEC §6.2", "SPEC §6.3", "SPEC §6.4", "SPEC §6.5", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T126: A small model learns each viewer's taste, fitted again at every rebuild

## Context

Taste (SPEC §6.2) is a mean over the nearest exemplars: every dimension of a vector counts alike and nothing is fitted. A regularised linear model over the same vectors can learn which directions matter to each viewer. This ticket builds it as a new part of the score, `learned`, that weighs nothing yet. T127 plugs a second learner into the same place, and T128 compares and decides.

**Read `docs/research/learned-taste.md` first, all of it.** It says why each choice below was made. Do not revisit those choices here: if one cannot be built as written, stop and report.

## Scope

**In**

- `src/engine/learned.ts` and `src/engine/learned.test.ts`: the rows, the fit, and the part.
- `src/engine/params.ts`: the parameters listed below.
- `src/engine/score.ts`, `src/engine/rows.ts`, `src/jobs/rebuild.ts`, `src/backtest/run.ts`, `src/backtest/full.ts`: the part reaches the score, in the rows and in the backtest.
- `scripts/test-learned.ts`: the measurement, on the pattern of `scripts/test-taste-scale.ts`.
- `docs/SPEC.md`: §6.3 (a bullet for the part), §6.4 (the formula and `w_learned = 0`), §9.2 (the rule for the regularisation and its result), §11 (the next free decision row).

**Out**

- Any weight above 0 in `params.ts`, and any change to a row that is served: T128.
- A column for the part in `recommendation_items`: T128, if it is adopted. With weight 0 the part adds 0, so what `src/api/rows.ts` works out as the concept part stays right.
- Titles drawn from the pool as weak negatives (research §5.10), a network, a reduction of the vectors' dimensions, a dependency.
- A reason (SPEC §6.9) from the model.

## How it is built

Each step names what it must leave unchanged. Read the named file before editing it.

### 1. Parameters (`src/engine/params.ts`)

| Name | Value | Meaning |
|---|---|---|
| `w_learned` | `0` | Weight of the part in the viewer score, beside the others of SPEC §6.4 |
| `learned_l2` | `0.01`, then as step 7 finds | `λ` below |
| `learned_min_answers` | `10` | The least rows on each side, liked and not, for a viewer to have a model |
| `learned_max_steps` | `1000` | The most steps of the fit |
| `learned_tolerance` | `1e-7` | The fit stops when the length of the gradient is below it |

All numeric, so `--try` and `withSettings` (`src/backtest/compare.ts`) can set them.

### 2. The rows

```
learnedRows(profile, vectors) → { titleId, liked, weight, vector }[]
```

- `profile` is `Pick<ReturnType<typeof buildProfile>, 'exemplars' | 'antiExemplars'>`, the type `score.ts` already calls `Profile`. Derive it, do not retype it.
- Use `embedded` from `src/engine/score.ts`: it drops a title with no vector and gives unit vectors. Exemplars are `liked: true`, anti-exemplars `liked: false`, each with its profile weight.
- **Sorted by `titleId`**, so that sums of floating point numbers do not depend on the order the rows were read in. Without this, AC3 fails by a rounding error.

### 3. The fit

A raw learner is a function from rows and candidates to a value per candidate, higher for a likelier like:

```
type RawLearner = (rows, candidateIds, vectors) => ReadonlyMap<string, number>
```

`linear: RawLearner` is this ticket's. T127 supplies another, so keep the type exported and the linear fit behind it.

The linear fit, exactly:

1. `m` = the plain mean of the rows' unit vectors (not weighted). Each row's features are `x = [v − m, 1]`: 769 numbers. A candidate's are `[unit(v) − m, 1]` with the same `m`.
2. Weights: `ωᵢ = 0.5 × weightᵢ / (sum of the weights on row i's side)`, so each side sums to a half and all to 1.
3. Loss: `f(θ) = Σ ωᵢ · (log(1 + e^{sᵢ}) − yᵢ·sᵢ) + (λ/2)·‖θ‖²`, with `sᵢ = θ·xᵢ`, `yᵢ` 1 for liked and 0 otherwise, `λ = learned_l2`. The constant's weight is penalised with the rest (research §5.6). Write `log(1 + e^s)` as `Math.max(s, 0) + Math.log1p(Math.exp(-Math.abs(s)))`, as `likeCurve` in `src/engine/scales.ts` does, or it overflows.
4. Gradient: `∇f(θ) = Σ ωᵢ · (σ(sᵢ) − yᵢ) · xᵢ + λ·θ`, `σ(s) = 1 / (1 + e^{−s})`.
5. Constants: `R²` = the largest `‖xᵢ‖²` over the rows; `L = 0.25 × R² + λ`; `β = (√L − √λ) / (√L + √λ)`. (`‖xᵢ‖²` includes the appended 1.)
6. Start at `θ = 0`, `θ_prev = 0`. Each step: `y = θ + β·(θ − θ_prev)`; `θ_prev = θ`; `θ = y − ∇f(y) / L`. Stop when `‖∇f(θ)‖ < learned_tolerance` or after `learned_max_steps`. Reaching the last step is not an error: the fit is used as it is.
7. A candidate's value is `θ·x`.

Use `Float64Array` throughout. No random number is drawn anywhere.

### 4. The part

```
type LearnedOf = (profile, vectors, candidateIds) => ReadonlyMap<string, number>
learnedWith(raw: RawLearner): LearnedOf
viewerLearned: LearnedOf = learnedWith(linear)
```

`learnedWith` does everything that is the same for any learner:

1. Builds the rows. With fewer than `learned_min_answers` on either side it returns an empty map: the part is then 0 for every title of that viewer.
2. Keeps the candidates that have a vector, as `viewerTaste` does.
3. **A title never teaches its own score** (research §5.3). Let `own` be the rows whose title is among the candidates. With none, one call of `raw` over all rows and all candidates. With some, two calls: all rows for the candidates that are not rows, and the rows without `own` for the candidates that are. If the second set of rows falls below `learned_min_answers` on a side, those candidates get no entry.
4. Turns the raw values of all candidates together into a percentile rank with `rescaleTaste` from `src/engine/score.ts`.

### 5. Into the score

- `score` in `src/engine/score.ts` takes `viewer.learned?: ReadonlyMap<string, number>` and adds `learned: params.w_learned * (viewer.learned?.get(imdbId) ?? 0)` to the breakdown. `Breakdown` gets `learned: number` beside `concept: number`, since neither has a column.
- `household` in `src/jobs/rebuild.ts` gives each viewer `learned`, from a `learnedOf = viewerLearned` in `HouseholdInput` beside `tasteOf`, over the same `eligibleIds(viewer.id)` taste is given. The viewer type of `src/engine/rows.ts` takes the field.
- `totalsOf` in `src/backtest/run.ts` gives the viewer `learned` over the pool, by a fourth argument `learnedOf: LearnedOf = viewerLearned`. `Variant` in `src/backtest/full.ts` gets `learned?: LearnedOf`, passed on where `variant.taste` is.
- **In all three places, when `params.w_learned === 0` the learner is not called at all** and `learned` is left undefined. Read the parameter when the function runs, not when the module loads: `withSettings` changes it while a comparison runs. This is what keeps today's rows, times and reports exactly as they are.
- Check every reader of `Breakdown`: `src/engine/rows.ts`, `src/jobs/rebuild.ts`, `src/api/rows.ts`, `src/backtest/row-order.ts`. None may store, print or count the new entry differently while it is 0.

### 6. The measurement (`scripts/test-learned.ts`)

On the pattern of `scripts/test-taste-scale.ts`, with what `src/backtest/trial.ts` exports:

- `--sealed-ids <csv>` is required and read with `loadSealedData`, so no figure can read a sealed answer.
- `--set name=value` (repeatable) applies parameters through `parseSettings` and `withSettings`.
- `--section part` prints, for each viewer, the order of the held out answers (liked over disliked: all pairs, and pairs of similar votes) for three variants beside the engine: `taste alone`, `learned alone`, and `engine with learned at 0.2`. A part alone is a `Variant` whose `settings` put every weight of SPEC §6.4 at 0 but its own at 1. If `orderLines` does not print the pairs of similar votes, add that figure from `voteBands` in `src/backtest/opinion-order.ts`.
- `--section time` prints the time of one fit and of scoring the pool, per viewer.
- It prints no title and no viewer's name: `label(i)` from `trial.ts`.

T128 adds the sections that decide. Keep the script's sections separate functions so that it can.

**Never run `pnpm backtest --try w_learned=…` on the real pool.** That command reads every answer, the sealed ones too. Only this script, with the sealed list, may give the part a weight there.

### 7. The regularisation

The sealed answers are every answer given after the last export of 25 December 2026. Make the list once, before any figure, from the ticket's own database:

```
psql "$DATABASE_URL" -At -F, -c "select 'imdb_id', 'viewer' union all (select o.title_id, v.slug from title_opinions o join viewers v on v.id = o.viewer_id where o.updated_at > '2026-12-25T18:21:13.119Z' order by 1, 2)" > <main checkout>/.private/labels/sealed-learned.csv
```

At least 180 lines are expected (SPEC §9.2 counted 180 on 26 December). With fewer, stop and report: the database is not the one meant. The file holds a viewing history: it stays under `.private/`, by absolute path, and its contents go in no report.

Then, with the rule written into SPEC §9.2 **before** the first run:

- Values tried: `learned_l2` of 0.001, 0.003, 0.01, 0.03, 0.1. No other.
- For each, `--section part`, every open answer held out a quarter at a time (what `orderLines` does).
- The figure is liked over disliked of `learned alone`, over all pairs, summed over the viewers that have a model.
- The largest wins. A value within 0.005 of the largest counts as equal, and of equals the largest `λ` stands: the more cautious model.
- The table of all five goes into SPEC §9.2, and the winner into `params.ts`.

This chooses on answers that T128 will also score on, which flatters the model a little. The sealed answers, unread, are the guard: T128 reads them once.

## Notes

- Tests use synthetic vectors of 8 dimensions and the invented viewers Alex and Sam. No real vector or title.
- One viewer and two: the fit is per viewer and reads no other viewer.
- The copy of the database is the one the orchestrator names (INSTRUCTIONS §3). It must hold the real answers and vectors.
- If the fit of a real viewer does not reach `learned_tolerance` within `learned_max_steps`, report the gradient's length at the end for each value of `λ`. Do not raise the parameters to hide it.

## Acceptance criteria

- [ ] **AC1**: With `w_learned = 0` nothing changes, and the learner is never called.
  - _Verify (unit):_ `score` gives the same total with and without `viewer.learned`; `totalsOf` and `household` do not call a `learnedOf` that throws.
  - _Verify (backtest):_ `pnpm backtest --anonymise` before and after the change prints the same report, and `pnpm job rebuild` twice on the same database writes the same rows as before the change.
- [ ] **AC2**: The fit finds the minimum.
  - _Verify (unit):_ on synthetic rows the gradient's length at the result is below `learned_tolerance`; liked rows around one direction and disliked around its opposite give a candidate in the first a higher value than one in the second; a larger `learned_l2` gives a shorter `θ`.
- [ ] **AC3**: Equal inputs give equal values.
  - _Verify (unit):_ two fits of the same rows are equal to the last bit, and so are fits of the rows in another order.
- [ ] **AC4**: A title never teaches its own score.
  - _Verify (unit):_ a candidate that is also a row gets the value of a fit made without the rows that are candidates; a candidate that is no row gets the value of the fit on all rows; with no overlap `raw` is called once.
- [ ] **AC5**: Too few answers give no model.
  - _Verify (unit):_ below `learned_min_answers` on either side the map is empty and the part is 0; with one viewer configured and with two, each viewer's model reads their own rows alone.
- [ ] **AC6**: The classes weigh the same.
  - _Verify (unit):_ doubling every weight on one side changes no value.
- [ ] **AC7**: The regularisation is chosen by the rule.
  - _Verify (backtest):_ the table of the five values per viewer in SPEC §9.2, the rule above it, and `learned_l2` in `params.ts` equal to the winner. The figures of `taste alone` stand beside it.
- [ ] **AC8**: Its cost is known.
  - _Verify (cli):_ `--section time` on the real pool: the time of a fit and of scoring, per viewer. A fit takes less than 2 seconds; if not, report it and stop.
- [ ] **AC9**: The sealed answers were not read.
  - _Verify (code):_ the script refuses to run without `--sealed-ids`, and the report lists every command that was run with a weight above 0.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2), and `pnpm backtest --anonymise` runs.
