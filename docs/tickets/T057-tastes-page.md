---
id: T057
title: "Tastes page: people, genres and concepts, with a Never that removes titles"
type: feat
milestone: M5
epic: E9
depends_on: [T037, T045, T046, T055]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §5.3", "SPEC §6.1", "SPEC §7.2", "SPEC §8.3", "SPEC §10.3"]
skills: [pg-trigger, zod4]
---

# T057: Tastes page: people, genres and concepts, with a Never that removes titles

## Context

A viewer can rate titles and name favourite people, but cannot say "no horror, ever", nor turn a person down. The People page also waits for a name to be typed. This ticket adds one page per viewer that asks about people, genres and concepts one card at a time, like the Rate page, and makes **Never** remove titles from every row that serves the viewer.

## Scope

**In**

- **Concepts.** One curated list in `src/engine/concepts.ts`, of about 60 to 80 entries, each with a slug, a name to show and the TMDB genres and keywords that define it. A genre is a concept too (horror, romance, documentary), beside themes and forms (heist, time travel, whodunnit, mockumentary, true crime, zombies, superheroes, stand-up, anime, musical). Each is defined from what the catalogue holds. TMDB gives series no horror, thriller or romance genre, so those concepts name keywords as well.
- **Answers.** Four: `love`, `fine`, `less`, `never`, and a skip for "don't know". Two tables, one for people and one for concepts, each with one row per viewer and subject and the time of the answer. The table for people replaces `favourite_people`: its rows become `love`, and a loved person counts as a named favourite does now.
- **Page** `/{token}/admin/tastes/{slug}`, one per viewer, on the pattern of the Rate page: one tap answers, the next card follows, the last answers can be undone, and a list lets any be changed. Tabs: People, and Genres and concepts. A search finds a person who was not asked about.
- **Order of the cards.** People: those who recur in what the viewer liked first, by the learned affinity of `SPEC §5.3`, then those with most titles in the catalogue. Performers known for comedy are asked about too, so that comedians come up. Concepts: those the viewer's ratings say most about first, liked or not, then by number of titles.
- **Never**, in eligibility (`SPEC §6.1`): a title matching a `never` of any viewer the row serves is out of that row, curator picks and watchlist titles included. For a person it matches the stored cast, guests excluded, directors and creators.
- **Curator.** The brief lists each viewer's `love`, `less` and `never` answers, and the prompt says that a `never` is binding for that viewer and for `us`. The brief stays within its length limit.
- The People page: its favourites move to the new page. Links to it keep working.
- `docs/SPEC.md`: the sections above, and the README's table.

**Out**

- Any effect of `less`, or of `love` for a concept, on the score: T058. Universes, studios and channels: T059.

## Notes

- Repeated words in one list are avoided: no two concepts with nearly the same titles.
- The pages are not private from each other (one token), as for the Rate page. A page holds only its own viewer's answers.
- The old version serves for a minute while the migration runs: say in the report what it can still do (`.claude/rules/database.md`).
- An answer carries the time it was tapped, and an older one never replaces a newer one, as on the Rate page.
- Share code with the Rate page where the two really are the same, and do not change what the Rate page does.
- Names in tests, fixtures and documents are invented.

## Acceptance criteria

- [ ] **AC1**: The concepts are real and distinct.
  - _Verify (db):_ on a copy of the real pool, the report lists each concept with its number of films and series. None is empty, and no two share more than 80% of their titles. For horror it also gives how many series match, and a check by hand of 20 random matches and of 20 well-known horror titles, given as counts.
- [ ] **AC2**: Never removes titles.
  - _Verify (unit):_ with two viewers, a `never` of one removes a matching title from that viewer's rows, the shared rows, _Because You Watched_ and picks for `us`, and leaves it in the other viewer's own rows. With one viewer it leaves every row. The same for a person, and a guest does not match.
- [ ] **AC3**: Never holds in a real rebuild.
  - _Verify (db):_ on a copy of the real pool, `pnpm job rebuild` before and after a `never` on horror for one viewer: the number of matching titles in each row, 0 afterwards in the rows that serve the viewer, and every row still full.
- [ ] **AC4**: The page works on a phone.
  - _Verify (api):_ each answer, its undo, a change from the list, a stale answer, an unknown viewer, person or concept and a wrong token behave as on the Rate page. _Verify (browser):_ at 390 px wide, a run of ten cards by tap with no page load and no horizontal scroll.
- [ ] **AC5**: No favourite is lost.
  - _Verify (db):_ the migration turns seeded `favourite_people` rows into `love` with their dates, and the scores of a rebuild on the same data are equal before and after.
- [ ] **AC6**: The curator is told.
  - _Verify (unit):_ the brief lists the answers per viewer, a heading or line break in a name cannot start a section, and with no answers the section says so.
- [ ] **AC7**: The backtest is unchanged with no answers stored.
  - _Verify (backtest):_ the engine's figures equal those before the change.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
