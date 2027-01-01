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

The model is SPEC §10.3 and D83, and the audit with its reasons `docs/research/households.md`. T142 corrected this ticket to match them.

## Scope

**In**

- A table `households`, and `household_id` on every table the audit gives to a household, a viewer or an account, but for `sessions` and `credentials`.
- The migration of an existing instance into one household.
- Every read and write of a household's data takes the household.
- Row-level security, the role it holds for, and the test over the schema.

**Out**

- A second household in use: T144 and T145.
- The system admin, its account and its role in the database: T149. Until then `users.household_id` is never empty.
- Pages, texts, routes.

## How it is built

1. **Look at the schema again first.** The audit is of migration 0080, with T137 to T141 and T146 in it. T147 and whatever came later gets an owner, in the audit too.
2. **`households`**: an id, a name, when it was made. The first is id 1, made by the migration, and a trigger refuses to delete it.
3. **The column** goes in by `ADD COLUMN household_id int NOT NULL DEFAULT 1`. That fills the append-only tables without an `UPDATE`, so their triggers stay as they are and do not fire. Then the default becomes the connection's household, or 1 where none is set, for the version that still serves (`.claude/rules/database.md`).
4. **Keys.** Unique within a household from now on: a viewer's slug, the ids of rows, `release_regions`, `job_times`, `tvs.address`, a dismissal "for us", `title_audiences`, `picked_titles`, `ai_choices`, `learner_choices`, one unfinished learner's test, one admin (`users_one_admin`), and the tables with a check on `id = 1`. **The old keys stay beside the new ones**: the version before needs them for its `ON CONFLICT`. T144 drops them.
5. **Composite foreign keys** between any two tables of a household. `ON DELETE SET NULL`, as on `picked_titles.added_by`, has to name its column, or it would null the household too.
6. **The policy** on each: `household_id = current_setting('stralgo.household')::int`. `sessions` and `credentials` go by `users`. `job_runs` and `job_requests`: the household's own, and those of none; `job_run_counts` go by `job_runs`. `library_items` and `favourite_people` become `security_invoker`: without it a view shows every household's rows (tried, research §4). `households` has a policy on its own `id`.
   - **`instance_settings`**: the language, and the provider, switch and limits of the categories and the times of the shared jobs, are the instance's and stored in the first household's rows, which another household cannot read. Views with the owner's rights over just those columns give them to every household, to read alone. They are the one exception to `security_invoker`, by name in the test over the schema.
7. **The role** `stralgo_app`, with no login. `migrate` makes it where it is missing and grants its rights at each start, since a dump holds none: select, insert, update and delete, and never `TRUNCATE`, which goes past the policies and the append-only triggers (tried, research §4); where the database's user may not make a role, it stops and says what to run. `serve` and `schedule` refuse to start where `row_security_active` is false.
8. **In code**: `householdDb(id)`, a small pool for each household whose connections carry the role and the household, with no default for the id, handed down from the route or the job. `getDb()` has the role and no household. `instanceDb()` goes past the policies, and a lint rule names the files that may import it. Pools of 5, and one connection for a request's writes: count them against PostgreSQL's 100. The engine stays as it is: it is given one household's rows.
9. **What is held in memory** and the advisory locks: the table in research §3, line by line.
10. **`ensureViewers`** deactivates viewers of the first household alone.
11. **Region, release regions and time zone are a household's** (`household_settings`, `release_regions`), each with the one household's values today. Read them through the household wherever they are read, and nowhere as the instance's: the language alone is that, through `instance_settings`. `titles.home_release_date` stays one date a title, worked out for the first household's, until T150.
12. **`category_run_changes`** is worked out without corrections, since it is shared.
13. **Triggers** that look a row up by its title, those of `title_audiences` and `title_audience_viewers`, look within the household. The policies do not hold on the connections that go past them (tried, research §4).

## Acceptance criteria

- [ ] **AC1**: Nothing that is served changes.
  - _Verify (db):_ on a copy of the real database, the rows of `rebuild` before and after the migration are the same, title by title.
- [ ] **AC2**: No row is lost or without a household.
  - _Verify (db):_ counts of every table before and after, and none empty in the new column. A write by the version before, against the migrated database, still succeeds.
- [ ] **AC3**: The database keeps two households apart.
  - _Verify (unit):_ with a second household made in a test, each composite key refuses a row that mixes the two, and accepts one that does not.
- [ ] **AC4**: No query forgets.
  - _Verify (unit):_ two made-up households with different answers: every route and every job, run for one, returns and writes nothing of the other. The old keys and checks still refuse the second one a title of the first, an admin (`users_one_admin`) and a row in the tables of one row (`id = 1`), so the test first drops them in a database of its own, as T144 will everywhere. The two libraries share some titles. A query with no `where` gives its own household's rows, and with no household set it fails. The test over the schema fails for each of these, tried on purpose: a table with no owner, a table without its policy, a reference that leaves out the household, a view that is not `security_invoker` and not on the list. The second household's jobs run with the instance's language.
- [ ] **AC5**: An update needs nobody.
  - _Verify (cli):_ `deploy/update.sh` on an instance of the version before, with data.
- [ ] **AC6**: It works with one viewer and with two.
  - _Verify (unit):_ in each household.
- [ ] **AC8**: The guard is in force where the app runs.
  - _Verify (cli):_ `serve` stops with a message where its role is exempt from the policies. On a database restored from a dump it starts, and the policies hold.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
