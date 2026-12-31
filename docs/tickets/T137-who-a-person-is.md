---
id: T137
title: "Who a person is, and a link to their page on IMDb"
type: feat
milestone: M6
epic: E10
depends_on: [T102, T105, T106]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4"]
skills: [zod4]
---

# T137: Who a person is, and a link to their page on IMDb

## Context

A title's name links to its page on IMDb (T105). A person's name does not, and no page says what a person does: a card on _Tastes_ or a search result gives a name and some titles. This ticket adds the link, and one line such as "Actor, Director", with what they are most famous for first and nothing they are not known for.

## Scope

**In**

- For each person: IMDb's id, and what they are known for.
- The link on the name wherever one person is the subject or a card names them: the card on _Tastes_, a person's page (`/category/person-…`), _People_, and the makers and cast on the cards about one title.
- The roles beside the name on _Tastes_, on a person's page, in _People_, and in the search's groups and look-ups.
- `docs/SPEC.md`: §4.1, §8.3, §10.3, §10.4.

**Out**

- Any change to a score, a profile or `partsOf`. The roles are for reading.
- Storing a person's titles that the catalogue does not hold.
- Reading anything from IMDb's site.

## How it is built

1. **The facts.** TMDB's person request gives `imdb_id` and `known_for_department`; appended, `combined_credits` gives the credits with their votes. Check both in TMDB's current documentation. The catalogue's own credits cannot answer this: they hold five of a cast and the directors or creators, so a writer or composer is not in them.
2. **What is stored.** `people.imdb_id` (null with a time: TMDB has none), and for each person and role the number of titles and their weight by votes. Which roles are shown is worked out from those by a pure function in `src/engine/`, so that a changed threshold needs no new request.
3. **The rule.**
   - Credits as themselves, guest spots and talk shows count nowhere.
   - The first role is the one that carries most weight. `known_for_department` settles a near tie.
   - A further role is named only when it has both a share of the first one's weight and a least number of well-known titles. Three roles at most. When in doubt, leave it out.
   - The names are _Actor_, _Director_, _Creator_, _Writer_, _Producer_, _Composer_, _Cinematographer_ and _Editor_. _Producer_ needs the strongest evidence, since many actors are credited as one.
   - The thresholds go into `params.ts` and the spec.
4. **Set by a list, not by eye.** Before choosing thresholds, write a fixture of 40 public people with the line one would expect: actors who directed once and are not known for it, actors known for both, directors who write, directors who appear in their own films, a composer. Ben Stiller is "Actor, Director". Half of the list sets the thresholds and the other half checks them. Give both results in the report.
5. **Who is asked about.** The `backfill` job, one request for each person, those most likely to be shown first: people on _Tastes_, then the makers and first three of the cast of titles that can reach a row. The rest follow over later runs. In a local copy of 24 December 2026 there were 78,449 people, 12,583 of them in three titles or more. New people are asked about as they come in. Where the photo and these facts come from one request, ask once.
6. **The link** follows `web/src/title/imdb-name.tsx`: `https://www.imdb.com/name/{id}/`, a new window, no referrer. Share the component. A person with no known id is plain text.
7. **On a title's card** the facts are two lines of one height that are cut off (`FactLines`). Names become links without a line growing or moving. The API's `makers` and `cast` carry the ids.

## Acceptance criteria

- [ ] **AC1**: The line is right for people everybody knows.
  - _Verify (unit):_ on the checking half of the fixture at least 90% of the first roles are as expected, and no role is named that the list rules out for at least 90% of the people.
- [ ] **AC2**: The name opens the right page on IMDb.
  - _Verify (browser):_ from _Tastes_, a person's page, _People_ and a title's card, at 390×844 and in a wide window. The link has no referrer, and no line of a card grew.
- [ ] **AC3**: Nothing is invented where nothing is known.
  - _Verify (api, browser):_ a person without an IMDb id has no link, and one not asked about yet has no roles and no empty label.
- [ ] **AC4**: The backfill ends and repeats nothing.
  - _Verify (db):_ row counts before, after one run and after a second. A person TMDB no longer has is not asked about again.
- [ ] **AC5**: No row changes.
  - _Verify (cli):_ `pnpm backtest --anonymise` prints the report it printed before.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
