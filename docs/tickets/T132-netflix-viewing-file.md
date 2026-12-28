---
id: T132
title: "Netflix's viewing activity, from its file"
type: feat
milestone: M6
epic: E10
depends_on: [T130]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §4.1", "SPEC §4.4", "SPEC §7.2", "SPEC §8.3", "SPEC §11"]
skills: [zod4]
---

# T132: Netflix's viewing activity, from its file

## Context

Netflix lets a member download the viewing activity of a profile: a CSV of a title and a date, and nothing else. No id, no year, no type, no length of play. It is the largest history most households have outside Stremio, and the one file where a title has to be found by its name alone. This ticket reads it into the sources of T130 and matches with care: a wrong match marks a title nobody saw.

**Read `docs/research/outside-services.md` and T130 with its code first.**

## Scope

**In**

- `src/sources/netflix-file.ts`: the parser, and what a line names.
- The matching of an item by name, in the job `outside`.
- The kind `netflix_file` on the page of T130: where to get the file, and the upload.
- `docs/SPEC.md`: the rule of matching by name where outside sources are described, the new parameters, §11.

**Out**

- The full copy of one's data that Netflix sends on request (other files, other columns). Its ratings.
- A question to the viewer about a doubtful match. Doubtful titles are listed as not matched.
- Any other service's file.

## How it is built

### 1. The file

Two columns, `Title` and `Date`. The header is in the profile's language and so are the words inside a title (step 2), so the parser goes by position: two columns, the second a date. The date's form depends on the account's country (`28/12/2026`, `12/28/26`, `2026-12-28` have all been seen): the parser takes the one form that every line of the file fits, day before month where both fit, and refuses the file with a sentence if none fits them all. A date is a day, stored as noon UTC.

Read the real file first (human step 1) and note its header, its date form and the shapes of its titles before fixing any of this. **What the real file shows decides, not this ticket**, and the report says what differed.

### 2. What a line names

A film is its name. An episode is `Show: Season 2: Episode name`, and the middle part varies: `Season 2`, `Series 2`, `Limited Series`, `Part 1`, `Volume 2`, `Chapter 3`, `Collection`, and the same in other languages. A film may hold colons too (`Mission: Impossible: Fallout`).

Rule, in this order:

1. Split at `: `. With three parts or more, if any part but the first and last matches a season marker (a list in the module: the words above, with a number where they take one), the line is an **episode**: the show is everything before that part, the season its number if it has one. The episode's own number is not in the file: plays are counted by different episode names (step 3).
2. Otherwise, if the text before the first `: ` is also the start of at least `netflix_show_min_lines = 3` other lines of the file with different endings, the line is an **episode** of a show of that name, season unknown.
3. Otherwise the line is a **film** of its whole name.

One item for each show and each film. The rule is a pure function with a table of cases as its test, the real shapes of step 1 among them as invented titles.

### 3. Plays without an episode's number

T130 counts different episodes by season and episode. This file gives names. Give each different episode name of a show, in order of its first date, the next number from 1, with season 0 where the season is unknown. That keeps T130's count of different episodes right and claims nothing else: the spec says of these rows that the number is a count and not the episode's own.

### 4. Matching by name

In the job, for an item with a name and no id. TMDB through `limitedClient`, as T130's matching.

1. Search films or series by the name (`searchMovies`, `searchSeries`), by the type of step 2.
2. Keep results whose title or original title is the same as the name under `comparable` (`src/sources/tmdb.ts`), and that were first released on or before the item's latest play. Nobody watched a title before it came out.
3. **Matched** if exactly one is left; or if the most popular of them has at least `outside_match_lead = 5` times the popularity of the next. Otherwise **unmatched**: listed for the viewer by its name.
4. A film of step 2 that finds no film is tried once as a series of the same name, by the same rule, and the reverse. A show whose name holds a colon may have been split too early: if nothing is found, try once with the next part joined back on.
5. A matched result gets its IMDb id as the curator's picks do (`fetchExternalIds`; a series with none of its own by SPEC §4.1). Without one: unmatched.

`resolveTitle` needs a year and so cannot be called as it is. Do not change it: the curator depends on it. Share `comparable` and the lookups, and keep this rule in the job's own module.

Both numbers are in `src/engine/params.ts` and the spec.

### 5. How well it matches

On the real file, after the job:

- The share of items matched, for films and for shows apart.
- A sample of 50 matched items drawn by a seeded generator, written to a file under `.private/` in the main checkout with the name in the file and the title, year and type it was matched to, for the maintainer to read (human step 2).
- If fewer than 80% are matched, or more than 2 of the 50 are wrong, **change no number to get there**: report the kinds of miss and stop. The rule is then a question for the maintainer.

## Human steps

All at once.

1. Before the build: download the viewing activity of your Netflix profile (Account, Profiles, the profile, Viewing activity, Download all) and put the file under `.private/netflix/` in the main checkout. Say which viewer it is.
2. After the build: read the sample of 50 and say how many are wrong, and of what kind (a remake, a film for a show, another country's title). No title in the answer.

## Notes

- The real file never enters the repository, a report or a pull request. Figures only: lines, items, shares, counts.
- Tests use an invented file with every shape of step 2 and Alex as its viewer.
- A film left after two minutes is in the file like one finished (research §6). The viewer takes a wrong mark back with _I didn't watch this_, and it stays back (T130).
- The file is in the profile's language. A name in another language than the catalogue's is matched through TMDB's search, which knows translated titles: check on the real file whether the configured language is passed to the search, and say what was found.
- A history of some years is one to three thousand lines and several hundred items. T131's limit of new titles a run applies, if T131 has merged; if not, add it here by the same name.

## Acceptance criteria

- [ ] **AC1**: The parser reads the file as it really is.
  - _Verify (unit):_ an invented file in each date form; a file with mixed forms, one column, or no date is refused with its sentence and stores nothing.
  - _Verify (cli):_ the real file parses, and the report gives its lines and items.
- [ ] **AC2**: A line names the right thing.
  - _Verify (unit):_ the table of step 2: a film, a film with colons, an episode with each marker, an episode with no marker of a show with three lines, a show with a colon in its name.
- [ ] **AC3**: A match leaves no real doubt.
  - _Verify (unit):_ with a recorded TMDB: one result of the same name is matched; two of similar popularity are unmatched; one far ahead is matched; a result released after the play is left out; a film found only as a series is matched as a series.
- [ ] **AC4**: Plays count different episodes.
  - _Verify (unit):_ three different episode names of a show write its mark by T130's rule, the same episode three times does not.
- [ ] **AC5**: It joins T130's path.
  - _Verify (db):_ after the upload and `pnpm job outside` on the invented file: a source of kind `netflix_file`, its items, plays and marks; a second run writes nothing; _Remove_ takes its marks.
- [ ] **AC6**: It matches well enough on a real history.
  - _Verify (cli):_ the shares of step 5.
  - _Verify (human):_ the maintainer's count of wrong matches among the 50.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
