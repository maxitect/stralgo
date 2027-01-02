---
id: T155
title: "Spike S6: books, comics and podcasts beside films and series"
type: docs
milestone: M8
epic: E12
depends_on: []
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §2.1", "SPEC §2.2", "SPEC §4.1", "SPEC §4.6", "SPEC §5.3", "SPEC §6", "SPEC §8.3", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T155: Spike S6: books, comics and podcasts beside films and series

## Context

The maintainer asked on 2 January 2027 whether stralgo could go beyond films and series: novels, comics, perhaps podcasts. What somebody likes to read could say what they would like to watch, and what they watch could bring recommendations of things to read or hear. One condition: it must not clutter the pages there are, and may have to stand apart from them.

This spike finds out whether that works and what it would take. It builds nothing that is served. T156 asks the same of services other than Stremio.

## Scope

**In**

- `docs/research/other-media.md`: the findings, a recommendation for each kind of media, and its reasons.
- A trial on real data of whether taste carries from one kind to another.
- Mock-ups of where it would stand in the app, in `docs/design/`.
- If the maintainer says yes: a decision in SPEC §11, a change of §2, and draft tickets.

**Out**

- Any change to the schema, the engine, the pages or the rows.
- Reading files or listening in the app, and where to buy or borrow.
- Connections to reading and listening services, which are T156's. This ticket only notes which exist.

## What to find out

1. **Which kinds are worth it.** Novels, comics and manga, podcasts, and audiobooks as a form of a book. For each: how it differs from a film (a series of books, an issue against a run, a podcast that never ends), and what "finished", "gave up" and "liked" would mean.
2. **Where the facts come from.** For each kind, the open sources of descriptions, subjects, people, covers and ratings; candidates to check are Open Library, Google Books, Hardcover, Wikidata, Comic Vine, AniList and Podcast Index. For each: coverage on a sample, a stable id, limits, cost and terms. Quote the terms on caching, on non-commercial use and on use with machine learning, as SPEC §10.9 does for TMDB.
3. **Does taste carry over?** The question that decides the rest. Books and films can share one space of vectors if their documents are alike (SPEC §4.6).
   - Take up to 300 books from one open source, and embed them with the instance's present model.
   - _From watching to reading_: for each viewer, the books nearest to their taste, mixed with as many popular ones chosen without it, in an order that hides which is which. They say which they would read.
   - _From reading to watching_: with books each viewer says they loved, whether adding them to the profile brings their known liked films higher, held out as the backtest does (SPEC §9.2).
   - Set aside adaptations of what was watched, and report with and without them: a book of a loved film proves little.
   - Say how few answers this rests on, and give no percentage without its interval.
4. **Should one kind change another's rows?** Options: kept apart; a small weight, as a parameter that is 0 until proven; or only through the dossier, which already puts taste in words. Recommend one.
5. **What it does to the data model.** `titles` has the IMDb id as its key and a type of `movie` or `series`, and every table of taste, answers and rows points at it. Compare a table of works beside it, a wider `titles`, and a separate module with its own tables, by what each changes in the schema, in the engine's purity and in the curator.
6. **Where it stands in the app.** The five tabs and the question cards stay as they are for whoever does not want this. Compare at least a switch at the top between watching and reading, a section under _More_, and an app of its own at another address. In each, a household that leaves it off sees no word of it.
7. **What it costs**: vectors, curator, disk, and work in tickets.

## Notes

- The likely trap is to build a second product. The recommendation may be _not now_, _books alone_, or _through the dossier alone_, and each is a good result of the spike.
- The scripts of the trial are thrown away and not merged. Answers and lists of real people go to `.private/`. The document gives counts and names no title anybody chose.
- Paid calls are allowed (`INSTRUCTIONS.md` §1.7). Give their cost.

## Human steps

1. Each viewer who wants to take part names about ten books, comics or podcasts they loved and a few they gave up on, and answers the blind list of step 3.
2. Read the recommendation and the mock-ups, and say yes, no or not now for each kind of media.

## Acceptance criteria

- [ ] **AC1**: Each kind has a verdict with its reason.
  - _Verify (code):_ the document answers the seven questions, and has a table by kind: source, coverage, terms, signal, cost, verdict.
- [ ] **AC2**: The sources were tried and not only read about.
  - _Verify (cli):_ for each recommended source, one sample of at least 100 works with the share that has a description, subjects, a cover and a stable id.
- [ ] **AC3**: Whether taste carries over was measured.
  - _Verify (cli, human):_ both directions of question 3, with the number of answers, the baseline, the interval, and the figures without adaptations. Where too few took part, the document says that it is not known.
- [ ] **AC4**: The app there is stays uncluttered.
  - _Verify (code):_ the mock-ups show each option at 390×844 switched on, and the present pages unchanged with it off.
- [ ] **AC5**: The maintainer has decided.
  - _Verify (human):_ their word on each kind. After a yes, SPEC §2 and §11 say so and draft tickets exist; after a no, §11 says so with the reason. Handed back.
- [ ] **AC6**: Nothing served has changed.
  - _Verify (cli):_ the pull request touches `docs/` alone, and `gates.sh` prints `GATES PASS`.
