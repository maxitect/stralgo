---
id: T115
title: "What stralgo says goes, in Stremio too"
type: feat
milestone: M6
epic: E10
depends_on: [T104, T111]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §10.3", "SPEC §10.8", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T115: What stralgo says goes, in Stremio too

## Context

T080 and T111 only add to Stremio: a mark, a like or a love that somebody set there stays, whatever is answered here. The maintainer wants stralgo to be the one place that decides, so that a change of mind here is carried over (28 December 2026).

## Scope

**In**

- **A switch, _stralgo's answers replace what is in Stremio_**, on _Settings_, beside those of T111. **Off by default**, since it is the only one that takes something away. Switching it on says what it will change now, by number and kind, and asks once.
- **Likes and loves**: what stralgo answers replaces what stands there. _Fine_ and _didn't like it_ take a like or a love away.
- **Watched**: a film that somebody here has seen is marked, also where it was played in part and left. A film that nobody here has seen, because an answer was changed to _I'd watch it_ or _wouldn't watch it_, loses its mark.
- **A title without an answer here is never touched.**
- **What was there before is kept** with each change, and can be put back: for one title, and for all by a command.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `deploy/README.md`.

**Out**

- Taking answers from Stremio, removing titles from its library, and the marks of single episodes.

## Notes

- **What was played is never erased**: the play times, the count of plays from real plays, the bitfield of a series and the last video stay as they are. They are what this project learns from, and nobody can give them back. Only the mark, the position of a film left behind, and the like are changed.
- **The household has one status.** A title counts as seen while anybody has seen it, by an answer or by being named in the audience. One viewer's _I'd watch it_ does not unmark what the other watched.
- **The latest word wins, and a play is a word too.** A film that was played after the answer was given is not touched. One that is being watched is not touched either: no play for `film_stale_days`, or an answer given after the last play.
- Setting a film as watched puts its position back to 0, as Stremio's own _Mark as watched_ does. Say so where the switch is.
- Stremio keeps the newer copy of an item as a whole: a device that is offline can lose a play to a change from here (SPEC §4.4). With this switch more items are changed, so the risk is larger: say it in the text of the switch.
- stralgo's own changes are not read back as watching, or as stopping to watch (`src/jobs/own-marks.ts`). A title whose mark was made in Stremio and is taken away here must not lose what `sync` stored of its real plays.
- If somebody likes a title in Stremio after stralgo sent its answer, the next run would put stralgo's back at once, and then again. Decide: change it once for each answer and leave it until the answer changes. That is the rule unless something speaks against it.
- Switched off again, nothing is put back by itself.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer switches it on after reading the numbers, and tries one film and one series: loved, then changed to _fine_, then to _I'd watch it_.

## Acceptance criteria

- [ ] **AC1**: The answer here wins.
  - _Verify (unit):_ against a stand-in, each change of an answer to every other gives the right mark and like, over what was set in Stremio. With the switch off, everything is as after T111.
- [ ] **AC2**: Nothing that was played is lost.
  - _Verify (unit):_ play times, counts, bitfields and unknown fields are the same before and after, for each kind of item. A film played after the answer, or in the last two weeks, is not touched.
- [ ] **AC3**: The other viewer counts.
  - _Verify (unit):_ what one has seen stays marked when the other changes an answer. One viewer and two.
- [ ] **AC4**: It can be put back.
  - _Verify (unit):_ for one title and for all, the item and the like are as they were, unless they were changed in Stremio since.
- [ ] **AC5**: It asks first, and does not fight.
  - _Verify (unit):_ nothing changes before the _yes_, the numbers it names are those it changes, and a like set in Stremio afterwards stays until the answer changes.
- [ ] **AC6**: What stralgo learns from stays.
  - _Verify (db):_ on a copy of the real library with a stand-in, after the switch, a run and a `sync`, profiles and rows are the same as before.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
