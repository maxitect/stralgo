---
id: T022
title: "Viewer profiles: exemplars, anti-exemplars, taste clusters"
type: feat
milestone: M2
epic: E5
depends_on: [T018, T021]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §4.5", "SPEC §5.2", "SPEC §5.3", "SPEC §10.3"]
skills: []
---

# T022: Viewer profiles: exemplars, anti-exemplars, taste clusters

## Context

With labels (T021), engagement (T019), episodes (T018) and vectors (T017) in place, each viewer's taste can be stated as data. The profile of `SPEC §5.3` is the input to attribution (T023), the backtest (T024), taste match (T025) and the dossiers (T032).

## Scope

**In**

- `src/engine/profile.ts`: `buildProfile(viewer, inputs, today)`, pure, returning exemplars and anti-exemplars with their weights, and the taste clusters.
- The audience rules of `SPEC §4.5` and `§5.3`: a title joins the profile of every viewer in its audience at full weight; a title whose audience is still a `guess`, or that has no audience, joins every viewer's profile at half weight; a title with engagement value 0 joins neither set.
- **Seen before** (`SPEC §5.1`): for a viewer with an `external_watches` row for a title, the title's engagement is the larger of its library value and the new parameter `seen_elsewhere_engagement`, dated from the mark, with the kind `seen_elsewhere` when the mark sets the value. A negative library value never survives the mark. Its age is never below 0, because the backtest passes an earlier date as today. A marked title outside the library is an exemplar too.
- The single-viewer case: with one viewer configured, every library title joins that viewer's profile at full weight and no label is needed.
- Taste clusters: k-means over exemplar vectors with `k` chosen by silhouette score within the `SPEC §5.3` range. Initialisation uses a seeded generator, so the same input always gives the same clusters. The range, the seed and the half weight are named parameters in `src/engine/params.ts`.
- A data-access function in `src/db/` that loads library items, snapshots, episodes, external watches, audiences (through T020's read function) and the vectors of the current model, and returns the engine's input for every active viewer. T023 and T024 reuse it.
- `scripts/profile-summary.ts`: prints, per configured viewer, the number of exemplars and anti-exemplars, the chosen `k` and each cluster's size. Counts only. `--anonymise` prints `viewer-1`, `viewer-2` in configuration order in place of the slugs.

**Out**

- Storing a profile: profiles are computed on demand (`SPEC §10.3`). Taste match and `dislike_threshold` (T025). The cluster cap in diversity (T028). Names for clusters or rows. Dossier text (T032).

## Notes

- Implement k-means and the silhouette score directly in the engine, or add a small dependency after checking its current documentation; either way it must accept a seed and import nothing the engine rule forbids.
- A viewer may have fewer exemplars than the range needs. With too few to cluster, return a single cluster holding them all, and test that case.
- Each cluster carries its centroid and its member title ids, which is what T028 needs.
- The builder takes one viewer and that viewer's titles. It never compares slugs and never assumes a second viewer exists.
- AC5 runs on a local database holding the real library with the production labels imported through `pnpm labels:import` (T021). The report is public: paste the `--anonymise` output. A viewer with very few exemplars is the first risk in `PLAN §7` and belongs in the report's follow-ups.
- AC6 is the single-viewer exit criterion of PLAN M2. `pnpm db:seed:fixtures` stands in for `sync` and the jobs after it.

## Acceptance criteria

- [ ] **AC1**: Exemplars and anti-exemplars carry the right weights.
  - _Verify (unit):_ `src/engine/profile.test.ts`, on synthetic inputs: a positive title appears as an exemplar with weight `engagement × recency`, a negative one as an anti-exemplar with the absolute value, and a zero-value title in neither set.
  - _Verify (unit):_ a `dropped_early` series marked as seen before by Alex is an exemplar for Alex with weight `seen_elsewhere_engagement × recency` and is in no anti-exemplar set of Alex's; for Sam, who has no mark, it stays an anti-exemplar. A `committed` series with a mark keeps its higher value. A mark dated after `today` has a recency weight of 1.
- [ ] **AC2**: The audience rules hold with two viewers and with one.
  - _Verify (unit):_ with Alex and Sam: a title labelled for Alex alone is absent from Sam's profile; a title labelled for the two of them is in each profile at full weight; a `guess` title and an unlabelled title are in each profile at half that weight. With Alex alone: every title is in Alex's profile at full weight, with no audience rows in the input.
- [ ] **AC3**: `k` follows the silhouette score.
  - _Verify (unit):_ exemplar vectors drawn from four well-separated groups give `k = 4` with each group in its own cluster; three exemplars give one cluster and no throw.
- [ ] **AC4**: The profile is deterministic.
  - _Verify (unit):_ two calls with the same inputs and date return deeply equal results, including cluster membership and order.
- [ ] **AC5**: Every configured viewer's real profile builds.
  - _Verify (cli):_ `pnpm tsx scripts/profile-summary.ts --anonymise` exits 0 and prints, for each configured viewer, a non-zero exemplar count and a `k` within the `SPEC §5.3` range or 1.
- [ ] **AC6**: With one viewer configured, the fixture database goes from sync to profiles with no labelling step and no error.
  - _Verify (cli):_ on a fresh database with the single-viewer `config.json`: `pnpm db:migrate && pnpm db:seed:fixtures && pnpm tsx scripts/profile-summary.ts` exits 0 and prints one viewer with a non-zero exemplar count. _Verify (db):_ `select count(*) from title_audiences` returns 0.
- [ ] **AC7**: The engine stays pure and names no viewer.
  - _Verify (code):_ `pnpm lint` passes the engine import rule; `grep -rnE "new Date\(\)|Date\.now|Math\.random" src/engine` returns nothing; `grep -rni -E "alex|sam\b" src/engine --exclude=*.test.ts` returns nothing.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
