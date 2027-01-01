---
id: T147
title: "What TMDB told us is never older than it may be"
type: feat
milestone: M6
epic: E10
depends_on: [T137]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §10.3", "SPEC §10.4", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T147: What TMDB told us is never older than it may be

## Context

`enrich` asks TMDB again every 30 days about a title of the last year or not out yet, and never again about any other. TMDB's terms forbid keeping its data for more than 6 months (read for T142 on 31 December 2026). An old title also goes on with an old description, cast and poster. The maintainer decided on 1 January 2027 that titles are refreshed regularly.

In the local copy all 28,010 titles were read on one day, 23 December 2026. Left alone they all reach the limit together, in June 2027.

## Scope

**In**

- Everything stored that came from TMDB is read again, or removed, before it is `tmdb_max_age_days = 150` old.
- The refreshes are spread over the days.
- `docs/SPEC.md`: §4.1, §10.3, §10.4, §10.9, the parameters, §11.

**Out**

- TMDB's terms on AI: a question for TMDB, which the maintainer asks or not.
- What Stremio, IMDb, Wikidata and Trakt gave.

## How it is built

1. **Read the terms first**, from TMDB's own page, and quote the clause with the date in the report. Say what is unclear.
2. **The inventory.** Every table and column that holds something of TMDB's, with when it was read and what reads it again: titles and their links, people with their photos and facts (T137), collections, companies, networks, keywords, recommendation links, episodes, release dates, kept look-ups. Anything with no date of reading gets one, on the table whose key it depends on.
3. **Spread.** A daily run takes the oldest first, as many as keep everything under the limit with a margin, and no fewer because one day was missed. The first weeks must not all fall on one day again. It shares TMDB's pace with the other jobs, and new titles go first.
4. **What a refresh may change.** An unchanged reply writes the day and nothing else. A changed description makes the vector out of date: see what `embed` then does and what it costs in a year, and give the figure. A category judged once is not judged again for a changed description. A person's correction and every answer stand.
5. **What TMDB no longer has.** A title or person that answers 404 cannot be read again. Keep what is ours and what others gave (the IMDb id, the name Stremio has, answers, watches, IMDb's rating), and remove what only TMDB gave once it is too old. A title without it leaves the rows as one not enriched does.
6. **Shared names** (companies, keywords, networks) that no title uses any more are removed, unless an answer names one.
7. **The admin sees it**: the age of the oldest thing of TMDB's in `/health` or on _Status_, whichever shows such figures, and a warning once it passes the limit.
8. **Backups** hold old data too. Say how long the weekly dumps are kept, and whether that fits.

## Acceptance criteria

- [ ] **AC1**: Nothing of TMDB's grows too old.
  - _Verify (unit):_ over a simulated year of daily runs, from a catalogue read on one day, nothing passes the limit, no day asks for more than three times the average after the first 150 days, and a week without runs is made up for in time.
- [ ] **AC2**: The inventory is whole.
  - _Verify (cli):_ a test holds the list of TMDB's tables against the schema, so that a new one without a rule fails.
- [ ] **AC3**: An unchanged title costs nothing but the request.
  - _Verify (db):_ a refresh of titles that did not change leaves every other column, vector and judgement as it was.
- [ ] **AC4**: What people said stays.
  - _Verify (db):_ with a changed reply and with a 404, answers, corrections, watches and audiences are as before.
- [ ] **AC5**: A title that TMDB dropped holds nothing of TMDB's after the limit, and is in no row.
  - _Verify (db):_ with one of the library and one outside it.
- [ ] **AC6**: The cost is known.
  - _Verify (db):_ requests and minutes a day, and dollars a year for vectors, from a real refresh of some hundred titles on a copy.
- [ ] **AC7**: An outage harms nothing.
  - _Verify (unit):_ no title is marked as read, or emptied, because TMDB did not answer.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
