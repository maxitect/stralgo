---
id: T144
title: "A second household has its own Stremio, its own rows and its own jobs"
type: feat
milestone: M7
epic: E11
depends_on: [T143]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §2.3", "SPEC §8.1", "SPEC §8.2", "SPEC §10.4", "SPEC §10.5"]
skills: [zod4]
---

# T144: A second household has its own Stremio, its own rows and its own jobs

## Context

After T143 the database can hold two households. This ticket makes the addon and the jobs serve them. It ends with a second household that works, made by a command. The system admin's pages are T149, and those to invite one T145.

The model is SPEC §8.1, §8.3, §10.3 to §10.5 and D83, and its reasons are in `docs/research/households.md`. T142 corrected this ticket to match them.

## Scope

**In**

- An addon address for each household, with a token of its own.
- The jobs for each household, and those of the catalogue once.
- `pnpm job household add`, run on the server, for tests and as a fallback only (households are invited on the system admin's dashboard, T145): a name, its viewers and its time zone, and its admin's user name and password, typed as `admin-password` takes one, so that somebody can sign in and connect Stremio. The region and release regions are stored as the household's own and are those of the first, whose country and language it shares; another region is refused, with T150 named. The language is the instance's (SPEC §10.8).
- The old unique keys, the checks on `id = 1` and the default of 1 that T143 left, dropped before a second household can exist. An instance that takes T143 and this in one update has the old version's writes fail until the new one is up (research §4). That is accepted, and the pull request says so.
- What each household costs, and its limit, set by a command until T149 has the page.

**Out**

- The system admin and its pages: T149. Invitations: T145.
- The host's scripts for Claude Code (`curator/host/`): a second household uses the API, or has those features off.
- A household in another country: T150. Until then a change of region or release regions on _Settings_ is refused while there are several households, with a plain sentence. Names and vectors in another language: no ticket.
- TVs for a second household: the server would call into the home it stands in.

## How it is built

1. **The token.** `ADDON_TOKEN` opens the first household's rows and keeps doing so, so that no addon has to be installed again. Each other household gets one, stored as its SHA-256 alone and shown once; a new one replaces it. A wrong token and that of a household that was removed answer alike. No log holds a token (§10.5): `request-log.ts` knows the one of the environment only.
2. **The manifest** has the household's names of rows and its viewers. Two households on one Stremio account is no case to support.
3. **Players' events and impressions** go to the household of the token.
4. **The Stremio key** of an invited household is bound to its id when encrypted (`boundTo`), so that a row moved to another cannot be read. The first household's stays readable as it is. `STREMIO_AUTH_KEY` and `TRAKT_CLIENT_ID` of the environment belong to the first household alone.
5. **The jobs** (SPEC §10.4, _Several households_).
   - The instance's, once, by the first household's clock: `ratings`, `imdb-genres`, `wiki-genres`, `categories`, the Sunday `expand` and `embed`, `backup`, `prune-lookups`, `backfill`, `learner-check`.
   - Each household's, at its times in its time zone: the daily chain (`sync`, `enrich`, `expand tmdb_related`, `outside`, `embed`), `rebuild`, `mark-watched`, `curator`, `dossier-refresh`, `push`, `experiments`, `learner-test`, `versions`, and what a page or a player's event asks for. `enrich`, `expand` and `embed` read that household's library and skip what is done.
   - `expand people` reads each household's people in turn.
   - One queue. A failure or a slow run of one household never stops the other's chain, and `job_runs` says whose it was. Whether a chain was missed, when it last ran and whether a change of the clock holds it are asked for each household.
   - A household's chains start once its Stremio is connected. Before that none is due, missed or failed.
   - A job run by hand takes `--household`, and is the first's without it.
6. **The catalogue is shared, so it can tell** (research §2). Nothing on a page says where a title came from, or that somebody else added it. Seasons on a title's card are counted only for the household's own library: today they show for any series whose episodes are stored, which are those in somebody's library.
7. **Money**: `household_month_usd = 25` for each invited household, 0 for none, over its curator and dossiers. A run counts at its most (`mostUsd`) before it starts and at its cost once known. The limit is on `households`, which a household's role may read and not change. At the limit it is recorded as left out and not as failed. Categories and vectors are the instance's, under the limits there are.
   - **A title judged once is never judged for a second household.** `title_judgements` has the title alone as its key and `isDue` asks nothing about a household: leave both so. What a new household adds is the titles never judged, about $5 at most, once. A correction stays its household's and asks for no judgement.
8. **TVs**: a check on `tvs` and the routes both keep them to the first household.
9. **`/health`**: the worst last outcome of each job and the oldest latest run, with no count or name. A household without a run yet is left out.
10. **Room**: measure time and peak memory of `rebuild` for two households one after the other, in a container with the limits of §10.6. On a laptop with no limit, two runs in one process peaked at 486 MB.

## Acceptance criteria

- [ ] **AC1**: Two households, two sets of rows.
  - _Verify (api):_ with made-up households, each token gives its own manifest and rows, and neither gives anything of the other. A wrong token gives 404.
- [ ] **AC2**: What one does never reaches the other.
  - _Verify (db):_ a watch, an answer, a _never_, a title in the household's own row and a rebuild of one leave the other's rows and tables as they were, and its next `rebuild` places the same titles where the catalogue gained none. New titles in the shared catalogue may move its rows, on their merits (research §2, point 4).
- [ ] **AC3**: A failure stays at home.
  - _Verify (unit):_ a refused Stremio key and a job that throws in one: the other's chain runs to its end.
- [ ] **AC4**: Shared work is done once.
  - _Verify (db):_ a title both households have is enriched, embedded and judged once, and both hold it in their library, their answers and their own row. A household added to a catalogue that is sorted, with a library of sorted titles alone, makes no request to the categories' model and books nothing.
- [ ] **AC5**: The first household notices nothing.
  - _Verify (api, db):_ the same address, manifest and rows as before.
- [ ] **AC6**: It is within its limits.
  - _Verify (cli):_ time and memory as in step 10; a household at its limit in dollars makes no paid call, and the other still does.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
