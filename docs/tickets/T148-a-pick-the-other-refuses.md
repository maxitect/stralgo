---
id: T148
title: "A pick the other never wants goes to its viewer's own row, and another takes its place"
type: feat
milestone: M6
epic: E10
depends_on: [T138]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §6.1", "SPEC §6.8", "SPEC §7.2", "SPEC §7.3", "SPEC §11"]
skills: [zod4]
---

# T148: A pick the other never wants goes to its viewer's own row, and another takes its place

## Context

_This Week's Picks_ serves everybody. Since T138 (D80) a pick made for one viewer is not in it when another said _never_ to what it is. The pick may stand in the first viewer's own row, if its score carries it there, without the curator's sentence. Nothing takes its place in the shared row, and the curator is not told, so a week can bring fewer picks than it paid for.

The maintainer decided on 1 January 2027: such a title goes to that person's row, and another replaces it.

## Scope

**In**

- A pick that another viewer's _never_ keeps out of _This Week's Picks_ has a place in its own viewer's film or series row.
- The curator learns which picks the shared row can hold, and offers enough of them.
- `docs/SPEC.md`: §6.1, §6.8, §7.2, §7.3, §11; `curator/prompt.md`.

**Out**

- Another paid run or round for this alone.
- A _less_, a low score or a dismissal of the other viewer: only a _never_ moves a pick.
- A new row.

## How it is built

1. **Its own viewer's row.** The pick gets a place among the first 20 of that viewer's row of its type, as the surprise and the draws have theirs (§6.6), with the caps of §6.7 kept. It passes the same tests as any pick: eligible for that viewer, and above the median (§7.3). Its reason is the curator's sentence, wherever a pick's reason is shown. At most `own_row_picks = 2` a row; further ones stand by their score.
2. **Who sees what.** The other viewer's own row, _For Us_ and _Because You Watched_ never hold it. No text says that somebody refused it.
3. **The place in the shared row.** The next pick in order moves up, an older one included, as far as the run has any.
4. **The curator.** The brief says, for each viewer, what the others never want, as it lists a _never_ now. The prompt says that a pick for one viewer may go against another's _never_, that it then stands in that viewer's own row alone, that it should be the exception, and that it does not count towards the 12 to 18. The ingest counts the same way: for `curator_min_picks` and `curator_correction_below`, only picks that the shared row can hold count. The correction round that exists already asks for what is missing.
5. **A _never_ given after the run** moves the pick at the next rebuild, and one taken back returns it.
6. **With one viewer** nothing changes.

## Notes

- `curator/prompt.md` is held to the parameters by a test. Keep its numbers right.
- Nobody here can judge a changed prompt by eye: one paid trial of the curator on a copy, before and after, is allowed (`curator-compare`, about $1.40 a run). Give counts and costs, and no title.

## Acceptance criteria

- [ ] **AC1**: The pick moves and is not lost.
  - _Verify (unit, db):_ a pick for Alex that Sam never wants is among the first 20 of Alex's row of its type with the curator's sentence, and in no row that serves Sam.
- [ ] **AC2**: The shared row is filled.
  - _Verify (unit):_ with three such picks and older picks at hand, _This Week's Picks_ has as many titles as without the _never_.
- [ ] **AC3**: The curator is asked for enough.
  - _Verify (unit):_ 14 valid picks of which 4 cannot stand in the shared row count as 10, and bring the one correction round; the limits in dollars and searches are those of before.
- [ ] **AC4**: The caps and the number a row may take hold.
  - _Verify (unit):_ four such picks for one row: two have a place, and the others stand by their score.
- [ ] **AC5**: It follows the answer.
  - _Verify (db):_ a _never_ after the run moves the pick at the next `rebuild`, and taking it back restores every row.
- [ ] **AC6**: Without such a pick, nothing changes, with one viewer and with two.
  - _Verify (unit, cli):_ the rows are those of before; `pnpm backtest --anonymise` prints the report it printed before.
- [ ] **AC7**: The curator does as it is told.
  - _Verify (cli):_ one run on a copy with a _never_ set: how many picks go against it, how many the shared row can hold, and the cost.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
