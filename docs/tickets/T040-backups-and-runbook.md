---
id: T040
title: Backups, restore drill and the runbook
type: feat
milestone: M5
epic: E9
depends_on: [T013]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.4", "SPEC §10.5", "SPEC §10.6", "SPEC §8.1"]
skills: []
---

# T040: Backups, restore drill and the runbook

## Context

The database is an instance's only state (`SPEC §10.6`). Its labels, snapshots and impressions cannot be recreated. This ticket adds the weekly `pg_dump` as a scheduled job, rehearses one restore locally, and writes the routine procedures into `deploy/README.md` for every household.

## Scope

**In**

- A `backup` job in the scheduler's table (T013), weekly. It runs `pg_dump` against `db`, writes `stralgo-<date>.sql.gz` with mode 600 into the mounted backup directory, checks that the dump ends with "dump complete", and only then prunes to the 8 newest files. The rows of `title_embeddings` are left out (`--exclude-table-data`), its definition stays. A second run while one is in progress exits without writing.
- `deploy/compose.yaml`: the backup directory mounted into `scheduler`, with a default that works on any Docker host. A household moves it with `deploy/local/compose.override.yaml`.
- The `pg_dump` client in the image, matching the server's major version.
- `SPEC §10.4` gains the `backup` row with its schedule.
- One local restore rehearsal: load a dump of a copy of the development data into a scratch database. Compare row counts for every table that exists at the time, and check the `vector` extension.
- A runbook in `deploy/README.md`, generic, with exact commands for: update (`deploy/update.sh`); restart; rotate `ADDON_TOKEN` and reinstall the addon on the account; refresh `STREMIO_AUTH_KEY` (the procedure T003 recorded); restore from a weekly dump, followed by `embed` (once it exists) and `rebuild`.
- `.private/infra/` records what is specific to the production host: where the backup directory sits, the dump size, and how the dump relates to the host's own backups.

**Out**

- A restore drill on the production host. The host's own backups cover disasters; the weekly dump restores this database alone and reaches further back.
- Host-level and off-site backups: each household's own concern. Job monitors. Application code beyond the job: none is expected.

## Notes

- Choose a Sunday slot after the curator chain (06:30, `SPEC §10.4`) normally ends. The trial runs took about a minute each (D7).
- A dump holds the watch history. It stays in the mounted directory and is never committed. The runbook tells a household to treat the directory as private.
- The directory is a fixed path inside the container, overridable by a variable so the local test can use a scratch folder.
- Vectors can be recreated from the catalogue for about $1, and they would make up more than 90% of the dump.
- The `db` container is sized at 1 GB (`SPEC §10.6`). Restore with a single job.
- One chain runs at a time, so on the first start the backup waits behind every chain queued before it, the long first catalogue fetch included.
- The token rotation is written down and not rehearsed: rehearsing it breaks the install on every device.
- After a rotation the old URL returns `404` (`SPEC §8.1`). The new manifest URL contains the token and is never pasted into a chat, a log or a document.
- The runbook names no host, path or tool of the maintainer's. Placeholders such as `<your-host>` stand in.
- The orchestrator deploys with `deploy/update.sh` after approval, stating each command first.

## Human steps

1. Approve the deploy, then run the check of AC1 that the orchestrator states.
2. Read the runbook. For the token rotation and the Stremio key refresh, confirm you could carry out each step with what you have, and report any unclear step.

## Acceptance criteria

- [ ] **AC1**: The scheduler's own first run leaves one complete dump on the production host.
  - _Verify (host):_ after the deploy, once the chains queued before it have finished: the latest `backup` row in `job_runs` is `succeeded`; the backup directory holds one dump with mode 600; `zcat <file> | tail -n 8` contains "dump complete" (pg_dump 19 writes an `\unrestrict` line after the marker). The report gives the file's size and no path.
- [ ] **AC2**: The job is scheduled weekly, keeps 8 dumps and never prunes after a bad dump.
  - _Verify (unit):_ the schedule test lists `backup` once a week in the configured timezone. _Verify (cli):_ against the local database, with the backup directory overridden to a scratch folder holding 9 dummy dumps, the job leaves 8 files and the oldest is gone. With an unreachable database it exits non-zero and all files remain.
- [ ] **AC3**: A local rehearsal restores a dump faithfully and cleans up.
  - _Verify (cli):_ against a copy of the development data, the row counts of every table are equal between the source and the restored database; `select extname from pg_extension where extname = 'vector'` returns one row in the restored one; the runbook's restore commands run as written.
- [ ] **AC4**: The runbook is complete, generic and usable.
  - _Verify (code):_ `deploy/README.md` has the five procedures, each with its commands, and no hostname, address or home-directory path. `.private/infra/` holds the dump's size and where it sits. _Verify (human):_ the user confirms step 2 with no open question.
- [ ] **AC5**: No dump and no secret is tracked.
  - _Verify (code):_ `git status --short` shows no `.sql` or `.sql.gz` file; `git grep -n -E "[0-9a-f]{64}" -- deploy/` returns nothing.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
