---
id: T040
title: Backups, restore drill and the runbook
type: feat
milestone: M5
epic: E9
depends_on: [T013]
serial: [host, schedule, deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.4", "SPEC §10.5", "SPEC §10.6", "SPEC §8.1"]
skills: []
---

# T040: Backups, restore drill and the runbook

## Context

The database is an instance's only state (`SPEC §10.6`). Its labels, snapshots and impressions cannot be recreated. This ticket adds the weekly `pg_dump` as a scheduled job, rehearses one restore on the maintainer's production instance, and writes the routine procedures into `deploy/README.md` for every household.

## Scope

**In**

- A `backup` job in the scheduler's table (T013), weekly. It runs `pg_dump` against `db`, writes `stralgo-<date>.sql.gz` with mode 600 into the mounted backup directory, checks that the dump ends with "dump complete", and only then prunes to the 8 newest files. A second run while one is in progress exits without writing.
- `deploy/compose.yaml`: the backup directory mounted into `scheduler`, with a default that works on any Docker host. A household moves it with `deploy/local/compose.override.yaml`.
- The `pg_dump` client in the image, matching the server's major version.
- `SPEC §10.4` gains the `backup` row with its schedule.
- One restore drill on the production host: load the newest dump into a scratch database, `stralgo_restore_drill`, in the `db` container. Compare row counts with production for `titles`, `title_embeddings`, `library_snapshots`, `title_audiences`, `impressions` and `taste_dossiers`. Check the `vector` extension and run one nearest-neighbour query. Drop the scratch database.
- A runbook in `deploy/README.md`, generic, with exact commands for: update (`deploy/update.sh`); restart; rotate `ADDON_TOKEN` and reinstall the addon on the account; refresh `STREMIO_AUTH_KEY` (the procedure T003 recorded); restore from a weekly dump.
- `.private/infra/` records what is specific to the production host: where the backup directory sits, the dump size, the drill's date and duration, and how the dump relates to the host's own backups.

**Out**

- Host-level and off-site backups: each household's own concern. Job monitors (T039). Application code beyond the job: none is expected.

## Notes

- Choose a Sunday slot after the curator chain normally ends (T035 recorded its duration).
- A dump holds the watch history. It stays in the mounted directory and is never committed. The runbook tells a household to treat the directory as private.
- The directory is a fixed path inside the container, overridable by a variable so the local test can use a scratch folder.
- Check free disk on the production host before the drill. The scratch restore doubles the database's footprint for a few minutes.
- The `db` container is sized at 1 GB (`SPEC §10.6`). Restore with a single job.
- If T039 has merged, `backup` gets its own `MONITOR_URL_BACKUP` here, in the same pattern. Otherwise list that as a follow-up in the report.
- The token rotation is written down and not rehearsed: rehearsing it breaks the install on every device.
- After a rotation the old URL returns `404` (`SPEC §8.1`). The new manifest URL contains the token and is never pasted into a chat, a log or a document.
- The runbook names no host, path or tool of the maintainer's. Placeholders such as `<your-host>` stand in.
- The orchestrator deploys with `deploy/update.sh` and runs the drill on the production host after approval, stating each command first.

## Human steps

1. Approve the deploy and the commands the orchestrator states: the first manual backup and the drill.
2. Read the runbook. For the token rotation and the Stremio key refresh, confirm you could carry out each step with what you have, and report any unclear step.
3. If T039 is done, create a push monitor for the backup in your own tool and add its URL to the instance's `.env` on the production host.

## Acceptance criteria

- [ ] **AC1**: A backup runs on the production host and is complete.
  - _Verify (host):_ one manual run of `job backup` in the `scheduler` service exits 0; the backup directory holds one file with mode 600; `zcat <file> | tail -n 3` contains "dump complete"; `job_runs` has a successful `backup` row. The report gives the file's size and no path.
- [ ] **AC2**: The job is scheduled weekly, keeps 8 dumps and never prunes after a bad dump.
  - _Verify (unit):_ the schedule test lists `backup` once a week in the configured timezone. _Verify (cli):_ against the local database, with the backup directory overridden to a scratch folder holding 9 dummy dumps, the job leaves 8 files and the oldest is gone. With an unreachable database it exits non-zero and all files remain.
- [ ] **AC3**: The drill restored production faithfully and cleaned up.
  - _Verify (host):_ the six row counts are equal between the production and scratch databases; `select extname from pg_extension where extname = 'vector'` returns one row in scratch; the nearest-neighbour query returns rows, reported as a count; afterwards `psql -l` does not list `stralgo_restore_drill`.
- [ ] **AC4**: The runbook is complete, generic and usable.
  - _Verify (code):_ `deploy/README.md` has the five procedures, each with its commands, and no hostname, address or home-directory path. `.private/infra/` holds the drill's date and duration. _Verify (human):_ the user confirms step 2 with no open question.
- [ ] **AC5**: No dump and no secret is tracked.
  - _Verify (code):_ `git status --short` shows no `.sql` or `.sql.gz` file; `git grep -n -E "[0-9a-f]{64}" -- deploy/` returns nothing.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
