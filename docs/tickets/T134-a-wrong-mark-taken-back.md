---
id: T134
title: "What a source got wrong can be taken back, and what it replaced comes back"
type: feat
milestone: M6
epic: E10
depends_on: [T130]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §4.7", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T134: What a source got wrong can be taken back, and what it replaced comes back

## Context

T130 lets a source (a file or an account of another service) write marks and answers for a viewer. Its build and its review found three places where a person cannot put right what a source did:

1. **A wrong mark on a title outside the library stays.** _I didn't watch this_ is offered on played titles only (`web/src/title/view.tsx`, and its route checks `playedTitles()`). `docs/research/outside-services.md` §6 and T132 count on it: a film left after two minutes is in Netflix's file like one finished. Today only removing the whole source helps.
2. **An answer that a source's rating replaced is lost.** The later answer wins, and `title_opinions` keeps one. Removing the source deletes the rating and leaves nothing, even where a person had answered before. What was replaced before this exists cannot be restored, so it comes before the first real import.
3. **Saving a title on the Label page deletes every source's mark on it**, also that of a viewer the save does not name.

This ticket was added by the orchestrator during the unattended session of 29 December 2026. The three choices below are its own, and the maintainer may change them.

**Read T130 with its code and its report first, and SPEC §4.7.**

## Scope

**In**

- _I didn't watch this_ for a title that has a source's mark for the viewer and no play: the card's data, the button, the route, `src/db/who.ts`.
- A table of replaced answers, written when a source's rating replaces an answer and read when a source is removed.
- The Label page's saving of marks (`src/db/labels.ts`).
- `docs/SPEC.md`: §4.7, §8.3, §10.3, §11, and the sentence on the page that says a replaced answer does not come back.

**Out**

- Any new kind of source, and the matching: T131 to T133, which are built at the same time.
- A question to the viewer about doubtful matches. A list of all marks of a source.
- A change to what _I didn't watch this_ does for a played title.

## How it is built

### 1. Taking back a source's mark

- The title's card says whether the viewer has a mark that a source wrote (`external_watches.outside_source_id` set) and no play with them in the audience. In that case the title's page offers _I didn't watch this_.
- Pressing it deletes that viewer's mark and nothing else: no question about who did watch, no change to an audience, to another viewer's mark or to anything in Stremio. The source's record in `outside_marks` stays, so the mark does not return, also not by another source of the viewer (T130).
- An answer that the same source wrote for the title goes with the mark: whoever did not watch it did not rate it. An answer that a person gave stays.
- _Undo_ works as it does for a played title. The restored mark belongs to the source again if the source still exists. If it was removed meanwhile, nothing comes back.
- For a title that has both a play and a source's mark, today's path stays. It removes the source's mark already (T130).

### 2. What a rating replaced

- A table `outside_replaced_opinions`: the item whose rating replaced the answer (cascade with it), and the answer as it was: the answer, its three dates and who gave it. Read `opinion_dismissals` first: it keeps an earlier answer for the same reason. Follow its pattern.
- `applyRatings` stores the row in the transaction that replaces the answer, and only when an answer was replaced. A rating that changed at the source and replaces that source's own earlier answer keeps the row that is there: what is restored is the last answer that was not this source's.
- Removing the source restores the row, if the answer that stands is still the one this source wrote. If the viewer has changed or deleted it since, nothing is restored.
- Where the replaced answer came from another source: it is restored if that source still exists, and not otherwise. Removing two sources in either order must end where the viewer was before both.
- A restored answer has its old dates. Nothing about it is sent to Stremio that was not sent before.

### 3. The Label page

Saving a title touches the marks of the viewers it names. A source's mark of a viewer the save does not name stays as it is. For a viewer it names, the rule of T130 holds: a mark saved there is the person's, and one unticked goes and does not return.

## Notes

- One viewer and two, for each of the three.
- Tests use invented titles and the viewers Alex and Sam.
- T131 to T133 are in flight beside this ticket. Leave the matching and the readers in `src/jobs/outside.ts` alone, and keep the edits to `applyRatings` small.

## Acceptance criteria

- [ ] **AC1**: A source's mark on a title outside the library can be taken back, and stays back.
  - _Verify (api):_ the card of such a title offers it; after it the mark is gone, another viewer's mark stays, and a second `pnpm job outside` writes nothing for it. A title with neither a play nor a source's mark is refused as today.
  - _Verify (unit):_ the source's own answer goes with the mark, a person's answer stays, and _Undo_ restores both the mark and the answer, but not after the source was removed.
- [ ] **AC2**: Played titles behave as before.
  - _Verify (unit):_ the existing tests of _I didn't watch this_ and of _Nobody_ pass unchanged.
- [ ] **AC3**: A replaced answer comes back.
  - _Verify (db):_ Alex's own older answer, a source's later rating, then _Remove_: the row of `title_opinions` equals the one before the source, dates included.
- [ ] **AC4**: It comes back only where it should.
  - _Verify (unit):_ an answer that Alex changed or deleted after the source wrote it stays as Alex left it; two sources removed in either order end at the first state; a rating changed at the source and applied twice still restores the answer that was not the source's.
- [ ] **AC5**: The Label page leaves other viewers' marks.
  - _Verify (unit):_ a save naming Alex leaves the source's mark of Sam; a save naming Sam with the box unticked removes it, and the next run does not write it.
- [ ] **AC6**: Nothing more goes to Stremio.
  - _Verify (unit):_ the plans for likes, marks and replacement are the same before a source and after its removal.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
