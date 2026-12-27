---
id: T096
title: "Marked as watched in Stremio, then asked how it was"
type: feat
milestone: M6
epic: E10
depends_on: [T079, T086]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §1.3", "SPEC §5.4", "SPEC §8.3"]
skills: []
---

# T096: Marked as watched in Stremio, then asked how it was

## Context

Somebody who marks a title as watched in Stremio has seen it, and stralgo does not know whether they liked it. Today the bell leaves such a title out, the home page asks who watched it and never how it was, and _Rate_ holds it somewhere in _From the library_. The maintainer wants to be told of it, and to find it first on _Rate_ (27 December 2026). It reverses a choice of T086, which left marks out because they do not say when a title was watched.

## Scope

**In**

- **The bell**: a title marked by hand since the account got its centre is an item. It asks who watched it while nobody has said, and then asks each person named how it was. With one viewer it asks how it was at once.
- **The home page** asks how it was as well, by the same rule and for the same `who_rating_days`, counted from the mark.
- **_Rate_**: the marked titles that the viewer has not answered come before every other question, whichever list opens first, and say why they are there. They go when they are answered or skipped.
- A title that the viewer has rated as seen or skipped is never asked about again, however often it is marked.
- `docs/SPEC.md`: the sections above.

**Out**

- Seeing a mark sooner than the next `sync`: the player events (T088) tell of playback only.
- Marks that stralgo sends itself (T080, which keeps them out of every question), what a mark weighs in the engine, and episodes or seasons marked one by one.

## Notes

- A mark is what `isMarked` says, with the snapshots (T079). `openQuestions` in `src/api/who-questions.ts` feeds the home page and the bell, and leaves the rating of marks out in one place. `watchedSince` in `src/engine/who.ts` leaves them out for the bell.
- The mark is dated by the snapshot that first shows it, which is good enough to tell new from old. It stays no date of watching: _Because You Watched_, the guess of who watched and the age in the profile do not change.
- The bell starts from the day the account got it. _Rate_ has no such limit: every marked title without an answer comes first there.
- A title that nobody has labelled is asked of every viewer on _Rate_, as in _From the library_ today, with _I didn't watch this_ beside the answers.
- Marking many titles in one evening gives as many items. Decide whether the bell gathers them in one item that leads to _Rate_, and from how many on.
- T087 sends what is in the bell to a phone, once a day at most, so it needs nothing for this. A mark is no film of last night: check that its wording fits.
- A title unmarked again before it is answered goes from the bell and from the front of _Rate_.

## After the deploy

Nothing here holds up the build or the merge.

1. A film is marked as watched in Stremio. After the next `sync` the bell asks who watched it and how it was, and it is the first card on _Rate_.

## Acceptance criteria

- [ ] **AC1**: The bell asks.
  - _Verify (db):_ after a `sync` with a film and a whole series newly marked, each has one item: who, then how for each person named. A second `sync` adds none. With one viewer, how at once.
- [ ] **AC2**: It is first on _Rate_.
  - _Verify (browser):_ at 390×844, a marked title is the first card, with the reason. Once answered or skipped it does not come back, also after a reload.
- [ ] **AC3**: What is known is not asked.
  - _Verify (unit):_ a title rated or skipped before the mark gives no question on the bell, the home page or the front of _Rate_, and an unmarked one leaves all three.
- [ ] **AC4**: Nothing else moves.
  - _Verify (unit):_ a played title is asked about as before, and a mark still starts no _Because You Watched_. _Verify (db):_ on a copy of the real library, the rows are the same before and after.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
