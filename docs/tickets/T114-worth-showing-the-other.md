---
id: T114
title: "The curator may say: show this to the other"
type: feat
milestone: M6
epic: E7
depends_on: [T112, T113]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §7.2", "SPEC §7.3", "SPEC §7.4", "SPEC §10.3", "SPEC §11"]
skills: [claude-api, zod4]
---

# T114: The curator may say: show this to the other

## Context

T113 brings a title that one viewer loves into _For Us_ once the other has said _I'd watch it_. Many such titles were never put to the other. Whether somebody would want to show a film to the person they live with is a judgement, and the weekly curator, which knows both dossiers, can make it. The maintainer wants that, sparingly (28 December 2026).

## Scope

**In**

- **The brief lists a few titles that one viewer loves and the other has not seen or answered**: name, year, who loves it and what they said.
- **The curator may choose one of them a week, or none.** It says in a sentence why the one would want to show it and why the other may like it. The instructions say that none is a good answer, and that a week without one is usual.
- The choice stands in _This Week's Picks_, as one of the picks and not beside them, with that reason.
- **The checks of the ingest let this one case through**: today a title that anybody has seen is refused. It must be on the list that the brief gave, and no more than one.
- What was chosen once is not offered again for a long time, a value in `params.ts`.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- A model that is asked at other times, or for the rows of the engine: those stay with arithmetic (SPEC §6).
- A title that the other said they wouldn't watch, or has put away, whatever the curator thinks.

## Notes

- **No new paid call.** It is a few lines more in the brief of the run there is. The brief has a limit of characters and was nearly full on 25 December 2026: list ten titles at most, and say what it adds in tokens.
- The household without the curator has T113 alone.
- "Not seen" is what is known: the other has no answer that says seen, and is not in the audience (T103). They may have seen it elsewhere, and can say so with one tap.
- **The list goes to the model's provider** and says what somebody loves. The dossiers do that already: name it in the spec where they are named.
- The reason names people as the brief does, and is shown on the TV to whoever looks: it must be kind to both. Say so in the instructions.
- The two thirds of new titles (T093) and the count of picks hold: this one counts among the older ones.
- `curator-compare` (T094) tests two versions of the instructions and books up to $13 a run. It is not needed: try the new brief once or twice with the real model, under $5, and read what comes back. Save each reply, and prove the stop with a stand-in first.
- Claude Code as the provider (T089) gets the same brief and passes the same checks.

## After the deploy

Nothing here holds up the build or the merge.

1. Over a month the maintainer looks at how often it happens, and whether the reasons ring true.

## Acceptance criteria

- [ ] **AC1**: It may, and need not.
  - _Verify (unit):_ against a stand-in, a run with one such pick and a run with none are both taken in, one with two is corrected or cut to one, and one that is not on the list is refused.
- [ ] **AC2**: Nobody's _no_ is passed over.
  - _Verify (unit):_ a title that the other has seen, put away, wouldn't watch or excludes with a _never_ is not on the list and is refused if it is named.
- [ ] **AC3**: It is sparing.
  - _Verify (cli):_ one or two real runs, with the reply, the cost and the reason in the report, titles left out. _Verify (unit):_ one that was chosen is not offered again within the time set.
- [ ] **AC4**: The rest of the curator stands.
  - _Verify (unit):_ with an empty list the brief is as before but for one line, and the existing tests of the ingest pass unchanged.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
