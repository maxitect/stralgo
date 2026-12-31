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

After T143 the database can hold two households. This ticket makes the addon and the jobs serve them. It ends with a second household that works, made by a command. The pages to invite one are T145.

**T142 decides.** Where it differs from this ticket, it counts.

## Scope

**In**

- An addon address for each household, with a token of its own.
- The jobs for each household, and those of the catalogue once.
- `pnpm job household add` for the operator: a name, its viewers, region, language and time zone.
- What each household costs, and its limit.

**Out**

- Invites and pages: T145.
- The host's scripts for Claude Code (`curator/host/`): a second household uses the API, or has those features off, until a ticket says otherwise.

## How it is built

1. **The token.** `ADDON_TOKEN` opens the rows of one household today. Each household gets one, stored so that a dump does not give it away, and shown to its admin to install the addon. The first household keeps the token of the environment, so that no addon has to be installed again. A wrong token and that of a household that was removed answer alike. No log holds a token (§10.5).
2. **The manifest** has the household's names of rows and its viewers. Two households on one Stremio account is no case to support.
3. **Players' events and impressions** go to the household of the token.
4. **The jobs.**
   - Once for the instance: `ratings`, `imdb-genres`, `wiki-genres`, `enrich`, `embed`, `categories`, `backup`.
   - For each household: `sync`, `rebuild`, `outside`, `attribute`, `mark-watched`, `curator`, `dossier-refresh`, `push`, `experiments`.
   - `expand` grows one catalogue from what every household watches.
   - A household's jobs run at its times in its time zone. The scheduler has one queue: a failure or a slow run of one household never stops the other's, and `job_runs` says whose it was.
   - `STREMIO_AUTH_KEY` belongs to the first household alone.
5. **The catalogue is shared, so it can tell.** A title that only one household brought in is a hint of what it watches. Nothing on a page says where a title came from, or that somebody else added it.
6. **Money**: each paid call is booked to a household, or to the instance for shared work, under the limits of T142.
7. **Room**: measure time and peak memory of `rebuild` for two households one after the other, within the limits of §10.6.

## Acceptance criteria

- [ ] **AC1**: Two households, two sets of rows.
  - _Verify (api):_ with made-up households, each token gives its own manifest and rows, and neither gives anything of the other. A wrong token gives 404.
- [ ] **AC2**: What one does never reaches the other.
  - _Verify (db):_ a watch, an answer, a _never_, a title in the household's own row and a rebuild of one leave the other's rows and tables as they were.
- [ ] **AC3**: A failure stays at home.
  - _Verify (unit):_ a refused Stremio key and a job that throws in one: the other's chain runs to its end.
- [ ] **AC4**: Shared work is done once.
  - _Verify (db):_ a title both households have is enriched, embedded and judged once.
- [ ] **AC5**: The first household notices nothing.
  - _Verify (api, db):_ the same address, manifest and rows as before.
- [ ] **AC6**: It is within its limits.
  - _Verify (cli):_ time and memory as in step 7; a household at its limit in dollars makes no paid call, and the other still does.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
