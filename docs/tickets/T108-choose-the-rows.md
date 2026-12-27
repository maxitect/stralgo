---
id: T108
title: "Choose the rows, and a row for each favourite taste"
type: feat
milestone: M6
epic: E10
depends_on: [T101, T104]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §2.3", "SPEC §6.4", "SPEC §6.6", "SPEC §6.7", "SPEC §8.1", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T108: Choose the rows, and a row for each favourite taste

## Context

The rows are fixed in the code: _For Us_, _This Week's Picks_, one pair for each viewer, _Because You Watched_. The app can change their names (T091) and nothing else. The maintainer wants a row for every taste that somebody called an all-time favourite, below the main rows, each to be turned on and off (28 December 2026). Many rows are welcome: they bring variety.

## Scope

**In**

- **A page to arrange the rows**, for the admin, under _More_: every row there can be, in the order of the home board, each turned on or off, moved up or down, and shown with a few of the titles it holds now.
- **A row for each all-time favourite** on _Tastes_: a genre or concept, a person, a universe, a studio or a channel. Its name says what it is and whose, such as "British comedies for Alex", or without a name where every viewer has it as a favourite. It holds what the viewer can be recommended and belongs to the taste, in the order of their score.
- They come below the main rows. A new favourite is offered on the page, and turned on there: off at first.
- **What has too little to show gets no row**: a least number of titles, and the page says why.
- The page says when the addon has to be upgraded in Stremio, and shows what it still lacks there.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- A row for a taste that is loved but no favourite, rows made of a free search, and different rows for each device.
- Upgrading the addon in Stremio by itself (see the notes).

## Notes

- **Every change of the list needs an upgrade of the addon in Stremio**, since a client keeps the manifest of the day it was installed. So the page gathers changes and says it once. Turned off in the app, a row that the addon still asks for is empty and disappears.
- A client that keeps its own order puts new rows last until it is signed out and in (D10), and **a sign-out can end the Stremio key** (`reports` of T095): say so on the page before somebody does it for the order.
- With the connected key (T095) the app could upgrade its own entry in the account. That means reading and writing the list of all addons, whose addresses can hold keys of other services, and `CLAUDE.md` forbids reading them. Write in the report what it would take and what it would risk, and build nothing of it.
- **A title once in a run** is the rule of §2.3. With twenty rows of favourites it would empty them, or the main rows. Decide what holds for these rows: they are filled last, may repeat one another, and do not start with what the main rows already show at the front.
- Impressions and cooldown count what is served in the first 20 of a row. A title that stands in five rows must not go to rest five times as fast. The stats and the verdicts need to know these rows as well.
- Most favourites of a small taste are seen already, a person's films above all. Count on the real library how many titles each favourite has left, and set the least number from that.
- On 26 December 2026 the tastes of both viewers held 108 _love_ answers, from before _all-time favourite_ was an answer (T082). So a few dozen rows are possible. Measure the time of a rebuild and of the home board with 40 rows, on the production host's kind of machine.
- Row ids go into addresses and clients keep them: they must not change when a name does, and never hold a viewer's name.
- The served engine and the main rows stay as they are.
- Test with one viewer and with two.

## After the deploy

Nothing here holds up the build or the merge.

1. Two or three favourites are turned on, the addon is upgraded, and the rows stand on the TV below the others.

## Acceptance criteria

- [ ] **AC1**: The rows can be arranged.
  - _Verify (browser):_ at 390×844 a row is turned off, on and moved, and the manifest and the catalogs follow with no restart. _Verify (api):_ a member is refused.
- [ ] **AC2**: A favourite has its row.
  - _Verify (db):_ on a copy of the real library, for each kind of taste: the titles belong to it, can be recommended to that viewer, and are in the order of their score. A _never_ holds there as well.
- [ ] **AC3**: The main rows do not move.
  - _Verify (db):_ with every row of favourites on, the main rows are the same, title by title, as with none.
- [ ] **AC4**: Repeats do no harm.
  - _Verify (unit):_ a title served in several rows on one day counts once for its rest.
- [ ] **AC5**: It stays quick.
  - _Verify (db):_ with 40 rows, the time of a rebuild and of each catalog.
- [ ] **AC6**: An update changes nothing by itself.
  - _Verify (db):_ after the migration the manifest is the same as before, with one viewer and with two.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
