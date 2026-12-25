---
id: T070
title: "Test the whole engine on the household's labelled data"
type: test
milestone: M5
epic: E6
depends_on: [T058, T059, T060, T065]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §5.1", "SPEC §6.2", "SPEC §6.4", "SPEC §6.8", "SPEC §9.2", "SPEC §9.5", "SPEC §11"]
skills: []
---

# T070: Test the whole engine on the household's labelled data

## Context

The engine was tuned part by part, mostly before anyone had rated a title. There are now more than 1,000 real answers, 141 labelled titles, and soon stated tastes and verdicts. T060 found that the answers may lower what matters most: over the last 45 watched titles, `viewer-1`'s top 100 held 19 without the answers and 10 with them, `viewer-2`'s 12 and 7. The cause is unknown. This ticket tests the system as a whole and says where it is strong, where it is weak and why.

## Scope

**In**

- One set of fixed splits for every question below, shared with T071: several windows of recent watches, and the answers in quarters with one sealed until the end.
- **As a whole.** The engine against the three baselines of `SPEC §9.2`, per viewer, for films and series apart: recall@100, median rank and opinion order, with intervals and titles gained and lost.
- **The rows themselves.** The finished rows, built with the held out answers hidden: how many of the first 20 titles of each row the viewer liked, disliked or would not watch, against the same rows from the baselines. Verdicts (`SPEC §9.5`) too, once there are enough.
- **Each part.** The same figures with one part removed at a time: taste, dislikes, quality, freshness, the watchlist bonus, people, concepts, diversity, the type floor and exploration. Say which parts earn their place.
- **Why answers cost recall.** Test at least: too many well known likes diluting the taste, the dislike penalty, the weights of the kinds of answer, answers that remove titles from the pool, and the choice of hidden titles. Name a cause only when a test isolates it.
- The two findings left open: `anti_weight` at 0.35 (T060), and the cost of a loved person (`w_people`, T058).
- How far a wrong label matters: the same figures with a share of the audience labels changed at random.
- `SPEC §9.2` where the method changes, a row in `SPEC §11` with the result, and recommended changes in the report, each with its expected gain and its evidence.

**Out**

- Changing a parameter or a formula: the maintainer picks from the recommendations, and a ticket follows. The embedding model: T071.

## Notes

- Read the reports of T025, T031, T058 and T060 and `tuning-evidence.md` first, and repeat nothing that they settled.
- Samples are small. Decide the questions and the rule for "better" before looking at figures, count how many comparisons were made, and call noise noise. "Cannot tell yet, and this many answers would settle it" is a valid result.
- The reviewer recomputes the main figures from the raw tables with code of their own.
- Rated titles are mostly well known, which favours the votes baseline: report bands of similar votes too.
- Work on a copy of the real library with the newest exports imported. Reports hold counts and ratios only.
- No paid call is needed.
- Ratings, labels and verdicts have an export; tastes have none. Without them, sample taste answers as T058 did, and say so.

## Human steps

1. Export the newest ratings, labels and verdicts (`.private/tools/README.md`).

## Acceptance criteria

- [ ] **AC1**: The test is fair.
  - _Verify (unit):_ on synthetic data no hidden title, held out answer or sealed answer reaches a profile, a pool choice or a row, and each comparison uses equal pools and splits.
- [ ] **AC2**: The whole and each part are measured.
  - _Verify (backtest):_ one table per viewer for the whole, the rows and each part removed, with intervals and titles gained and lost.
- [ ] **AC3**: The loss of recall is explained, or bounded.
  - _Verify (backtest):_ each suspected cause has a test with its figures, and the report says which are confirmed, ruled out or open.
- [ ] **AC4**: The figures stand on their own.
  - _Verify (backtest):_ the reviewer's independent recomputation agrees, and the sealed quarter was read once, at the end.
- [ ] **AC5**: The maintainer can decide.
  - _Verify (human):_ one page in plain language: what works, what does not, and the recommended changes in order. Their choice is quoted.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
