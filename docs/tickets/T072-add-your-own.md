---
id: T072
title: "Add your own: any person or title, without waiting to be asked"
type: feat
milestone: M6
epic: E10
depends_on: [T059, T063, T064]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §4.2", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4"]
skills: [zod4, pg-trigger]
---

# T072: Add your own: any person or title, without waiting to be asked

## Context

Rate and Tastes choose what they ask about, and a viewer who already knows what matters to them has to wait for it to come up. The maintainer wants to put in, say, a comedian or a favourite film straight away. Today Tastes has _Find a person_, tucked under the answers and limited to people already in the catalogue. Rate has no search at all, and a title missing from the catalogue cannot be added (`SPEC §8.3`).

## Scope

**In**

- **Rate:** a search for any film or series, answered with the usual answers, whether or not the page would ever have asked about it.
- **Tastes:** the search stands where it is seen, on all three tabs: people, genres and concepts, and universes, studios and channels.
- **Not in the catalogue yet.** For a person or a title that the search does not find, the viewer can have it looked up at TMDB. They pick the right one from the results, it is added, and their answer is kept.
  - Several people share a name: each result shows a photo or poster if there is one, the job or type, the year, and up to three known titles.
  - A title joins the catalogue with everything that `SPEC §4.1` stores, under a source of its own (`SPEC §4.2`).
  - A person who is loved brings in their films and series soon after, by the rules and limits of the `people` source, not only at the next weekly run.
- What was added and answered stands in _Your answers_, where it can be changed or taken back. Taking back the answer leaves the title or person in the catalogue.
- The page says what happens next: when the rows follow, and, for a title that cannot be recommended, why (seen, not out at home yet, under the quality floor).
- `docs/SPEC.md`: the sections above.

**Out**

- Adding to the Stremio library or its watchlist. Studios, channels and universes that the catalogue does not hold. Pinning a title to a row: an answer informs the rows, and the engine still chooses.

## Notes

- Request handlers never call an upstream service. The lookup goes through the stored requests of T068 and T064 (`job_requests`, polled every 15 seconds), and the page shows that it is searching, then the results, or that it failed. Such a request must never hold up the daily chain or the paid curator run, and must not be held back for minutes when nothing else runs.
- Search the catalogue first, and offer the lookup only below its results.
- Match on the TMDB id with the type, never on the name. A title without an IMDb id cannot be stored: say so.
- A new title needs its vector before it counts for taste. `embed` is a paid call, a fraction of a cent for one title: run it for the added titles only, or leave it to the daily chain, and say which and why. No paid call while building.
- Limit the lookups per person and minute, and keep search words out of the logs.
- The offline rules of Rate and Tastes hold for the answers. A lookup needs a connection, and says so.
- The phone version is approved: add the search without disturbing the cards. If T069 has merged, follow its desktop rules.
- A viewer adds and answers for their own pages only, by the access rules of T066.

## Human steps

1. After the deploy, add one person and one film that never came up, and check that they are the right ones.

## Acceptance criteria

- [ ] **AC1**: Anything in the catalogue can be answered at once.
  - _Verify (browser):_ at 390 px and 1440 px, a title and a person that were not asked about are found, answered, and stand in _Your answers_; a search on each tab of Tastes.
- [ ] **AC2**: Anything at TMDB can be added.
  - _Verify (browser):_ with recorded responses, a title and one of two people of the same name are looked up, picked and answered. _Verify (db):_ each is stored once and whole, also when two viewers add it at the same moment.
- [ ] **AC3**: The answer has its effect.
  - _Verify (db):_ after the requested rebuild, a loved person's titles are in the catalogue and lift in that viewer's scores, and an added favourite counts in their taste once it has a vector. The other viewer's scores do not change.
- [ ] **AC4**: Failure and misuse are harmless.
  - _Verify (unit):_ no result, a TMDB outage, a title without an IMDb id, a lookup while a chain runs, a restart in between, and more lookups than allowed: each ends with a clear message, no half stored row and no delayed chain.
- [ ] **AC5**: The maintainer finds what they wanted.
  - _Verify (human):_ the person and the film of the human step are there, with their answers.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
