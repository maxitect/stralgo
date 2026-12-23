---
id: T039
title: "Job monitoring: push-monitor pings per scheduled job"
type: feat
milestone: M5
epic: E9
depends_on: [T013]
serial: [host, schedule, deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.4", "SPEC §10.5", "SPEC §10.6"]
skills: []
---

# T039: Job monitoring: push-monitor pings per scheduled job

## Context

A scheduled job that fails inside a container is silent, and a silent `sync` failure means stale rows for days. `SPEC §10.6` lets each scheduled job ping a push-style monitor on success, so the monitor goes down when the job stops reporting. No vendor is assumed: Uptime Kuma and Healthchecks are two examples of such a monitor. Alerting is the monitor's concern.

## Scope

**In**

- The job runner requests a job's push URL after that job exits successfully. The runner is the code shared by `job <name>` and the scheduler (T013), so a scheduled run and a manual run behave alike.
- One optional environment variable per job in `SPEC §10.4`: `sync`, `enrich`, `ratings`, `expand`, `embed`, `attribute`, `rebuild`, `curator`. The name follows one pattern, `MONITOR_URL_<JOB>`. An absent variable means no ping and no warning.
- Chained jobs ping their own URL, so a broken link names itself.
- The variables are parsed in `src/env.ts` as optional URLs, with commented placeholder entries in `.env.example`.
- A failed or slow ping is logged without the URL and never fails the job. The request has a short timeout.
- If T035 built the host variant of the curator, its example script pings the `curator` URL after the ingest succeeds.
- `SPEC §10.5` lists the variable pattern. `deploy/README.md` gets a "Monitoring" section: the `/health` endpoint, what a push monitor is, the variables, and a suggested heartbeat per job (one day for the daily jobs, seven days for `curator`, each with some grace).

**Out**

- The HTTP monitor on `/health` (T013). A ping for the weekly dump (T040). Any alert channel: the household configures that in its own monitor.

## Notes

- A push URL contains the monitor's token. Treat it as a secret: `<push-url>` in reports, never in a log line, and never in a committed file.
- An idempotent run that wrote nothing still exits 0 and still pings.
- `expand` runs daily with one source and weekly with the rest (`SPEC §10.4`). It has one URL and a daily heartbeat.
- With `curator.enabled` false there is no curator run, so its variable is ignored.
- The monitor may run on the same host as the instance. When that host is down nothing alerts; say so in the "Monitoring" section and leave the choice to the household.
- The human steps concern the maintainer's production instance only. Which tool, which monitors and how they alert are recorded in `.private/infra/`, never in the repository.
- The orchestrator deploys with `deploy/update.sh` on the production host after approval.

## Human steps

1. In your own monitoring tool, create one push monitor per scheduled job your instance runs. Set a heartbeat of one day for the daily jobs and seven days for `curator`, each with two hours of grace, and attach your usual alert channel.
2. On the production host, add each push URL to the instance's `.env` under the variable name the orchestrator gives. Do not paste a URL into the chat.
3. Approve the deploy.
4. For the failure drill, set one monitor's heartbeat to 60 seconds, wait for the alert, tell the orchestrator, then restore the heartbeat after the recovery message.

## Acceptance criteria

- [ ] **AC1**: A job pings on success only.
  - _Verify (cli):_ with a local listener as `MONITOR_URL_REBUILD`, `pnpm job rebuild` exits 0 and the listener logs one request. With a job forced to fail (an unreachable database), the exit code is non-zero and the listener logs none.
- [ ] **AC2**: No variable means no ping and no error.
  - _Verify (unit):_ the runner test with every `MONITOR_URL_*` unset makes no outbound request and logs no warning; `src/env.ts` accepts an environment without them and rejects a value that is not a URL.
- [ ] **AC3**: A failed ping does not fail the job or leak the URL.
  - _Verify (cli):_ with `MONITOR_URL_REBUILD` pointing at a closed port, `pnpm job rebuild 2> .verification/T039/log.txt` exits 0, the `job_runs` row is successful, and `grep -c "<the URL's path>" .verification/T039/log.txt` prints 0.
- [ ] **AC4**: Every monitor is up after a normal cycle on the production instance.
  - _Verify (host):_ `select job, max(finished_at) from job_runs where outcome = 'success' group by 1` lists each scheduled job with a time inside its schedule. _Verify (human):_ the user confirms the same number of green monitors in their tool.
- [ ] **AC5**: A missed heartbeat alerts, and a ping recovers it.
  - _Verify (human):_ during the drill the user reports the down alert; after the orchestrator runs that job once on the production host, the user reports the recovery message.
- [ ] **AC6**: No push URL and no vendor is committed.
  - _Verify (code):_ `git grep -n -E "MONITOR_URL_[A-Z]+=https?://"` matches only placeholder values in `.env.example`. `git grep -n -i -E "kuma|healthchecks" -- src/ deploy/compose.yaml` returns nothing; the two names appear only as examples in `deploy/README.md`. `.private/infra/` names the maintainer's monitors and holds no push URL.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
