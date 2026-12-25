---
id: T059
title: "Tastes: universes, studios and channels"
type: feat
milestone: M5
epic: E9
depends_on: [T057, T058]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §4.2", "SPEC §8.3", "SPEC §10.3"]
skills: [pg-trigger, zod4]
---

# T059: Tastes: universes, studios and channels

## Context

The Tastes page asks about people, genres and concepts. Viewers also follow universes (a film series and its spin-offs), studios and channels. The catalogue holds networks for series only, tags two universes in part, and stores neither TMDB's collection nor its production companies.

## Scope

**In**

- `enrich` stores a film's TMDB collection and the production companies of films and series, in 3NF tables.
- The titles already in the catalogue get both, in batches a daily run can finish, without holding up the rest of the chain. The report gives the number of requests and the time.
- A curated list of universes, each from TMDB collections, keywords or both, since one universe can span several collections and series.
- A tab on the Tastes page for universes, studios and channels, with the same answers and the same effects as concepts, `never` included. Only studios and channels with enough titles to matter are asked about.
- `docs/SPEC.md`: the sections above.

**Out**

- New sources of titles by studio or collection.

## Notes

- If T062 has merged, the tab follows its front end and design, not the old pages.
- Look up TMDB's current fields and rate limits first. TMDB calls are free, and the real backfill runs on the production host after the deploy.

## Acceptance criteria

- [ ] **AC1**: New and existing titles get both.
  - _Verify (unit):_ on recorded responses, `enrich` stores the collection and the companies, a second run writes nothing, and a title with neither is not asked about again each day. A backfill that stops half way goes on where it stopped.
- [ ] **AC2**: Answers act as for concepts.
  - _Verify (unit):_ `never`, `love` and `less` on a universe, a studio and a channel, with one viewer and with two.
- [ ] **AC3**: The page asks about them.
  - _Verify (api):_ as AC4 of T057, for the new tab.
- [ ] **AC4**: The backtest is unchanged with no answers stored.
  - _Verify (backtest):_ the engine's figures equal those before the change.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
