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
requires_human: true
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

- A verdict belongs to a served run today. Decide how one on a variant is stored, without weakening the append-only history.
- With 100 titles for each version, a difference of about 15 points of _yes_ is two standard errors.

## Human steps

1. Each viewer gives 100 verdicts on the present engine against one without taste.

## Acceptance criteria

- [ ] **AC1**: The tool finds no difference where there is none.
  - _Verify (db):_ the engine against itself gives no title to ask about.
- [ ] **AC2**: It finds a known bad version.
  - _Verify (human):_ the engine without taste gets a lower share of _yes_. If 100 verdicts per viewer cannot show it, the report says that this method cannot judge smaller changes.
- [ ] **AC3**: It is blind, and served rows are untouched.
  - _Verify (api):_ no reply names the version, and the addon serves the same rows before and after.
- [ ] **AC4**: The paired log rank is right.
  - _Verify (unit):_ on synthetic ranks worked out by hand.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
