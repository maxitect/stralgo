---
id: T143
title: "Households in the database, with one in it"
type: feat
milestone: M7
epic: E11
depends_on: [T142]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.5", "SPEC §10.3", "SPEC §10.8"]
skills: [pg-trigger]
---

# T143: Households in the database, with one in it

## Context

The first step of T142's model, and the one that can go wrong unseen. The database learns what a household is, every existing row goes to the first, and every query says whose it reads. Nothing changes on any page or row.

**T142 decides.** Where it differs from this ticket, it counts.

## Scope

**In**

- A table `households`, and `household_id` on what T142 calls a household's.
- The migration of an existing instance into one household.
- Every read and write of a household's data takes the household.
- A guard that catches a query that forgot it.

**Out**

- A second household in use: T144 and T145.
- Pages, texts, routes, a new role.

## How it is built

1. **The tables that hold one row** (`household_settings`, `stremio_connection`, `stremio_announcement` and others with a check on `id = 1`) are keyed by the household instead. A check of "one admin" (`users_one_admin`) becomes one for each household.
2. **Keys that are unique across the instance** and should be so within a household: a viewer's slug, the ids of rows, `release_regions`, `job_times`, `tvs`, a dismissal "for us".
3. **Composite foreign keys** where a row names both a household and something of one, so that the database refuses a mix.
4. **In code**, the household is a parameter that has no default, from the route or the job down. A function that reads for all of them says so in its name. The engine stays as it is: it is given one household's rows.
5. **What is held in memory** by the process (the question pool is shared, `cached` in `look-again.ts` is by viewer, sign-ins under way, undone answers) is checked one by one.
6. **The guard**: a lint rule, a test over the schema and the queries, or row-level security, as T142 chose.
7. **In steps.** Add the columns and fill them, then make them required, so that the previous version can still run while the new one starts (`.claude/rules/database.md`). Append-only tables have triggers that refuse an update: the migration has to fill the column in another way, and leave the guard in place.

## Acceptance criteria

- [ ] **AC1**: Nothing that is served changes.
  - _Verify (db):_ on a copy of the real database, the rows of `rebuild` before and after the migration are the same, title by title.
- [ ] **AC2**: No row is lost or without a household.
  - _Verify (db):_ counts of every table before and after, and none empty in the new column.
- [ ] **AC3**: The database keeps two households apart.
  - _Verify (unit):_ with a second household made in a test, each composite key refuses a row that mixes the two, and accepts one that does not.
- [ ] **AC4**: No query forgets.
  - _Verify (unit):_ two made-up households with the same titles and different answers: every route and every job, run for one, returns and writes nothing of the other. A query with its condition taken out makes the guard fail.
- [ ] **AC5**: An update needs nobody.
  - _Verify (cli):_ `deploy/update.sh` on an instance of the version before, with data.
- [ ] **AC6**: It works with one viewer and with two.
  - _Verify (unit):_ in each household.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
