---
id: T119
title: "CI for the essentials, and tests that take a minute or two"
type: chore
milestone: M6
epic: E1
depends_on: [T002]
serial: []
migrations: false
own_db: true
requires_human: false
spec: []
skills: []
---

# T119: CI for the essentials, and tests that take a minute or two

## Context

A run of CI takes 10 to 13 minutes, and each ticket waits for two or three of them. On 28 December 2026 one took 706 of its 770 seconds for `pnpm test`, 19 for the types and 6 for lint. The same tests run on the developer's machine before every push (`gates.sh`). The maintainer has settled this for another project: CI runs types and lint by default, everything else behind a label, and the suites run locally.

## Scope

**In**

- **CI in two tiers.** On every pull request and push to `main`: install, types, lint and build. With the label `full-ci`, and on a run started by hand: the migrations and the whole suite as well.
- **An audit first**: what each step of CI and of the local gates finds, what it costs, what runs twice, and what no longer finds anything. Its table goes into the report, and what follows is built from it.
- **CI finds out what a change needs**, from the files it touches, by a small script that the local gates read as well:
  - documents alone: nothing but a quick look that they are only documents;
  - code: types, lint and build, each only where its files changed (the server, the front end);
  - with the label, the tests that the change can reach (`vitest --changed`), and all of them where it touches the dependencies, the workflow, the test helpers, the migrations or the configuration, or where the run was started by hand.
- **When in doubt it runs more**: a label, a list or a base that cannot be read means the full tier.
- **One check to read**, named `ci`, that is green only when all that had to run has passed. What was left out reports as passed, so that nothing waits for ever.
- A new push to a pull request cancels the run before it. A push to `main` cancels none.
- **The local gates run everything**, always, so that a run of CI without the label leaves nothing untested. They catch what CI caught as well: `pnpm test` gives the same result with and without a `config.json` and an `.env`. T089 passed on a machine that had both and failed in CI, which was a real fault.
- **The suite itself gets faster**, without a test less: see the notes.
- `CLAUDE.md`, _Commands_, and `docs/tickets/INSTRUCTIONS.md` §2.2: what runs where, and when to set the label.

**Out**

- Removing or weakening a test, tests of the front end in a browser, and any change under `src/` but for the helpers of the tests.

## Notes

- **Why it is slow**: `vitest.config.ts` sets `fileParallelism: false`, since all test files share one database. 77 of the 135 files use it. And `useTestDb` (`src/db/test-db.ts`) truncates every table before each test, on a server that waits for the disk (`fsync` and `synchronous_commit` are on).
- Three things to try, each measured alone:
  1. **A database for each worker** (`VITEST_POOL_ID` in the name), made from a migrated template, so that files run side by side. The guard that refuses to touch any database but a test one must hold for the new names, and `stralgo_test` keeps its meaning.
  2. **Empty only the tables that hold rows**, or run each test in a transaction where nothing speaks against it.
  3. **No waiting for the disk** in the connections of the tests: `synchronous_commit = off` for the session needs no change of the server, which other projects' work may share.
- Tests with a clock, a port, an advisory lock or a job queue may depend on running alone. Find them by running the suite ten times in random order, and mark those few as serial.
- The machine has 10 cores and is used for other work, and `gates.sh` runs one at a time. Take half the cores at most.
- The orchestrator's `merge.sh` waits for the checks of a pull request and reads a check named `ci`: keep that name for the essentials. Read the script first; it lies outside this repository and is not changed here.
- **Which tickets need the label?** Say it in `INSTRUCTIONS.md`: those that change the start of the app, the configuration, the environment, `Dockerfile`, `deploy/` or the workflow itself. The orchestrator sets it.
- A pull request from somebody else has had no local gates: for a fork, or an author who is not a member, the full tier runs without a label.
- Tests that read the source tree, or files that are no import (`fixtures/`, `config.example.json`, `deploy/`, SQL), are never picked by `--changed`: list them, and run them whenever anything runs.
- Gate by job and not by a `paths:` filter on the workflow: a job that was left out reports success, a workflow that was left out reports nothing.
- A push to `main` is a squash of what was tested: decide by the audit whether it needs more than the essentials. A nightly full run costs nobody any time and finds what the picking missed: weigh it.
- For how it was done elsewhere, see the workflows that the orchestrator names in the brief.

## Acceptance criteria

- [ ] **AC1**: CI is quick.
  - _Verify (cli):_ on this ticket's own pull request, the essentials take under two minutes, and the full tier, by the label, passes.
- [ ] **AC2**: It picks rightly.
  - _Verify (unit):_ the script, for a change of documents alone, of one module, of a migration, of a fixture, of the lockfile, of the workflow, and with a base that cannot be read. _Verify (cli):_ of the last 20 merged pull requests, what it would have run and for how long, and that the fault of T089 would have been caught with the label.
- [ ] **AC3**: The suite is quick.
  - _Verify (cli):_ `pnpm test` on the developer's machine before and after, three runs each: a third of the time or less, with the same number of tests. The effect of each of the three measures.
- [ ] **AC4**: It is steady.
  - _Verify (cli):_ ten runs in random order pass.
- [ ] **AC5**: Nothing slips through.
  - _Verify (cli):_ with `config.json` and `.env` in place, moved aside, and filled with stand-in values, the result is the same. The fault of T089, put back for a trial, fails the local gates.
- [ ] **AC6**: The guard holds.
  - _Verify (unit):_ no test touches a database whose name is not that of a test database, for any number of workers.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
