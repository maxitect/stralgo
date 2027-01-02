---
id: T159
title: "Books: a catalogue of novels and comics of its own, off unless the server turns it on"
type: feat
milestone: M8
epic: E12
depends_on: []
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §2.2", "SPEC §4.6", "SPEC §10.3", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T159: Books: a catalogue of novels and comics of its own, off unless the server turns it on

## Context

The maintainer decided on 2 January 2027 that stralgo recommends novels and comics beside films and series (D93). `docs/research/other-media.md` is the research: a module with tables of its own (section 6), fed by Open Library's monthly dump (section 3), on a page under _More_ (section 7), and off unless the server turns it on. This ticket lays the ground and shows nothing. Two things rest on it: what somebody read says something of what they would watch (T163, T168), for every household, and recommending books (T160, T161), where the server has it on.

## Scope

**In**

- A setting of the server for **recommending** books, off by default, as `SEVERAL_HOUSEHOLDS` is (D89). `READING` is proposed as its name.
- Tables for books, their authors and subjects, and the pairs of a book and the title made from it.
- A job that reads Open Library's dumps and Wikidata's pairs.

**Out**

- Vectors, picks, answers and pages (T160, T161), and joining the volumes of a comic (T162).
- Podcasts, and audiobooks as a kind of their own.
- Any change to `titles` and to the 45 tables that point to it.

## How it is built

1. **Off is silent about recommending**: no page or message offers a book. The job that reads the dump runs where the setting is on, or once somebody has brought in what they read (T163); before that it does not run and is not listed.
2. **The source is the dump and not the API**, which asks not to be used for bulk downloads. It is read as a stream and never lies whole on the disk. Nothing is sent that tells of a household.
3. **Which books**: about 10,000 to begin with, by how many members shelve them, as a parameter. The trial met what has to be worked around (section 3.1): titles in the original script, a sentence in place of a title, works for children among those for adults, subjects that are languages or school grades.
4. **Novel or comic** is stored for each. Open Library has no such notion, and its subjects mislead for most: say how it is told, and measure it on 100 of each by hand.
5. **A book is a work**, not an edition. Its key is Open Library's, with the ISBNs of its editions, as T163 needs them to match a file: look at what a file holds before the schema is fixed. A book that somebody read and that is not among the 10,000 has to be found in the dump too.
6. The facts are shared by all households. Nothing in this ticket is a household's.
7. A failed or broken dump leaves what was there, and the same dump twice writes nothing.
8. _About_ and the README name Open Library and Wikidata once the server has this on.

## Acceptance criteria

- [ ] **AC1**: Off, and with nothing brought in, nothing has changed.
  - _Verify (api, browser):_ every page, job list and route as on `main`, and the jobs of the schedule the same.
- [ ] **AC2**: The catalogue is filled from the real dump.
  - _Verify (cli):_ counts of novels and comics, with the share that has a description, subjects, authors and a cover; time, traffic, memory and disk. A list of 100 drawn at random was read, and its faults are counted.
- [ ] **AC3**: A comic is told from a novel.
  - _Verify (cli):_ right and wrong among 100 of each, judged by hand, in the report.
- [ ] **AC4**: It can be run again.
  - _Verify (unit, db):_ the same dump writes nothing; a dump cut off in the middle leaves the tables as they were.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
