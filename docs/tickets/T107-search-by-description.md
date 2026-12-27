---
id: T107
title: "Search by description"
type: feat
milestone: M6
epic: E10
depends_on: [T106]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.2", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.5", "SPEC §11"]
skills: [zod4]
---

# T107: Search by description

## Context

T106 finds a title by name, person or category. Somebody who has only an idea, such as "a heist film with a twist" or "a funny British series about a family", finds nothing. Every title of the catalogue has an embedding already, which says what it is about, so a sentence can be compared with them all. The maintainer wants it beside the ordinary search, which stays with PostgreSQL: no Meilisearch and no Elasticsearch (28 December 2026).

## Scope

**In**

- **A button, _Search by description_**, in the search for titles on _Rate_, under the results and where there are none. Nothing is sent until it is tapped, and never while somebody types.
- What was typed is embedded with the model of the titles, and the nearest titles are shown, the nearest first, with everything a result shows today and the same answers.
- **What the words say plainly holds**: a film or a series, a year or a decade, and a category or a person that T106 knows narrow the results, and the meaning orders them.
- The page says before the first use that the words go to the embedding service, by name. Without its key the button is not shown.
- A limit for each account, by the minute and by the day, and the cost in the spec.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- A conversation, a language model that reads the request or explains a result, and titles that the catalogue does not hold.
- Any effect on the rows or the profile: what somebody searches for says nothing about their taste.

## Notes

- Vectors of different models are never compared (`CLAUDE.md`). Read how the model wants a query embedded beside a document, in its present documentation, and measure whether the titles' vectors, made as they were, serve for queries.
- **"Request handlers never call an embedding API"** is a rule of `CLAUDE.md`. Either ask the scheduler, as the look-up at TMDB does (`lookups`), or name an exception, as T095 did. Somebody is waiting: take what answers within about two seconds, and say why. The migration is for a table of requests, if there is one: leave it out if it is not needed.
- **The words are personal.** They are in no log, job argument or address, and are deleted within a day, as `lookups` are. No viewer, answer or history goes with them.
- An embedding ranks everything and never says "nothing fits". Find a distance beyond which nothing is shown, from the queries of AC1.
- "Like Snatch but funnier" names a title. Where the words hold the name of a well-known title, its own vector may serve better than the words: try it, and leave it out if it does not help.
- Negations ("no horror") are read badly by embeddings. A category that is named with "no" or "not" can be taken out by T106's means.
- With the embedding service down the ordinary search goes on, and the button says that it did not work.
- Prove with a stand-in that the limits hold before any paid call. The trial of AC1 costs well under a dollar.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer describes a few titles that they have in mind.

## Acceptance criteria

- [ ] **AC1**: It finds what is described.
  - _Verify (db):_ on a copy of the real catalogue, 40 descriptions of well-known public titles, written down with the title that is meant before the first run, in plain words and with no name in them. For at least 28 the title is among the first ten. The report lists the misses. If it is clearly fewer, it is not offered, and the report says so.
- [ ] **AC2**: Plain facts hold.
  - _Verify (unit):_ "series", "from the 90s", a category and a person each narrow the results, and a category with "no" is left out.
- [ ] **AC3**: Nothing is sent or paid by accident.
  - _Verify (unit):_ no call while typing, none over the limit, none without a key, and one for the same words asked twice in a row.
- [ ] **AC4**: The words stay private.
  - _Verify (unit):_ they are in no log, error, address or job, the request holds nothing else, and they are gone after a day.
- [ ] **AC5**: It can be used.
  - _Verify (browser):_ at 390×844 a description is typed, searched for and a result rated, with a slow and with a failing service, in Chromium and WebKit, light and dark.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
