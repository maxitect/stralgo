---
id: T130
title: "Watched and rated elsewhere: sources, and the first file"
type: feat
milestone: M6
epic: E10
depends_on: [T115, T123, T124]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §2.2", "SPEC §4.4", "SPEC §4.5", "SPEC §5.1", "SPEC §5.3", "SPEC §6.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T130: Watched and rated elsewhere: sources, and the first file

## Context

A viewer watches on other services and may rate on other sites. stralgo learns of it only when somebody ticks _Seen elsewhere_ by hand. This ticket lays the ground for bringing that in: what a source is, how what it says becomes marks and answers, how a person takes it back, and a page to manage it. It reads one kind of file, the export of IMDb ratings, because that file carries ids and so proves the whole path without the hard part of matching names. T131 (Trakt, the live connection), T132 (Netflix's file) and T133 (Letterboxd) each add a kind of source and nothing to the ground.

**Read `docs/research/outside-services.md` first, all of it.** Section 4 holds the decisions this ticket builds. Do not revisit them: if one cannot be built as written, stop and report.

## Scope

**In**

- The tables below, with their constraints and tests.
- `src/sources/imdb-ratings-file.ts`: the parser of the file.
- `src/db/outside.ts`, `src/jobs/outside.ts`: storing, matching, applying, removing. The job `outside`, daily in the chain before `rebuild` and on request.
- `src/api/outside.ts`, `src/api/schema/outside.ts`, `web/src/pages/outside.tsx`: the page _Other services_, linked from _More_.
- Rules in `src/auth/access.ts` with their lines in `src/auth/access.test.ts`.
- What stralgo sends to Stremio leaves out what a source brought.
- `docs/SPEC.md`: §2.2 (the Trakt line), a new part of §4.4 or its own section for outside sources, §8.3 (the page), §10.3 (tables, and each denormalised column with its guard), §10.4 (the job), §11.

**Out**

- Trakt (T131), Netflix's file (T132), Letterboxd (T133). The kinds are in the enum already so that those tickets need no change to it.
- Reading more from plays than "seen": a series dropped early, a rewatch.
- A source for several viewers at once. A question to the viewer about a doubtful match.
- Sending anything a source brought to Stremio.

## How it is built

### 1. The model

| Table | Columns | Says |
|---|---|---|
| `outside_sources` | `id`, `kind` (enum `outside_kind`: `imdb_file`, `netflix_file`, `letterboxd_file`, `letterboxd_feed`, `trakt`), `viewer_id` → `viewers`, `name` (what the page shows: a file's name, an account's), `ratings` (boolean, default true: whether its ratings are taken), `added_at`, `added_by` (the account, as `given_by` elsewhere), `read_at` (when its items were last read from the file or the service, null before) | One account or one file, of one viewer |
| `outside_items` | `id`, `source_id` → sources (cascade), `name`, `year` (null), `type` (`title_type`, null), `imdb_id` (null), `tmdb_id` (null), `title_id` → `titles` (null), `outcome` (enum: `waiting`, `matched`, `unmatched`) | One title as the source names it. Unique on the source and whichever of id or name, year and type it has |
| `outside_plays` | `item_id` → items (cascade), `season` (null), `episode` (null), `watched_at` | One play. Unique on all four, nulls not distinct |
| `outside_ratings` | `item_id` → items (cascade), primary key; `rating` (1 to 10, checked), `rated_at`, `applied_at` (null) | The rating as the source has it. `applied_at` is the `updated_at` it was written with as an answer |
| `outside_marks` | `item_id` → items (cascade), primary key; `applied_at` | That the mark was written once |
| `external_watches` | new column `outside_source_id` → sources (cascade, null) | Which source wrote the mark. Null for a person's |

- `matched` if and only if `title_id` is set: a check.
- `season` and `episode` are both null or both set: a check.
- A mark with `outside_source_id` has `from_dismiss` false: a check.
- Deleting a source deletes its items, plays, ratings, the record of its marks, and by the cascade the marks it still owns.
- Generate with `pnpm db:generate`. Each check and cascade has a test that valid rows pass and the misuse fails (`.claude/rules/database.md`).

### 2. From a file to items (the page's part)

`POST /api/outside/:viewer/file`, a form with one file and its kind.

- The route's own limit on the body: 2 MB, a constant beside `MAX_BODY` in `src/auth/limits.ts`. At most 20,000 lines. Over either: 413 or 400, and nothing is stored.
- The parser (`src/sources/imdb-ratings-file.ts`) is a Zod schema over the parsed rows and returns parsed values: the columns `Const` (`tt` and digits), `Your Rating` (1 to 10), `Date Rated` (`YYYY-MM-DD`), `Title`, `Title Type`, `Year`. Other columns are ignored. A file without the first three columns is refused whole, with a sentence that names the missing column and no line of the file. Rows of a `Title Type` that is neither a film nor a series (an episode, a game, a short) are left out and counted.
- Write a small reader of CSV in the parser's module or find one already in the repository (`opinions:import` reads one): quoted fields, doubled quotes, commas inside quotes, a byte order mark, both line endings. No new dependency for this.
- In one transaction: the source, its items (`waiting`), their ratings. Then `requestJob` for `outside` (`src/db/job-requests.ts`), in the queue the page jobs use.
- **The handler calls no other service and matches nothing.**
- The same file uploaded again for the same viewer makes a second source. The page says how many of its titles another source of that viewer already holds; nothing else is special about it.

### 3. The job `outside`

In this order, for every source. Idempotent: a second run with nothing new writes nothing.

1. **Match** each `waiting` item:
   - With an `imdb_id` that `titles` holds: matched.
   - With an `imdb_id` it does not hold: find it at TMDB (`findByImdbId`, `src/sources/tmdb.ts`) and add the title as `storeTitle` in `src/jobs/lookup.ts` adds one a viewer picked, through `limitedClient`, with a new `title_source` value `outside`. Not found at TMDB, or neither a film nor a series: `unmatched`.
   - Items with only a `tmdb_id` or only a name are for T131 to T133: leave a clear place for them, and mark them `unmatched` here.
   - An error of TMDB leaves the item `waiting` for the next run and does not fail the others.
   - New titles are embedded by the daily chain. Until then a mark on one says nothing to the profile, as for any title without a vector.
2. **Apply marks.** For each matched item with no row in `outside_marks`: if it counts as seen, write the mark and the row. Seen is: for a film, a play; for a series, plays of at least `outside_series_min_episodes = 3` different episodes (in `src/engine/params.ts`, listed in the spec). The mark is `external_watches` for the source's viewer, `created_at` the latest of those plays, `outside_source_id` the source, written with `onConflictDoNothing`: a mark that is already there, a person's or another source's, stays as it is. The row in `outside_marks` is written either way.
   - A later play of an item whose mark this source still owns moves `created_at` to it.
   - **A mark is never written twice.** If the viewer took it back, the row in `outside_marks` is why it does not return.
   - (The IMDb file has no plays, so it writes no marks. The rule is built and tested here with rows made by hand, for T131 to T133.)
3. **Apply ratings**, for sources with `ratings` true. For each matched item whose rating has `applied_at` null, or `rated_at` later than `applied_at`: write the answer with `loadOpinion` (`src/db/opinions.ts`), `created_at`, `updated_at` and `confirmed_at` all `rated_at`, `given_by` null. Then set `applied_at` to `rated_at`, **whether or not `loadOpinion` wrote**: a later answer of the viewer's own stands, and this rating is not tried again until it changes at the source.
   - The answer: 9 and 10 `loved`, 7 and 8 `liked`, 5 and 6 `fine`, 1 to 4 `disliked`. One function, in `src/db/outside.ts` or beside it, with the table in the spec. Never `favourite`.
4. If anything was written, `rebuildAfterAnswers` (`src/db/job-requests.ts`).

### 4. Removing a source

`POST /api/outside/:viewer/sources/:id/remove`, in one transaction:

1. Delete the viewer's answers that this source wrote and nobody has changed: those where `title_opinions.updated_at` equals the rating's `applied_at` for a matched item of this source, and no other source of the viewer holds a rating for the title with the same `applied_at`.
2. Delete the source. The cascade takes the rest, the marks it owns among it.
3. `rebuildAfterAnswers`.

### 5. A person's word goes first

- _I didn't watch this_ (T123, `src/db/who.ts`) deletes marks where `from_dismiss` is false. A source's mark is such a mark: check that it goes, and add the test. It does not come back (step 3.2).
- The Label page's saving of marks (`src/db/labels.ts`) deletes and rewrites marks where `from_dismiss` is false. A mark a person saves there is theirs: it must end with `outside_source_id` null. Read the function and make it so.
- The Dismiss page's list of recent actions (`src/db/dismissals.ts`) reads marks with `from_dismiss` true only: a source's marks are not in it. Add the test.

### 6. Nothing goes on to Stremio

- `src/db/stremio-replacement.ts` reads `external_watches` to decide what to mark as watched in Stremio. It leaves out a mark with `outside_source_id` set.
- The likes sent to Stremio (`src/db/stremio-likes.ts`, `src/jobs/send-likes.ts`) leave out an answer that a source wrote and nobody has changed: the same test as step 4.1.
- A test for each: with a source's mark and answer present, the job plans to send nothing for them; a person's mark and answer on other titles are still sent.

### 7. The page

`/outside/:viewer`, linked from _More_, in `UNDER_MORE`. A member sees and changes their own; the admin anyone's (the `viewer` rule of `src/auth/access.ts`).

- A list of the viewer's sources: kind, name, when added, when last read, and counts: titles matched, not matched, waiting; marks written; ratings taken.
- For each, _Remove_, with a sentence saying what goes: its marks, and its ratings where the viewer has not changed them since.
- The titles not matched, by name, for the viewer to see. Nothing to do with them yet.
- _Add a file_: the kinds this ticket reads (IMDb ratings), each with two lines on where to get the file, and the switch _Take its ratings too_.
- While items wait, the page says so and reads again, as the pages that wait for `lookup` do.
- With one viewer and with two.

## Notes

- A file is a viewing history. Tests and fixtures use invented titles and the viewers Alex and Sam. A real file never enters the repository: it stays under `.private/` in the main checkout.
- The file's name may hold a person's name. It is stored, shown to that viewer and the admin, and logged nowhere.
- No line of a file is logged or put in an error.
- `title_opinions` and `external_watches` are not append-only (CLAUDE.md lists what is).
- The migration adds tables and one nullable column: the version that still serves ignores them.
- Look up Hono's handling of an uploaded file and Drizzle's syntax for "nulls not distinct" before writing either (Context7).

## Acceptance criteria

- [ ] **AC1**: The model holds its rules.
  - _Verify (unit):_ a test for each check and cascade: valid rows pass; `matched` without a title, a season without an episode, a source's mark with `from_dismiss`, and a rating of 11 fail; deleting a source leaves none of its rows and none of its marks.
- [ ] **AC2**: A file becomes items, and nothing else, in the handler.
  - _Verify (api):_ a synthetic IMDb file of Alex returns 200 and stores one source, its items as `waiting` and their ratings; the handler's test has no TMDB client to call.
- [ ] **AC3**: A bad file stores nothing.
  - _Verify (api):_ a file without `Const`, one over the size, one over the lines: each refused with its sentence, and no row is written; a good file still passes.
- [ ] **AC4**: The job matches, adds and applies.
  - _Verify (db):_ after `pnpm job outside` with a recorded TMDB: an item whose title the catalogue holds is matched; one it does not hold is added with source `outside`; one TMDB does not know is `unmatched`; each rating is an answer of Alex with the date it was given.
- [ ] **AC5**: The job is idempotent.
  - _Verify (db):_ the row counts of the six tables and of `title_opinions` before, between and after two runs.
- [ ] **AC6**: The later answer wins, both ways.
  - _Verify (unit):_ a rating older than Alex's own answer changes nothing and is not tried again; a rating newer than it replaces it; a rating changed at the source after it was applied is applied again.
- [ ] **AC7**: What a person takes back stays back.
  - _Verify (unit):_ a mark taken back by _I didn't watch this_ is not written again by the next run; an answer the viewer deleted is not written again.
- [ ] **AC8**: A series is seen by three episodes, a film by one play.
  - _Verify (unit):_ two episodes write no mark, three write one dated by the latest; a later play moves the date while the source owns the mark and not after a person saved it.
- [ ] **AC9**: Removing a source removes what it brought and nothing else.
  - _Verify (db):_ after _Remove_: its marks and untouched answers are gone; an answer the viewer changed since, a person's mark, and another source's rows remain.
- [ ] **AC10**: Nothing a source brought goes to Stremio.
  - _Verify (unit):_ the two tests of step 6.
- [ ] **AC11**: Only the viewer and the admin reach the page and its routes.
  - _Verify (unit):_ the lines of `src/auth/access.test.ts`: Sam gets 404 on Alex's, a signed-out caller too.
- [ ] **AC12**: The page works with one viewer and with two.
  - _Verify (api):_ the list, the counts and the unmatched names for a viewer after a run, with each configuration.
- [ ] **AC13**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
