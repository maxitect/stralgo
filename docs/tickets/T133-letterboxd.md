---
id: T133
title: "Letterboxd: the diary read daily, and its export"
type: feat
milestone: M6
epic: E10
depends_on: [T130]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §8.3", "SPEC §10.4", "SPEC §11"]
skills: [zod4]
---

# T133: Letterboxd: the diary read daily, and its export

## Context

A member of Letterboxd logs films with the day watched and a rating. The site gives no API to a project like this one, but every member has a public feed of their latest diary entries, with TMDB's id on each, and can export everything as files. This ticket reads the feed every day for what is new, and the export for what lies behind, into the sources of T130.

**Read `docs/research/outside-services.md` and T130 with its code first.**

## Scope

**In**

- `src/sources/letterboxd.ts`: the feed's client and the parsers of the export's files, with Zod schemas.
- The kinds `letterboxd_feed` and `letterboxd_file` on the page of T130.
- The job `outside` reads each feed before it matches.
- T130's matching gains items with a name, a year and a type, through `resolveTitle`.
- `docs/SPEC.md`: where outside sources are described, §10.4, §11.

**Out**

- Letterboxd's API, and reading any page of the site but the feed.
- Lists, the watchlist, reviews, likes, tags.
- A zip. The viewer uploads the files inside it.

## How it is built

### 1. Before any code

Fetch one public member's feed by hand, once, and one export of an account made for the purpose or described in current write-ups, and write into the report: the feed's address, the elements of an entry and their namespaces, how many entries it holds; the columns of `diary.csv`, `ratings.csv` and `watched.csv`. The research names these from other people's parsers. **What is found decides.** Then read Letterboxd's terms on its feeds: if reading a member's public feed once a day at that member's own request is not allowed, build the files alone and say so.

### 2. The feed

- A source of kind `letterboxd_feed` is a member's name, given by the viewer on the page: letters, digits and underscores only, checked before anything is asked. It is stored as the source's `name`. There is no sign-in and no secret.
- The page's route stores the source and asks for the job. **It does not fetch the feed**: a page calls no other service (T130).
- The job fetches `https://letterboxd.com/<name>/rss/` once a day for each such source, with a plain client name and no cookie. An entry that is a film log gives: TMDB's film id, the name and year, the day watched, the rating in stars if any (half stars to five), whether it was a rewatch. Entries that are not film logs (a list) are left out.
- Each is an item with its `tmdb_id` and type film, a play on the day watched at noon UTC, and a rating of twice the stars dated by the day watched. T131's case resolves the id; if T131 has not merged, add that case here as T131 describes it.
- **A refusal is not a failure.** If the feed answers 403, 404 or anything but a feed, the source is noted as not read today with the status alone, the page says so, and the job goes on. Three days running of 404 say on the page that no such member is found.
- The feed holds the latest fifty entries or so. A member who logs more than that between two reads loses the older ones: the page says that the export fills such gaps.

### 3. The export

The viewer uploads any of three files, each its own upload of kind `letterboxd_file`:

| File | Gives |
|---|---|
| `diary.csv` | a name, a year, the day watched, a rating if any: a play and perhaps a rating |
| `ratings.csv` | a name, a year, a rating, the day it was given: a rating |
| `watched.csv` | a name, a year, the day it was marked: a play on that day |

- The parser knows each by its header and refuses any other file with a sentence.
- No id in any of them. Items have a name, a year and the type film. The job resolves them with `resolveTitle` (`src/sources/tmdb.ts`), unchanged, through `limitedClient`: the same title or original title, within a year. None found: unmatched.
- The same film from the feed and from a file is two items of two sources. T130 applies a mark once and lets the later answer win, so nothing is doubled.

### 4. Stars to answers

Stars count double, then T130's table: four and a half and five stars `loved`, three and a half and four `liked`, two and a half and three `fine`, two and below `disliked`. A log with no stars is a play and no rating. A like (the heart) is not read.

## Notes

- Tests use a recorded feed and files with invented films and a made-up member's name: no test calls Letterboxd.
- A feed's body is parsed as data. Nothing in it is shown as HTML, and no address in it is followed.
- A member's name is theirs to give: only the viewer or the admin sets it, and it is shown to them alone.
- Letterboxd is films. A series logged there is resolved as a film and is mostly not found; that is as it should be.
- Use the XML parser the repository already has, if it has one; otherwise look up a small maintained one before choosing, pin it, and say why in the report.

## Acceptance criteria

- [ ] **AC1**: The facts of step 1 are in the report, and the terms allow the feed, or the feed is left out.
  - _Verify (code):_ the report's section.
- [ ] **AC2**: The feed's entries become items, plays and ratings.
  - _Verify (db):_ after `pnpm job outside` against the recorded feed: one item for each film log with its TMDB id, a play on its day, a rating of twice its stars; a list entry gives nothing.
- [ ] **AC3**: Reading the same feed again writes nothing.
  - _Verify (db):_ row counts before, between and after two runs; a third run with one new entry writes that one.
- [ ] **AC4**: A refusal stops one source and not the job.
  - _Verify (unit):_ a 403 and a 404 each leave the source noted as not read with its status; another source is read; the job succeeds.
- [ ] **AC5**: A bad member's name asks nothing.
  - _Verify (api):_ a name with a slash or a dot is refused with 400 and stores nothing; the handler's test has no client to call.
- [ ] **AC6**: Each file of the export is read, and any other refused.
  - _Verify (api):_ the three files each store their items; an IMDb file sent as Letterboxd's is refused with its sentence.
- [ ] **AC7**: Names are resolved as the curator's are.
  - _Verify (unit):_ with a recorded TMDB: a film of the same name and year is matched; one two years off is not; `resolveTitle` is unchanged (`git diff` shows no edit to it).
- [ ] **AC8**: Stars become the right answers, and the later answer wins.
  - _Verify (unit):_ each row of step 4; a diary entry of today replaces an answer of last week, and an older one does not.
- [ ] **AC9**: The same film from the feed and a file is marked once.
  - _Verify (db):_ one mark, one answer; removing the file's source leaves the feed's.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
