---
id: T013
title: "Deployment: compose project, scheduler, update script, production host"
type: build
milestone: M1
epic: E3
depends_on: [T012]
serial: [host, schedule, deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.1", "SPEC §10.4", "SPEC §10.5", "SPEC §10.6", "SPEC §10.8"]
skills: []
---

# T013: Deployment: compose project, scheduler, update script, production host

## Context

Until now everything has run on a laptop. This ticket builds the deployment every household uses: one compose project, with the daily jobs scheduled inside a container (`SPEC §11` D13). It then deploys the maintainer's instance to the production host through a git-ignored overlay.

## Scope

**In**

- `deploy/compose.yaml` per `SPEC §10.6`, with three services and no host-specific setting:
  - `app`: built from the repository, mode `serve`, `restart: unless-stopped`, published on `127.0.0.1:8080`;
  - `scheduler`: the same image, mode `schedule`, `restart: unless-stopped`, no published port;
  - `db`: `pgvector/pgvector:pg19`, a named volume, a healthcheck, attached only to the project's internal network, no published port.
  - `config.json` is mounted read-only into `app` and `scheduler`. Secrets come from the `.env` beside the compose file. Memory limits default to the sizes in `SPEC §10.6`.
- The schedule, in `src/schedule.ts` (the table T001 left empty), run in the configured timezone:
  - 05:30: `sync`, then `enrich`, then `expand` with the `tmdb_related` source, as one chain. A failed job stops its chain and is logged; the scheduler keeps running.
  - 06:15: `rebuild`.
  - One chain runs at a time. On start-up the scheduler runs any chain whose time has passed since its last `job_runs` entry, so a host that was off at 05:30 catches up.
- `deploy/update.sh`: `git pull`, `docker compose build`, `docker compose run --rm app job migrate`, `docker compose up -d`, then a health check that fails the script if `/health` is not `ok` within 60 seconds. It adds `deploy/local/compose.override.yaml` to every compose command when that file exists.
- A `migrate` job that applies pending migrations. It skips `ensureViewers` (T008), because the table may not exist yet.
- `.env.example` completed for everything M1 needs.
- `deploy/README.md`, first version, written for a stranger: requirements, `config.json`, `.env`, first run, putting HTTPS in front (a Cloudflare Tunnel example and a Caddy example, with `example.com` hostnames), the override file and what belongs in it, the schedule, updating, and the failure mode of `SPEC §10.6`.
- The maintainer's production deploy:
  - `deploy/local/compose.override.yaml` on the host, following the conventions in `.private/infra/` (networks, labels, memory limits, removing the published port if the host's ingress does not need it);
  - the production `.env` (mode 600) with a newly generated `ADDON_TOKEN`, and the production `config.json`;
  - an HTTPS ingress rule for the D6 hostname to `app`;
  - an HTTP monitor on `https://<host>/health`;
  - a section for this instance in `.private/infra/`: containers, networks, URL, storage, schedule, update procedure, failure modes.

**Out**

- Push-monitor pings for jobs (T039). The weekly dump and the runbook sections on restore and rotation (T040). Schedule entries for jobs that do not exist yet: each later ticket that adds a scheduled job adds it to `src/schedule.ts`.
- Publishing an image to a registry. Host cron, host timers and init units: the repository contains none.

## Notes

- Choose the scheduling library from current documentation. It must evaluate times in an IANA timezone taken from configuration, daylight saving included.
- Jobs run inside the scheduler process, within its memory size. `docker compose run --rm scheduler job <name>` runs one by hand.
- Nothing committed under `deploy/` names a host, an address, a network that exists on one server, or a token. If the production host needs it and another household would not, it belongs in `deploy/local/`.
- Read `.private/infra/` before proposing commands. The times are those of `SPEC §10.4`. If the server docs show a conflict with them, stop and report; the committed times are never changed for one host.
- The repository may still be private at this point, so the host may need a read-only deploy key to clone it.
- The orchestrator performs the host steps, stating each command first, after the user approves. Evidence shows `<host>` and `<token>`.

## Human steps

1. Approve the deployment and the list of commands the orchestrator presents.
2. Create a read-only deploy key for this repository on GitHub when asked.
3. Add the public hostname in the tunnel's or proxy's dashboard if the orchestrator cannot.
4. Add the HTTP monitor if the monitoring tool needs your login.
5. Write the production `config.json` on the host, and put `STREMIO_AUTH_KEY` and `TMDB_API_KEY` into the production `.env`.

## Acceptance criteria

- [ ] **AC1**: The committed compose file works on a machine with no overlay.
  - _Verify (cli):_ in a fresh clone with no `deploy/local/`, with `config.json` copied from `config.example.json` and `.env` from `.env.example`: `docker compose -f deploy/compose.yaml up -d` brings up `app`, `scheduler` and `db`; `curl -i http://127.0.0.1:8080/health` returns `200`; `docker compose port db 5432` reports no published port.
- [ ] **AC2**: The guide is enough on its own.
  - _Verify (cli):_ on a clean machine or VM, `deploy/README.md` is followed from the first line to a `200` from `/<token>/manifest.json`. The report lists every command typed, and each one appears in the guide.
- [ ] **AC3**: No committed file under `deploy/` contains a hostname, an address or a token.
  - _Verify (code):_ `git ls-files deploy/` lists nothing under `deploy/local/`; `git grep -n -E "[0-9a-f]{64}" -- deploy/` returns nothing; `git grep -n -E "([0-9]{1,3}\.){3}[0-9]{1,3}" -- deploy/ | grep -v "127\.0\.0\.1"` returns nothing; `git grep -n -i -E "https?://" -- deploy/` shows only `example.com`, `127.0.0.1`, `localhost` and documentation links; `git grep -n -F "<host>"`, run with the real hostname over the whole tree, returns nothing.
- [ ] **AC4**: The schedule holds the M1 jobs in the configured timezone, and no host scheduler exists.
  - _Verify (unit):_ `src/schedule.test.ts`: the table holds the 05:30 chain (`sync`, `enrich`, `expand`) and `rebuild` at 06:15; the next run computed for `Europe/London` and for `America/New_York` differ by the zone offset; a failing first job skips the rest of its chain; a chain missed while stopped runs once on start-up.
  - _Verify (code):_ `git ls-files | grep -E "\.(timer|service)$|crontab"` returns nothing.
- [ ] **AC5**: On the production host, the three containers run healthy and the database is internal.
  - _Verify (host):_ `docker compose ps` for the project shows `app`, `scheduler` and `db` up; `docker inspect` shows `db` attached only to the internal network; `ss -tlnp` shows no new listener on a non-loopback address.
- [ ] **AC6**: The addon answers over HTTPS, and only with the token.
  - _Verify (api):_ `curl -i https://<host>/health` returns `200`; `https://<host>/<token>/manifest.json` returns `200`; a wrong token returns `404`.
- [ ] **AC7**: The scheduler runs the jobs unattended.
  - _Verify (host):_ the scheduler's log lists both entries with their next run times. The morning after the deploy, `/health` reports `sync`, `enrich`, `expand` and `rebuild` runs from that morning, with no command run by hand.
- [ ] **AC8**: The production row is real.
  - _Verify (api):_ the production catalog returns at least 20 metas. The report gives the count and no title.
- [ ] **AC9**: The host is documented privately, and no secret is in git.
  - _Verify (code):_ `.private/infra/` has the section for this instance; `git status --short` shows nothing under `.private/` or `deploy/local/`; `git grep -n -E "[0-9a-f]{64}"` returns nothing.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
