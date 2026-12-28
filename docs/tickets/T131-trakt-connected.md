---
id: T131
title: "Trakt, connected: history and ratings, read again every day"
type: feat
milestone: M6
epic: E10
depends_on: [T130]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §2.2", "SPEC §4.4", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T131: Trakt, connected: history and ratings, read again every day

## Context

No streaming service lets a member's history be read. Trakt does, and its Streaming Scrobbler copies a member's history from Netflix, Prime Video, Apple TV+, Disney+ and others into Trakt every day. So the live connection to those services is a connection to Trakt. This ticket lets a viewer connect their Trakt account, and reads its history and ratings daily into the sources of T130.

**Read `docs/research/outside-services.md` (section 3 above all) and T130 with its code first.**

## Scope

**In**

- `src/sources/trakt.ts`: the client, with Zod schemas.
- `trakt_connections`: the tokens of a connected account, encrypted.
- Routes under `/api/outside/:viewer/trakt` to connect by a code and to disconnect, and their place on the page of T130.
- The job `outside` reads each connected account before it matches.
- `src/env.ts`: `TRAKT_CLIENT_ID`, `TRAKT_CLIENT_SECRET`, both optional. `config.example.json` and the settings only if the existing pattern for a key needs it.
- `docs/SPEC.md`: §2.2, §8.3 (the fourth exception to "jobs write": these routes ask Trakt for a code and read who signed in), §10.3, §10.4, §10.5, §10.8, §11. `CLAUDE.md`: the same exception, in the rule that lists the three. `deploy/README.md`: how a household gets its keys.

**Out**

- Writing anything to Trakt. This reads only.
- Trakt's watchlist, lists, collection, comments, ratings of seasons and episodes.
- Simkl, or any other tracker.
- Anything about Trakt's Streaming Scrobbler itself: the household turns that on at Trakt.

## How it is built

### 1. Before any code

Read Trakt's current documentation (`developer.trakt.tv`, the API reference) and write into the report, with links:

1. How an application is registered today, and what it needs (research §3: a verified GitHub account from 1 January 2027).
2. The host for sign-in today (research §3: `auth.trakt.tv` from 1 February 2027) and the host for the API. Both are constants in the client, with the date of this check beside them.
3. The device flow: the requests, the fields of each reply, the replies while waiting, on refusal and on expiry, and how often one may ask.
4. How long an access token lasts and how it is renewed.
5. The requests for history, for ratings of films and of shows, and for the times of last activity; their paging; the limits on calls.
6. The API use policy: that reading a member's own history for their own recommendations is allowed. If it is not, stop and report.

The research names these from memory and from reports. **The documentation decides, not the research.**

### 2. The client (`src/sources/trakt.ts`)

As every client in `src/sources/`: Zod schemas for each reply, parsed values out, nothing unparsed leaves the module.

- Start a sign-in (a code for the person, a code for the device, where to enter it, how long it holds, how often to ask).
- Ask whether it was entered: waiting, done (tokens), refused, expired.
- Renew tokens.
- Who is signed in (the account's name, for the page).
- History since a time: plays of films, and of episodes with their show, season and number, each with when it was watched and the ids Trakt gives (IMDb, TMDB).
- Ratings of films and of shows: 1 to 10, with when.
- The times of last activity, to skip a read when nothing changed.
- A reply of "too many calls" is waited out as the header says, a few times, then the read ends for today. No token and no code is ever in an error or a log.

### 3. The connection

`trakt_connections`: `source_id` → `outside_sources` (cascade), primary key; the access and the refresh token, each encrypted with `encrypt` of `src/db/encryption.ts` under a use of its own (`'trakt'`), bound to the source's id; `expires_at`; `history_read_to` (the latest `watched_at` read, null before the first).

Routes, on the pattern of `src/api/stremio.ts` (connect, check, cancel, disconnect), for the viewer or the admin:

- `connect`: asks Trakt for a code and answers the code for the person and where to enter it. The device's code stays on the server, in memory as Stremio's does, never in a table, a reply or a log.
- `check`: asks Trakt once. When done: makes the source (kind `trakt`, the account's name) and its connection in one transaction, asks for the job, and answers so.
- `cancel`, and `disconnect`. Disconnecting is T130's _Remove_: what the account brought goes with it.
- Without `TRAKT_CLIENT_ID` the page says that the household has not set Trakt up, and how, and offers nothing to press.
- A viewer has at most one Trakt source: a unique index.

### 4. Reading (the job)

Before the matching of T130, for each connection:

1. Renew the tokens if they end within a day. If renewing is refused, the connection is marked as needing a new sign-in (a column, or `expires_at` in the past: choose one and say so), the page says so, and the job goes on with the others. It does not fail.
2. Ask for the times of last activity. Nothing new since `read_at`: stop here for this account.
3. History since `history_read_to`, every page. Each film or show is an item, with the ids Trakt gives and its name, year and type; each play a row of `outside_plays`, the episode's season and number with it. Writes are `onConflictDoNothing`: reading a day twice writes nothing.
4. Ratings of films and shows, all of them (they are few and can change): upsert `rating` and `rated_at`. A changed one is applied again by T130's rule.
5. Set `read_at` and `history_read_to`.

Then T130's matching gains one case: an item with a `tmdb_id` and no `imdb_id` is resolved with `fetchExternalIds` (`src/sources/tmdb.ts`); a show with no IMDb id of its own follows the rule of SPEC §4.1, as the curator's picks do.

A first read of a long history is many titles to add. The job adds at most `outside_titles_a_run = 500` new titles to the catalogue in a run (in `src/engine/params.ts`) and leaves the rest `waiting`: the page says how many wait, and each daily run takes the next.

## Human steps

All at once, when the implementer hands back:

1. Register an API application at Trakt for this instance (the report says how, as found in step 1). Put its client id and secret in the main checkout's `.env` as `TRAKT_CLIENT_ID` and `TRAKT_CLIENT_SECRET`.
2. On the local instance, open _Other services_ as yourself, connect Trakt, enter the code at Trakt.
3. Say what you saw: the account's name on the page, and after the job the counts of titles, marks and ratings. No title.

## Notes

- Tests use a stand-in for Trakt's replies, built from the documentation, with invented titles: no test calls Trakt. The stand-in covers waiting, done, refused, expired, a renewed token, a refused renewal, two pages of history, and "too many calls".
- A history that Trakt copied from Stremio itself brings titles the library already holds. A mark on a library title changes nothing unless the library says less than _seen_ (SPEC §5.3): no special case is needed. Add the test.
- Trakt's times are UTC.
- The connected account's name is shown to its viewer and the admin only.
- The tokens are in the weekly dump, encrypted, as Stremio's key is (SPEC §10.5).

## After the deploy

Nothing here holds up the build or the merge.

1. Each viewer who has a Trakt account connects it on the production instance. Trakt's Streaming Scrobbler, which needs Trakt's subscription, is turned on at Trakt for the services to be read.

## Acceptance criteria

- [ ] **AC1**: The facts of step 1 are in the report, with links, and the policy allows this use.
  - _Verify (code):_ the report's section; the hosts in the client with the date they were checked.
- [ ] **AC2**: A viewer connects by a code.
  - _Verify (api):_ against the stand-in: `connect` answers a code and an address; `check` answers waiting, then done, and a source and a connection exist; refused and expired each say so and store nothing.
- [ ] **AC3**: No secret leaves.
  - _Verify (unit):_ no reply, log line or error of the routes and the job holds a token, the device's code or the client secret; the stored tokens do not decrypt under another source's id.
- [ ] **AC4**: The job reads history and ratings into the model of T130.
  - _Verify (db):_ after `pnpm job outside` against the stand-in: items with their ids, plays with season and episode, ratings; then marks for films played and for shows with three episodes, and answers by T130's table.
- [ ] **AC5**: Reading again writes nothing, and reads only what is new.
  - _Verify (db):_ row counts before, between and after two runs; with no new activity the stand-in is asked for the last activity alone.
- [ ] **AC6**: A refused renewal stops one account and not the job.
  - _Verify (unit):_ the connection needs a new sign-in, the page's reply says so, another viewer's account is still read.
- [ ] **AC7**: A long history is taken in parts.
  - _Verify (db):_ with 600 unknown titles and the limit at 500: 500 are added, 100 wait, and the next run takes them.
- [ ] **AC8**: Disconnecting removes what the account brought.
  - _Verify (db):_ as T130's AC9, and the connection's row is gone.
- [ ] **AC9**: Without the keys nothing is offered and nothing fails.
  - _Verify (api):_ with `TRAKT_CLIENT_ID` unset the page's reply says Trakt is not set up, `connect` answers 404, and `pnpm job outside` succeeds.
- [ ] **AC10**: Access.
  - _Verify (unit):_ the lines of `src/auth/access.test.ts` for the new routes: the viewer and the admin only.
- [ ] **AC11**: It works against Trakt itself.
  - _Verify (human):_ the maintainer's answer to the human steps, as counts.
- [ ] **AC12**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
