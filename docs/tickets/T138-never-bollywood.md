---
id: T138
title: "Bollywood and other cinemas as categories, and a never that also stops the questions"
type: feat
milestone: M6
epic: E10
depends_on: [T101, T108, T117]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §6.1", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: []
---

# T138: Bollywood and other cinemas as categories, and a never that also stops the questions

## Context

A viewer who would never watch a Bollywood film keeps being asked about them on _Rate_. Two things are missing:

- **There is nothing to say never to.** The categories are genres, themes, universes, studios and channels. None is a language or a country, but for four British ones (T101).
- **A _never_ would not stop the questions.** It removes titles from the rows (§6.1), but `pickQuestions` does not read it: _Discover_ goes on asking.

_Discover_ also makes this worse by design. It asks where a viewer has few answers, and "wouldn't watch" on every title of a region does not lower that region's turn.

**Counts** (a local copy with answers up to 26 December 2026): 279 titles in Hindi pass `min_votes`, 275 of them Indian. 29 of the 3,000 titles that _Discover_ draws from are Indian. `viewer-1` was asked about 15 Indian titles and answered "wouldn't watch" to 14, with one skip.

## Scope

**In**

- Categories by original language and country, in code, with no model: _Bollywood_, _Indian films and series_, and one for each other language but English with 100 titles or more over `min_votes`.
- `never` respected by the questions of _Rate_.
- `docs/SPEC.md`: §6.1, §8.3, §10.3 if a table changes, §11.

**Out**

- Suggesting a _never_ from the answers: T139.
- Checking now and then whether a _never_ still holds: T146.
- Any default _never_. A new household starts with none.
- Asking a model about these categories, or adding them to its wording.

## How it is built

1. **What belongs.** `titles.original_language` and `title_countries` are stored already.
   - _Bollywood_: a film in Hindi (`hi`) with India among its countries.
   - _Indian films and series_: in a language of India, with India among its countries. In the copy: Hindi, Telugu, Tamil, Malayalam, Bengali, Kannada and Punjabi. A film in English that India co-produced does not belong.
   - The others: the original language alone. Chinese is one category of TMDB's `zh` and `cn`.
2. **Where they live.** Beside `src/engine/placed.ts`, on its pattern: a line each, no judgement, nothing stored but answers and corrections. `place` needs a wider category to start from and these have none, so extend it only as far as that needs.
3. **Narrower before wider** (§8.3). _Bollywood_ is narrower than _Indian films and series_, and _Anime_ than _Japanese_: somebody who loves anime and says _never_ to Japanese films keeps the anime.
4. **They behave as any category**: asked about on _Tastes_ from `taste_placed_min_titles` titles on, found by the search, with a page, corrections, and a row where one is a favourite (T108). The curator is told of a _never_ as of others (§7.2).
5. **The questions.** _Discover_ leaves out every title that matches a _never_ of that viewer, for every kind of subject: person, genre, universe, studio, channel. This holds for the opening block, the titles nearest a favourite, and _What another rated_. Reuse `neverTitles`. A title the viewer **searches** for is still shown and can be answered.
   - _From the library_ is not changed: what was watched is asked about, whatever it is.
   - A card already on a phone may still be answered. The next batch follows the _never_.

## Notes

- `src/engine/` stays pure: the titles of a _never_ reach `pickQuestions` as a set.
- The pool's regions are cached for all viewers. Leave titles out of the choice and not of the pool, or each viewer needs regions of their own.
- A migration is needed only if a check or an enum names the slugs. If none is, set `migrations: false` in the report.

## After the deploy

Open _Tastes_, search for _Bollywood_ and answer _Never_.

## Acceptance criteria

- [ ] **AC1**: The categories hold what they say.
  - _Verify (unit):_ on public titles in a fixture: Hindi films from India are _Bollywood_, a Tamil film is _Indian_ and not _Bollywood_, and an English film shot in India is neither.
  - _Verify (db):_ the number of titles in each on the real pool.
- [ ] **AC2**: A _never_ to _Bollywood_ keeps it out of the rows.
  - _Verify (db):_ after `rebuild`, no row that serves the viewer holds one, a shared row and curator picks included. The other viewer's own row may.
- [ ] **AC3**: It stops the questions too.
  - _Verify (unit):_ with a _never_ of each kind, 500 questions in a row hold no such title, and with the _never_ taken back they can come again.
  - _Verify (browser):_ _Never_ on _Tastes_, then _Rate_: no such card in the next batch. A search still finds the title and it can be answered.
- [ ] **AC4**: The narrower answer wins.
  - _Verify (unit):_ _Anime_ loved and _Japanese_ never; _Bollywood_ never and _Indian_ fine.
- [ ] **AC5**: Without a _never_, nothing changes.
  - _Verify (unit, cli):_ the questions are those of before, for one viewer and for two; `pnpm backtest --anonymise` prints the report it printed before.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
