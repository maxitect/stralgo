---
id: T162
title: "Comics: a run is one thing to recommend, and not its volumes"
type: feat
milestone: M8
epic: E12
depends_on: [T159]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §4.6", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T162: Comics: a run is one thing to recommend, and not its volumes

## Context

The maintainer wants comics and graphic novels too (D93). The research advised against them for want of a source (`docs/research/other-media.md` §3): Open Library may be kept, but each volume is a work of its own, so a long run is dozens of works with nothing to join them. AniList and Comic Vine have the runs and forbid keeping them, or allow it for non-commercial use alone. The Grand Comics Database offers a dump under CC BY-SA 4.0, by reports that were not checked, to whoever has an account.

## Scope

**In**

- One work for each run and each book that stands alone, with its volumes joined.
- A source or a rule that does it, tried on a sample before it is built.

**Out**

- Single issues, and where a run is to be read.
- A source whose terms forbid keeping its data.

## How it is built

1. **First a look, and it may end the ticket.** Take 150 popular comics of T159, and 30 long runs by hand. Compare: names, numbers and authors of Open Library joined by a rule; the Grand Comics Database's dump; Wikidata. For each: runs joined rightly, joined wrongly and missed, and the terms quoted from the source itself.
2. If none joins 9 of 10 rightly, build the rule that does best for one-off books and short runs, leave the long ones out, and say so. A wrong join is worse than a missing run.
3. What is recommended is the run, with the volume to begin with. Two runs of one character by different writers are two works.
4. Should a source ask for attribution or share-alike, _About_ and the README say so.

## Human steps

1. Only if step 1 finds the Grand Comics Database worth it: make an account there, and put its dump where the report says.

## Acceptance criteria

- [ ] **AC1**: The ways were compared on the same sample, with their terms.
  - _Verify (cli):_ the table of step 1 in `docs/research/other-media.md`.
- [ ] **AC2**: No list of picks holds two volumes of one run.
  - _Verify (db, unit):_ over all viewers of a copy, and with made-up runs.
- [ ] **AC3**: An answer about a run counts once, and an answer given to a volume before the join is not lost.
  - _Verify (unit)._
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
