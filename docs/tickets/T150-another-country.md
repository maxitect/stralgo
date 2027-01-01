---
id: T150
title: "A household in another country: release dates by country"
type: feat
milestone: M7
epic: E11
depends_on: [T145, T147]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §4.2", "SPEC §6.1", "SPEC §7.2", "SPEC §8.3", "SPEC §10.3", "SPEC §10.8"]
skills: [pg-trigger, zod4]
---

# T150: A household in another country: release dates by country

## Context

Since T143 a region and its release regions belong to a household, but a film has one release date at home, `titles.home_release_date`, worked out for one set of regions. So every household has the first's, and another is refused (SPEC §8.3, D83).

**This comes before a household in another country is invited.** It comes after T145, whose refusal it takes away, and after T147, whose inventory it adds to. It holds up no household in the first one's country. Titles stay in one language.

## Scope

**In**

- The release dates of a film at home, by country.
- Everything that reads `home_release_date` reads the household's own.
- The lists and searches at TMDB, and the curator's brief, in the household's region.
- The refusals of T144 and T145, taken away.

**Out**

- Another language: names, overviews and vectors are stored in one.
- Where a title can be streamed. A date says when it came out, and no more.
- Series: they have no home release date (§6.1), and their first air date is one for all.

## How it is built

1. **A table `title_home_releases`**: title, country, and the earliest digital, physical or TV release there. One row for each country that has one, for every film. It is shared, a fact about the title, and goes into the audit (`docs/research/households.md` §2) and into T147's inventory of what came from TMDB.
2. **No further request.** TMDB's reply about a film (`release_dates`, appended to its details, or alone) lists its countries beside each other. `homeReleaseDate` in `src/sources/tmdb.ts` reads them all and keeps one date. Keep them all. Check on a real reply that the `region` sent along does not shorten the list, and leave it out of that request if it does.
3. **Filling it.** A film read from then on has its rows. Of those read before, only the films of the last `fresh_zero_days` matter (3,004 of 16,286 in the local copy), since a film is watchable `film_home_window_days` after its first release in any case. `enrich --recheck-home-release` asks about just these, in about two minutes at TMDB's pace: run it once by the first `enrich` after the migration. T147 reads every title again within 150 days, which fills the rest at no cost.
4. **A household's date** is the earliest in its release regions, worked out as it is read and never stored: a view, `security_invoker`, over this table and `release_regions`. `titles.home_release_date` goes in a later migration, since the version before still reads it. A change of release regions then needs no re-check, and _Settings_ stops offering one.
5. **Who reads it**: eligibility and freshness (`src/db/rows-inputs.ts`), why a title is not shown (`src/api/why-not.ts`), which picks are new (`curator-check.ts`, `curator-traces.ts`, `curator-score.ts`), and the backtest. The engine still takes one date a title and does not change.
6. **The weekly re-check** of a film with no date asks while any household still lacks one in its regions.
7. **Lists and searches at TMDB.** `tmdb_discover` reads its lists once for each different region among the households, about 1,100 requests or half a minute each; what it finds is for all. The curator's brief and its search name the household's region, as its settings have it.
8. **The refusals go**: `job household add`, the invitation, and a change of region on _Settings_ take any country.

## Acceptance criteria

- [ ] **AC1**: Two countries, two dates.
  - _Verify (unit):_ a film out at home in one country and not in the other is in the rows of the one household and not in those of the other, and its page says why in the second. With two release regions the earlier date counts.
- [ ] **AC2**: The first household notices nothing.
  - _Verify (db):_ on a copy of the real database, after the re-check, the date for the first household's regions equals `titles.home_release_date` for every film of the last `fresh_zero_days`, but for those TMDB changed since, which are listed; `rebuild` places the same titles where none changed.
- [ ] **AC3**: It asks TMDB nothing more.
  - _Verify (unit):_ reading a film makes the same requests as before. Adding a household in another country, and changing release regions, make none about a film that was read. The weekly lists of step 7 are read once for each region, and once for two households with the same.
- [ ] **AC4**: The curator works for the household's country.
  - _Verify (unit):_ two briefs on one day name two regions, and a pick is new for the one and not for the other.
- [ ] **AC5**: A household in another country can be invited.
  - _Verify (api):_ what T144 and T145 refused is taken.
- [ ] **AC6**: Nobody is told of another household's country.
  - _Verify (unit):_ no reply to a household holds a region that is not its own.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
