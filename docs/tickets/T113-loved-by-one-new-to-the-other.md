---
id: T113
title: "Loved by one, new to the other: now and then in For Us"
type: feat
milestone: M6
epic: E6
depends_on: [T103, T112]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §2.3", "SPEC §6.1", "SPEC §6.5", "SPEC §6.8", "SPEC §6.9", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T113: Loved by one, new to the other: now and then in For Us

## Context

_For Us_ holds only what neither viewer has seen. A title that one of them really loves and the other would like to see is a good evening for both, and it can never come up. The maintainer wants it to, now and then: mostly the row is for what is new to both (28 December 2026).

## Scope

**In**

- **A title may enter _For Us_ although one viewer has seen it**, when that viewer rated it _loved_ or _all-time favourite_ and every other viewer said _I'd watch it_. Both are needed: _liked_ is not enough, and neither is a good score without the other's word.
- **Seldom**: at most one in the first 20 of each row of _For Us_ and two in the first 40, never among the first three. Values in `params.ts`.
- **They take turns**: with many such titles, those not shown lately come first, and cooldown holds for them as for any.
- **The reason says it**: "Alex loves this, and Sam wants to see it."
- A rating of a new title goes on reaching these rows as before, and with none of these titles the rows are what they were.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- A viewer's own row: T103 lets a title in that only others have watched, once this viewer said _I'd watch it_.
- _This Week's Picks_ and _Because You Watched_, a row of its own for these titles, and asking somebody whether they would see something again.

## Notes

- The rules `library` and `dismissed` of `src/engine/eligibility.ts` take such a title out: one because it was played, the other because an answer says that it was seen. Open both for this one case, in the shared rows alone. T103 keeps a watched title out of the shared rows: this ticket makes the one exception.
- _Never_, _not for us_, a missing release at home and the floors of quality hold as ever.
- If the other has seen it since, by an answer or by being named in the audience, it goes. If the one who loves it changes the answer, it goes as well.
- How it ranks: the shared score takes both viewers into account (SPEC §6.5), and the one who loves it has it among their exemplars, so its score for them says little. Find the simplest order that is fair, such as by the other's score, and place it by the limits above and not by its score.
- In the local copy of the library (answers up to 26 December 2026) 5 titles fit: an all-time favourite of one that the other would watch. 15 more were _liked_, from before _loved_ was an answer (T082), and some of those may be loved by now. T112 brings more. With so few, one could come back often: cooldown must not be lifted for them, and a row with none is right.
- With three viewers: one or more love it, and all who have not seen it said _I'd watch it_.
- With one viewer nothing changes.
- The verdicts and the stats (SPEC §9.3, §9.5) count such a title in its row. A title opened again by somebody who has seen it reads as a rewatch, which is right.
- The page _In common_ (T112) lists the same titles in full. Link to it from the reason only if it costs nothing.
- Run `pnpm backtest --anonymise`. The backtest hides watched titles and does not see these, so say what it can and cannot show.

## After the deploy

Nothing here holds up the build or the merge.

1. Over a week or two, one or two such titles come up in _For Us_, with their reason.

## Acceptance criteria

- [ ] **AC1**: The right titles, and no others.
  - _Verify (unit):_ loved or all-time favourite by one and _I'd watch it_ by the other lets a title in. Liked, no answer by the other, _wouldn't watch it_, _never_ and a title that both have seen do not. The same for a title played in Stremio and for one that was seen elsewhere.
- [ ] **AC2**: Now and then.
  - _Verify (unit):_ with fifty such titles a row holds no more than the limits, none among the first three, and over 30 days they take turns.
- [ ] **AC3**: The rest stands.
  - _Verify (db):_ on a copy of the real library, the rows before and after differ by these titles alone, and with none of them not at all. One viewer and two.
- [ ] **AC4**: It says why.
  - _Verify (api):_ the reason in the catalog and on _Rows_ names who loves it, by the name that is set.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
