---
id: T047
title: "Opinions in the engine: profiles, eligibility and the backtest"
type: feat
milestone: M3
epic: E5
depends_on: [T024, T026, T046]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §5.1", "SPEC §5.2", "SPEC §5.3", "SPEC §6.1", "SPEC §9.2"]
skills: []
---

# T047: Opinions in the engine: profiles, eligibility and the backtest

## Context

T046 collects each viewer's explicit answers about titles. This ticket makes the engine use them. It comes before T025, so that taste is scored and tuned on the better profiles.

## Scope

**In**

- **Profile** (`SPEC §5.1` to `§5.3`). An answer is the viewer's own word: for that viewer it replaces the library value and the "seen before" mark, whether higher or lower. It is dated from the answer. A skip changes nothing, and one viewer's answer never touches another viewer's profile. New parameters: `opinion_liked = 1.0`, `opinion_disliked = -0.8`, `opinion_interested = 0.4`, `opinion_not_interested = -0.4`.
- **All-time favourites.** The value is 1.0, as for _liked_, so the `[-1, 1]` range stands. The exemplar weight is multiplied by `opinion_favourite_weight = 2` and never decays with age.
- **Eligibility** (`SPEC §6.1`): a title a viewer has marked as a favourite, liked, disliked or not interesting leaves every row that serves that viewer, and stays eligible for rows that do not. An _interested_ title stays eligible.
- **Backtest** (`SPEC §9.2`). A hidden title's opinions are hidden with it, for every viewer. A second measure per viewer, `opinion order`: hold out a fixed quarter of the viewer's answers, chosen by a hash of the title id, build the profile without them, and report the share of pairs (one favourite, liked or interested; one disliked or not interested) that a ranker puts in the right order. 0.5 is chance. Pairs of one favourite and one merely liked title are counted and reported apart. Print the counts, and `n/a` where there are too few pairs.
- Edit `T037`: its "Not for {viewer}" writes an opinion instead of a `dismissals` row.

**Out**

- The answers, their table and pages (T046). Tuning any value (T025, T031). Attribution learning from opinions (T023).

## Notes

- With no opinions, every profile, verdict and backtest figure must equal the one before this ticket.
- `SPEC §6.2` takes a weighted mean over the nearest exemplars. A doubled weight lets a favourite dominate among neighbours; it does not make a distant favourite count. Say so in `SPEC §5.3`, for T025 to test.
- The production answers come to a local database through `opinions:export` and `opinions:import` (T046).
- T046 may have left a start on this on the local branch `feat/t047-opinions-in-the-engine`.
- Reports are public. They give counts per `viewer-1` and `viewer-2`, never a title with someone's answer.

## Acceptance criteria

- [ ] **AC1**: Profiles follow the answers.
  - _Verify (unit):_ `src/engine/profile.test.ts`: a finished title answered _didn't like_ is an anti-exemplar for that viewer and still an exemplar for the other; each answer gives its value; a favourite has the multiplied weight and does not decay; a skip changes nothing.
- [ ] **AC2**: Eligibility follows the answers, for the rows that serve that viewer.
  - _Verify (unit):_ `src/engine/eligibility.test.ts`: one test per answer, for a row serving the viewer, one serving the other and a shared one; each fails without the rule.
- [ ] **AC3**: The backtest does not leak answers and reports the new measure.
  - _Verify (unit):_ an opinion on a hidden title reaches no ranker; the measure gives 1 for a perfect order, 0 for a reversed one and `n/a` for too few pairs.
- [ ] **AC4**: Nothing changes without opinions.
  - _Verify (backtest):_ with no opinions, the figures equal those before the change.
- [ ] **AC5**: The effect on real answers is known.
  - _Verify (cli):_ with the answers given so far, the report gives, per `viewer-<n>`, the count of each answer and how far the two profiles now differ, by the measures in T022's report.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
