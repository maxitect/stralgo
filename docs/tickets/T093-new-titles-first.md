---
id: T093
title: "This Week's Picks puts new titles first"
type: feat
milestone: M5
epic: E7
depends_on: [T036, T094]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §7.1", "SPEC §7.2", "SPEC §7.3", "SPEC §11"]
skills: [claude-api]
---

# T093: This Week's Picks puts new titles first

## Context

The curator searches the web to find what has just become watchable at home. Its prompt asks for that, for recent releases and for older titles, and puts none first, so a run could return mostly old titles and pass. The maintainer wants new ones to come before old ones that may suit (26 December 2026).

## Scope

**In**

- `curator/prompt.md`: at least two thirds of the picks became watchable at home in the region in the last 90 days, and most of the searches go to finding them. An older title is for an exceptional fit, and its reason says why now.
- _This Week's Picks_ shows the new ones before the old, each group in the order of its score.
- Each run records how many of its valid picks are new by the catalogue's own dates, and says so in its log. A run with too few is not failed: a quiet week is no fault.
- `docs/SPEC.md`: the sections above, with the two numbers as parameters, and a decision row in §11.

**Out**

- The other rows. Freshness has its weight there (SPEC §6.4), and T084 looks at what it does.
- A second paid run to fill up a week with few new titles.

## Notes

- Taste still decides: a new title below the pool's median is dropped as today (SPEC §7.3).
- "New" goes by the day a title became watchable at home (SPEC §6.1), not by its year. A series that nobody here has seen and that has just had a new season is no new title. Decide whether the curator may offer it, and say so in the prompt.
- Two thirds and 90 days are the starting values. The paid runs need no permission; the report gives what they cost.
- T094 gives the trace, the scorer and the comparison of two prompts: use them to show that the new prompt is better, and tell the agent of too few new titles in its correction round.
- The same prompt serves the Claude API and Claude Code.

## After the deploy

Nothing here holds up the build or the merge.

1. The first Sunday run with the new prompt: its new and old picks, beside those of 27 December 2026.

## Acceptance criteria

- [ ] **AC1**: New titles lead.
  - _Verify (cli):_ with T094's comparison, real runs of the old and the new prompt on the same day: at least two thirds of the new one's valid picks are new by the catalogue's dates. Fewer: the report names the reasons.
- [ ] **AC2**: They are shown first, and fit.
  - _Verify (unit):_ new before old, by score within each, and a new pick below the median is dropped.
- [ ] **AC3**: A quiet week still gives a row.
  - _Verify (unit):_ a run with two new picks of twelve is taken in, and its log says so.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
