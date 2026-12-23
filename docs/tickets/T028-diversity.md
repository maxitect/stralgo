---
id: T028
title: "Diversity: MMR and the hard caps"
type: feat
milestone: M3
epic: E6
depends_on: [T027]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §6.7", "SPEC §5.3", "SPEC §6.8", "SPEC §9.1"]
skills: []
---

# T028: Diversity: MMR and the hard caps

## Context

A row ordered by score alone fills with near-duplicates of the strongest exemplar. `SPEC §6.7` re-ranks each row by maximal marginal relevance and caps the top 10 by taste cluster and by type.

## Scope

**In**

- `src/engine/diversity.ts`: `mmr(candidates, vectors, lambda, size)` selecting `size` titles from a scored list, and `applyCaps(row, clusters)` enforcing the two caps of `SPEC §6.7` on the head of the row.
- Cluster membership for a candidate: its nearest taste-cluster centroid (T022) among the clusters of the viewers the row serves.
- `assembleRows` (T027) changed so each row is diversified before the next row starts filling.
- `src/engine/params.ts`: `mmr_lambda`, and new tunables: `mmr_window = 200` (how many top-scored candidates MMR selects from), `cap_top_n = 10`, `cluster_cap = 3`, `type_floor = 3`. List the new ones in `SPEC §6.7`.
- The backtest engine ranker applies the same re-rank to the head of its ranking, so recall@100 reflects it.

**Out**

- Exploration slots and their interaction with the caps (T029). Tuning `mmr_lambda` to the exit criterion (T031).

## Notes

- Order matters for the one-row-per-title rule: a title that MMR drops from _For Us_ must stay available to the viewer rows. Diversify, then mark as placed.
- _For Us_ has no cluster set of its own. Use the union of every viewer's clusters for its cap, and record that sentence in `SPEC §6.7`. A single-viewer household has no shared row, and its rows use that viewer's clusters.
- The type floor applies only to a mixed row (D9 in `SPEC §11`): _This Week's Picks_ and _Because You Watched_. The split rows hold one type each.
- When a cap cannot be met (fewer than three eligible series, one cluster holding the whole window), fill as far as the pool allows and keep the remaining positions in MMR order. The function never returns a short row because of a cap.
- MMR over the whole pool is wasteful; `mmr_window` bounds it. The window must be at least 100 in the backtest path.
- Diversity trades recall for variety. The backtest bound in AC6 is one hidden title per viewer.
- The backtest needs the real-data database described in T024 Notes. The committed report uses `pnpm backtest --anonymise`.

## Acceptance criteria

- [ ] **AC1**: MMR reduces to the score order when relevance is everything, and always keeps the best title first.
  - _Verify (unit):_ `src/engine/diversity.test.ts`: with `lambda = 1` the output equals the input order; for any `lambda` in `(0, 1]` the first title is the top-scored one.
- [ ] **AC2**: The output is a clean selection.
  - _Verify (unit):_ property tests pass: every output title is in the input, none repeats, the length is `min(size, input length)`, and the same input gives the same output.
- [ ] **AC3**: Near-duplicates are spread out and the cluster cap holds.
  - _Verify (unit):_ a fixture whose ten top-scored titles share one cluster yields at most `cluster_cap` of them in the top 10; with a pool made of a single cluster the row is still full.
- [ ] **AC4**: A mixed row carries films and series in its top 10.
  - _Verify (unit):_ a fixture with films scoring above every series yields at least `type_floor` series in the top 10; a single-type row is returned unchanged by the type rule.
- [ ] **AC5**: Diversified assembly works with one viewer and with two.
  - _Verify (unit):_ `src/engine/rows.test.ts`: with Alex and Sam, a title MMR drops from a _For Us_ row can still be placed in a viewer row, the rows stay disjoint, and the _For Us_ cap counts clusters from the two profiles. With Alex alone, the film row and the series row are diversified against Alex's clusters and each holds `row_size` titles.
- [ ] **AC6**: The backtest report is included and recall@100 fell by no more than the allowed bound.
  - _Verify (backtest):_ `pnpm backtest`: engine recall@100 for each viewer is no more than 1/15 below the figure in the T027 report. The report shows both tables and, per viewer, the mean pairwise cosine similarity of the top 10 before and after, which must be lower after. A larger fall is fixed by raising `mmr_lambda` in `params.ts` and `SPEC §6.7`, or the ticket is `BLOCKED`.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
