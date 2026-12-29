---
id: T135
title: "Learners as experiments in Settings: ask about their picks, and test them in the app"
type: feat
milestone: M5
epic: E6
depends_on: [T083, T127, T128, T129]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.3", "SPEC §8.3", "SPEC §9.2", "SPEC §9.7", "SPEC §10.3", "SPEC §10.4", "SPEC §10.6", "SPEC §10.8", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T135: Learners as experiments in Settings: ask about their picks, and test them in the app

## Context

T126 to T129 built and tested two learners of a viewer's taste, and adopted neither. The maintainer wants to keep both as experiments, to pick them up later, and to run the tests from the app to see how each does as the household answers more. This ticket builds that for the linear model. T136 adds TabPFN to the same place.

**Where things stand** (SPEC §9.2, D74 to D76; reports T126 to T129). Liked over disliked, all pairs, summed over two viewers, on the answers of 26 December 2026 with 180 sealed:

| | alone | in the engine, at weight 0.2 |
|---|---|---|
| the engine as it is | 1.450 | |
| taste | 1.391 | |
| the linear model, `learned_l2 = 0.003` | 1.3812 | 1.485 |
| TabPFN version 2, 64 `dimensions` | 1.3780 | 1.477 |

- **Next watches decided against the linear model.** Beside taste it kept 7 of the engine's 17 hits out of 85 and found none of its own. In place of taste it had 2. TabPFN's next watches were never measured.
- **The likely cause, not tested:** the learner's negatives are refused titles that already sit close to the viewer's taste. It tells liked from refused, and not the viewer's taste from the rest of the catalogue: the median next watch stood at the 48th and the 69th percentile of the pool, against the 90th and the 93rd by taste.
- **T129 searched 200 settings** of the linear model, with titles drawn from the catalogue as weak negatives among them. None passed.
- **A lead, not a result:** TabPFN alone ordered series better than the engine, by 0.10 for each viewer. The interval left out zero for one viewer only, and nobody had set out to test it.
- **Time.** The linear model takes under a second for a viewer. TabPFN at 64 `dimensions` takes 444 s and 265 s for the two viewers on a laptop's CPU, with 5.3 GB at its peak.

**Read `docs/research/learned-taste.md` and SPEC §9.2 and §9.7 first, then the reports of T083 and T126 to T129.**

## Scope

**In**

- A section _Experimental_ on _Settings_, for the admin. For each learner: a switch to ask about its picks, a button to test it, and its results.
- A version `linear` for the blind verdicts of SPEC §9.7, and a weekly job that asks about a learner that is switched on.
- The test as a job that reads the instance's own answers, with its results stored and shown.
- A record of which answers a test has read.
- `docs/SPEC.md`: §6.3, §8.3, §9.2 (the protocol of a test in the app), §9.7, §10.3, §10.4, §10.8, §11.

**Out**

- **Serving a learner.** `w_learned` stays 0. No switch, test or result changes a row, a reason, a notification or the curator's brief. Serving one is a ticket of its own, after a test has passed.
- TabPFN's service on a server: T136. Its entry stands on the page here, as "not available on this server".
- Another learner, another setting, a field for a weight. Whoever can turn a dial until a figure looks good fools themselves (T129).

## How it is built

### 1. The section

For each learner, in plain words:

- What it is, in one sentence.
- _Ask us about its picks_: on or off, off by default; when it last asked, and how many verdicts there are.
- _Test it_: starts a test. While one waits or runs, the page says so, how far it is, and offers _Stop_. The time it is likely to take stands beside the button.
- The latest result and the ones before it, by day. For each viewer: next watches found by the engine and with the learner, of how many; liked titles above disliked ones, with and without it; and for each figure _better_, _worse_ or _no clear difference_, by its interval. Then one sentence: whether it passed, and if not, on what.
- How many new answers each viewer has given that no test has read, and how many are needed for the confirmation (step 4).

Once, above the learners: "Your rows do not change. These are experiments."

Only the admin sees the section and its routes: rules in `src/auth/access.ts` with their lines in the test. The page names the viewers, as other pages for the admin do; a report, a log and the spec do not.

### 2. The version, and asking about its picks

- Today a version (`src/engine/scales.ts`) is a `TasteOf`. A learner is the part `learned` of the score with a weight. Let a version be what `Variant` of `src/backtest/full.ts` already is: settings, a taste, a `LearnedOf`. Share that type if it can be shared.
- `linear` is `w_learned = 0.2` with `viewerLearned`, and everything else the engine's. The weight is a parameter, `learned_trial_weight = 0.2`.
- `w_learned` must be back at 0 when a comparison or a test ends, also when it throws: a rebuild runs in the same process.
- `version_name` is an enum of the database: the new name needs a migration.
- A job `experiments`, once a week in the chain of Sunday after `rebuild`, and when a switch is turned on. It calls what `job versions` calls. With nothing on it reads and writes nothing. One comparison is asked at a time; with several learners on they take turns by the week. Off ends the asking at once and keeps the verdicts.
- The switches are a table on the pattern of `ai_choices`, read through `src/db/settings.ts`. No key in `config.json`.

### 3. The test, as a job

- The button writes a request (`src/db/job-requests.ts`) for the job `learner-test`. The handler computes nothing. `pnpm job learner-test linear` runs the same.
- One test at a time. The queue already keeps clear of the daily chain; a test that would still run when the chain is due stops at a clean point and goes on after it. The daily rows never wait for a test.
- _Stop_ ends it at the next clean point. A test that was stopped, or that failed, stores no figure and reads no sealed answer.
- **Memory.** The scheduler's container has 768 MB (SPEC §10.6), and the backtest was made for a laptop. Measure it on the real pool first. If it does not fit, work in parts; do not raise the limit without saying so in the report.
- **Time.** On a laptop the linear model's next watches took ten minutes and its answers four, with intervals and more tables than are needed here. Leave out what the page does not show.
- Results are rows, not text: a test (learner, state, when, its number in the series, passed or the point it failed) and its figures (viewer, measure, the engine's value, the learner's, the interval). Both are append-only once finished, guarded by a trigger.
- With no new answer and no new watch since the last test of that learner, the button says that the result would be the same, and starts nothing.

### 4. The protocol

It goes into SPEC §9.2, committed alone, before the job first runs on real answers. It is that of T128 with these differences:

- **One candidate for each learner:** the form `added` (`w_taste` 0.55, `w_learned` 0.20), with the setting it has.
- **Two stages.** _The test_ settles points 1 to 5 on the answers already read. It can be run as often as one likes and is for information. _The confirmation_ settles point 6 on answers that no test has read. It is offered only when the latest test passed points 1 to 5, runs once for a set of answers, and is what "passed" means.
- **New answers stay sealed.** A test leaves out every answer that is not in the record, before anything is worked out, and the page counts them. After a confirmation, the command itself adds the answers it read to the record.
- **The record** is a table: viewer, title, and the test that read it. An answer that is changed later stays in it, since a test has seen that title for that viewer.
- **Too few:** a viewer needs `confirm_min_pairs = 200` pairs of liked and disliked titles among the sealed answers. A viewer with fewer is shown as "not enough new answers yet" and is not scored, and a pass says for whom it holds. With no viewer above it, the confirmation is not offered.
- **Again and again:** each confirmation is one more chance to pass by luck. The page and the spec say which one in the series it is.
- **Starting the record.** `job learner-test --read-until <date>` puts every answer then in the database whose `created_at` is up to that date into the record, once. Without it the first test takes half the answers of each viewer as read, by `foldOf`, and seals the rest. No date of a household stands in the code.

A pass is a recommendation to write the ticket that would serve the learner. It changes no parameter, and the page says so.

## Notes

- **The proof that the job is right:** on a copy made as the report of T126 says, with the answers after its seal date left out, the linear model alone gives 1.3812 and taste alone 1.391, and the next watches are those of T128 (17 of 85 for the engine, 7 with the learner).
- An answer that a source brought (T130) has the date of the rating as its `created_at`, which may be years ago. After the record was started it is a new answer all the same, since the record decides and not the date.
- The export of 29 December 2026 has 514 new answers of `viewer-1` since that of 26 December, and none on a new title of `viewer-2`. They have been counted and read by no test. Do not test on them while building.
- Figures in the spec and the reports say `viewer-1` and `viewer-2`. No title is named.

## After the deploy

Nothing here holds up the build or the merge.

1. Before the first test and before any import from another service: `job learner-test --read-until 2026-12-26T21:07:32Z`, so that the answers of the earlier tests count as read.
2. Open _Settings_, _Experimental_, and press _Test it_ for the linear model.

## Acceptance criteria

- [ ] **AC1**: Nothing that is served changes.
  - _Verify (db):_ with the switch on and after a test, `pnpm job rebuild` writes the rows it wrote before; neither job writes a recommendation run.
  - _Verify (unit):_ `w_learned` is 0 after a comparison and a test that succeeded, that were stopped and that threw.
- [ ] **AC2**: A learner's picks are asked about without saying whose they are.
  - _Verify (api):_ after `experiments` with `linear` on, the reply of _Would you watch these?_ holds titles of both sides and nothing that tells the side.
- [ ] **AC3**: A test is run from the page.
  - _Verify (browser, api):_ _Test it_ asks for the job and answers at once; the page shows waiting, running with its progress, and the result; _Stop_ ends it with no figure stored; a second press while one waits starts nothing.
- [ ] **AC4**: The test gives the figures of T126 and T128.
  - _Verify (db):_ on the copy named in the notes, the stored figures equal those published.
- [ ] **AC5**: New answers stay sealed until a confirmation, and are read once.
  - _Verify (unit):_ turning every answer that is not in the record changes no figure of a test; a confirmation puts what it read into the record and cannot run again on it; one that was stopped or that failed adds nothing.
- [ ] **AC6**: A confirmation is offered only where it means something.
  - _Verify (api):_ not after a test that failed points 1 to 5; not with too few pairs for every viewer; with enough for one of two viewers it scores that one and names the other as not tested.
- [ ] **AC7**: The daily chain goes first.
  - _Verify (unit):_ a test that runs when the chain is due gives way and goes on after it, with the same figures as one that ran in one go.
- [ ] **AC8**: It fits the server.
  - _Verify (cli):_ time and peak memory of `learner-test` and of `experiments` on the real pool, in a container with the limit of SPEC §10.6.
- [ ] **AC9**: The admin alone, and with nothing on nothing runs.
  - _Verify (unit, db):_ the lines of `src/auth/access.test.ts`; row counts before and after `experiments` with every switch off.
- [ ] **AC10**: It works with one viewer and with two.
  - _Verify (unit, api):_ the versions, the page's reply, a test and a confirmation, with each.
- [ ] **AC11**: The protocol was written first, and no new answer was read while building.
  - _Verify (code):_ the commit of the protocol comes before the job's; the report lists every run on real data.
- [ ] **AC12**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2), and `pnpm backtest --anonymise` prints the report it printed before.
