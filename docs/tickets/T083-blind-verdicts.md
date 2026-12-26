---
id: T083
title: "Blind verdicts compare two versions of the engine"
type: feat
milestone: M5
epic: E6
depends_on: [T065]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.2", "SPEC §9.5"]
skills: [zod4, pg-trigger]
---

# T083: Blind verdicts compare two versions of the engine

## Context

The backtest rests on 45 and 30 watches that many comparisons have reused, and sees only large changes. It also never looks at the unseen titles that fill the rows. People can judge those: _Would you watch these?_ exists and holds no verdicts yet.

## Scope

**In**

- A job builds the rows of a variant beside the present ones, and never serves them.
- The titles that only one of the two puts in its first 20 are asked about on _Would you watch these?_, mixed, with nothing that tells which version chose them.
- A report: the share of _yes_ per version and viewer, with an interval.
- In the backtest, the paired difference of log rank of the hidden titles, beside recall@100.

**Out**

- Changing the engine, and letting a verdict act on a row.

## Notes

- The household will not rate hundreds of titles more, so no ticket may wait for verdicts. The report says when there are too few to tell.
- A verdict belongs to a served run today. Decide how one on a variant is stored, without weakening the append-only history.
- With 100 titles for each version, a difference of about 15 points of _yes_ is two standard errors.

## After the deploy

Nothing here holds up the build or the merge.

1. Verdicts come in as people give them. Nobody is asked for a number.

## Acceptance criteria

- [ ] **AC1**: The tool finds no difference where there is none.
  - _Verify (db):_ the engine against itself gives no title to ask about.
- [ ] **AC2**: It finds a known bad version.
  - _Verify (unit):_ on simulated verdicts, the report separates the engine from one without taste, and says how many verdicts it takes to see a given difference.
- [ ] **AC3**: It is blind, and served rows are untouched.
  - _Verify (api):_ no reply names the version, and the addon serves the same rows before and after.
- [ ] **AC4**: The paired log rank is right.
  - _Verify (unit):_ on synthetic ranks worked out by hand.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
