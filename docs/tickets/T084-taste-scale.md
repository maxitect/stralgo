---
id: T084
title: "Taste decides the order at the top of a row"
type: feat
milestone: M5
epic: E6
depends_on: [T076]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §6.2", "SPEC §6.4", "SPEC §6.5", "SPEC §11"]
skills: []
---

# T084: Taste decides the order at the top of a row

## Context

`rescaleTaste` turns taste into a percentile rank. Among about 16,000 titles the best 100 then differ by about 0.003 of score, while full freshness is worth 0.10 and a loved lead 0.08. By that arithmetic taste admits a title to the top, and freshness, quality and loved people order it. This was read from the code and not measured.

## Scope

**In**

- Measure first: how much of the order of each row's first 20 each part decides.
- If it holds, at most two scales that keep the size of a difference, written down before any figure. The scores of two viewers must stay comparable, since the shared score takes the lower one.
- Adopt one only by the rule below. Otherwise change nothing and say so.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- How taste itself is worked out (T076).

## Notes

- Every weight was set on the present scale and must be checked again.
- The order by taste alone cannot change, so only the whole score can be tested.

## After the deploy

Nothing here holds up the build or the merge.

1. If verdicts have come in on both scales (T083), the report on them is read.

## Acceptance criteria

- [ ] **AC1**: The cause is measured.
  - _Verify (backtest):_ the figures, per viewer and row. If taste does order the top, the ticket ends here.
- [ ] **AC2**: Nothing measured gets worse.
  - _Verify (backtest):_ next watches and the order of liked over disliked, per viewer, neither worse beyond its interval.
- [ ] **AC3**: It is adopted for a reason.
  - _Verify (backtest):_ at least one of the two figures better beyond its interval on answers not used to choose, and the finished rows before and after: titles changed, and titles rated liked and disliked in the first 20. Otherwise nothing changes.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
