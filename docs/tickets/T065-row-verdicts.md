---
id: T065
title: "Would you watch this? Verdicts on the rows"
type: feat
milestone: M6
epic: E8
depends_on: [T062]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.2", "SPEC §9.3", "SPEC §10.3"]
skills: []
---

# T065: Would you watch this? Verdicts on the rows

## Context

Ratings and tastes describe the viewers. Nothing asks whether the rows themselves are good: the backtest measures old watches, and conversions need weeks. This ticket asks directly.

## Scope

**In**

- A page per viewer that shows the titles of today's rows that serve them, one card at a time, and asks: would you watch this? Yes, maybe, no, or don't know it. The card shows what Stremio shows, the reason included.
- Each verdict is stored with the viewer, the title, the row, the run and the time. History is only added to; the latest verdict of a viewer on a title in a run counts.
- The cards mix the rows and places, without saying which row or place a title comes from, so that the first row is not favoured.
- The Stats page: the share of yes per row and week, with the number of verdicts, and picks of the curator apart (T036 needs that figure).
- `pnpm backtest` gains the measure as information: how well the current engine orders the verdicts.

**Out**

- Any effect of a verdict on the profile or the rows: it is a measurement. Tuning on it: a later ticket, once there are enough.

## Notes

- "No" may only mean "not this one". The page says that a verdict changes nothing by itself, and offers _Not for me_ (`SPEC §8.3`) for a title that should go.
- Add the export and import of verdicts, as for the ratings, since tuning runs elsewhere.
- Append-only tables have a trigger (`.claude/rules/database.md`).

## Acceptance criteria

- [ ] **AC1**: A verdict is kept with what was shown.
  - _Verify (db):_ each verdict names its run and row; a second one on the same title and run adds a row and replaces the first in the figures; an update or a delete is refused.
- [ ] **AC2**: It changes no row.
  - _Verify (db):_ a rebuild before and after verdicts gives equal rows.
- [ ] **AC3**: The page asks fairly.
  - _Verify (unit):_ the order mixes rows and places, is steady for a viewer and a day, and leaves out what they have judged in this run. With one viewer and with two.
- [ ] **AC4**: Stats shows it.
  - _Verify (api):_ the shares match a count by hand on seeded data, and a row with fewer than 10 verdicts shows the count without a share.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
