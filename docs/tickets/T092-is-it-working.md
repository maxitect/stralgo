---
id: T092
title: "Is it working? Jobs, the Stremio connection and backups, in the app"
type: feat
milestone: M6
epic: E10
depends_on: [T063]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.1", "SPEC §8.3", "SPEC §10.4", "SPEC §10.5", "SPEC §10.6"]
skills: [zod4]
---

# T092: Is it working? Jobs, the Stremio connection and backups, in the app

## Context

Whether the jobs ran is read from `/health` or the logs, on the server. If the Stremio key ends, as a sign-out on another device can do, `sync` fails and the household only notices that nothing new is seen. The maintainer wants this in the app (26 December 2026).

## Scope

**In**

- A page for the admin under _More_:
  - **Jobs**: each one with what it does in plain words, when it last ran, how that ended, when it is due, and _Run again_ for one that failed.
  - **Stremio**: when the library was last read, and a warning when the key no longer works, with a link to _Reconnect_ (T095), or the steps to renew it while that is not built.
  - **Backups**: when the last one was made and its size, _Back up now_, and a download.
- A line on the admin's home page while a job has failed at its last run, or Stremio cannot be read.
- `docs/SPEC.md`: the sections above.

**Out**

- Connecting Stremio (T095), restoring a backup, `/health` and its monitors, and the notification centre (T086).

## Notes

- `job_runs` and `category_runs` hold the outcomes, and `src/db/job-requests.ts` runs a job that a page asked for. Store no second copy.
- **Paid jobs** (curator, dossier refresh, categories) have no plain _Run again_. They keep their limits and once-only rules, and the page says what a run may cost and asks.
- A refused key and an unreachable Stremio are two things: only the first asks the admin to act. Find out what the API answers to an ended key.
- Error texts can hold personal data or parts of an address. Show a plain sentence for the known causes, and for the rest that the log has more. Never a key.
- **A backup holds the whole household**: histories, answers, accounts with their password hashes, and sessions. Its download asks for the password again, is for the admin alone, is never cached, and the page says to keep the file safe. If the library for accounts gives no sound way to ask again, leave the download out and say so.
- The backup job writes to a directory that the app's container may not see. Check it before promising a download.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at the page on a phone.

## Acceptance criteria

- [ ] **AC1**: A failure is seen.
  - _Verify (browser):_ with a failed `ratings`, the home page says so to the admin and to nobody else, _Run again_ runs it, and the line goes when it succeeds.
- [ ] **AC2**: An ended key is told from an outage.
  - _Verify (unit):_ with stand-ins for both, only the first asks for a new key.
- [ ] **AC3**: Nothing is paid by accident.
  - _Verify (unit):_ no paid job starts without the question, nor against its limits.
- [ ] **AC4**: A backup stays private.
  - _Verify (api):_ no session, a member's session and a wrong password are refused, and the reply to the right one says `no-store`. _Verify (cli):_ the file restores into an empty database.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
