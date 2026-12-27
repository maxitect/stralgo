---
id: T100
title: "Narrower genres from Wikipedia and Wikidata"
type: feat
milestone: M6
epic: E10
depends_on: [T097]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §4.3", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T100: Narrower genres from Wikipedia and Wikidata

## Context

IMDb's free file gives a title three genres at most, and its site, which shows more and narrower ones, may not be read by software. The maintainer wants those narrower genres from other sources (27 December 2026). Several were looked at that day:

| Source | What it gives | Use |
|---|---|---|
| **Wikipedia's categories** | the most detail: "2020s buddy films", "Hard science fiction films", "Films about astronauts". Of 160 titles tried, 154 had an article and 149 at least one category that looks like a genre: a median of 13 for the most voted films and 3 for little-known series, repeats by decade and country included | yes. CC BY-SA |
| **Wikidata's genres** | 149 or 150 of the 150 most voted films and series; a median of 5 for films and 3 for series; less for little-known series | yes. CC0, looked up by IMDb id |
| TMDB's keywords | narrower genres for some titles (dark comedy 415, neo-noir 210) | in use already |
| TVmaze | broad genres for series, seldom more than three | no: adds little |
| Rotten Tomatoes | its terms forbid automated reading without written permission | no |
| JustWatch | its terms forbid it | no |
| Letterboxd | its themes and narrower genres are closed to other software | no |
| Metacritic, Trakt, TheTVDB, Simkl, OMDb, MovieLens | terms or detail not settled | not now |

## Scope

**In**

- A job reads, for each title of the catalogue, Wikidata's genres and the categories of its English Wikipedia article, by its IMDb id. It stores them as they are, with the day they were read, then reads new titles daily and old ones again in turn.
- A list in the code of which genres and categories of theirs mean which of our categories. What the list does not know is stored and does nothing.
- **They guide the model** for titles that are judged from now on, each named with its source, beside IMDb's genres and TMDB's keywords.
- **They are marks for the rules**, for titles that were not judged.
- **They fill gaps in what was judged only where that is shown to be right**: measure, for each of our categories, how often such a mark is right where the stored judgement says no. Where it is not clearly right, change nothing.
- The sources and their licences on _About_, and in the README.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Any source marked "no" above, any copy of IMDb's site by a third party, and other languages of Wikipedia.
- Judging again what was paid for, and new categories.

## Notes

- Order of authority: a person's correction, IMDb's genre (T097), the stored judgement, the rules.
- **Anybody can edit both.** Project Hail Mary carried the genre "Hopecore" on 27 December 2026. Only what the list names counts, and neither source decides alone against a judgement.
- "Films about educators" says what occurs in a title and not what it is about: T074 found that tags of that kind mislead. "Buddy films" and "neo-noir" name a genre. The named cases (`namedCases`) and `fixtures/concepts/` must go on passing.
- Be a good guest: requests one after another, up to 50 titles in one, `maxlag`, a wait as long as `Retry-After` says, and a User-Agent that names the project and its public repository, never the household. Quick requests were refused with 429 on 27 December 2026. The first reading of the catalogue may take days.
- Look up the present rules and limits of both services before building. The Wikidata query service's first version is supported until June 2027: weigh the entity API or a dump.
- Titles are sent to these services by their public ids, in batches of the whole catalogue: never the household's library alone, which would tell what was watched.
- An article can be about the book, or about several films. Take only the article that Wikidata links to the title's own item.
- With either service down the daily chain goes on, and the titles keep what they had.
- New facts must not make the stored judgements count as out of date.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at a few titles that they know, and their narrower categories.

## Acceptance criteria

- [ ] **AC1**: The facts arrive.
  - _Verify (db):_ on a sample of 500 titles of the catalogue, films and series, well known and not, how many have genres and categories from each source. _Verify (unit):_ a second run with no change writes nothing.
- [ ] **AC2**: They help.
  - _Verify (db):_ against the labels of T074 and T090, for each category: what the marks add that is right and what is wrong, for the rules and for the gaps in the judgements. What does not help is left out, and the report names it.
- [ ] **AC3**: Nothing is paid for again.
  - _Verify (unit):_ no stored judgement counts as out of date. _Verify (db):_ the stored judgements are unchanged.
- [ ] **AC4**: Failure is harmless, and the services are respected.
  - _Verify (unit):_ 429 with `Retry-After`, a time-out, a missing article and a changed reply: the job waits or ends, the rest of the chain runs, and nothing is lost.
- [ ] **AC5**: Nothing private leaves.
  - _Verify (unit):_ a request holds public ids alone, in an order that does not depend on the library, and no name of the household.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
