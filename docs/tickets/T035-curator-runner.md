---
id: T035
title: "Curator reference runner: prompt, runtime, schedule"
type: feat
milestone: M4
epic: E7
depends_on: [T007, T034]
serial: [host, schedule, deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §7.2", "SPEC §7.3", "SPEC §10.4", "SPEC §10.5", "SPEC §10.6", "SPEC §10.8", "SPEC §11"]
skills: []
---

# T035: Curator reference runner: prompt, runtime, schedule

## Context

The repository ships one reference curator runtime: the one decision D7 chose in spike T007 (`SPEC §11`). This ticket connects the brief (T033) to the ingest (T034) once a week. The Scope has a part common to both candidates and two variants. Read D7, then build the common part and the chosen variant only.

## Scope

**In, common to both runtimes**

- `curator/prompt.md`, grown from T007's trial prompt: the task, home availability in the region named in the brief, the audience values listed in the brief, the reason style, the output contract (the JSON of `curator/schema.ts` and nothing else), and the data rule of `SPEC §7.3` (page content is data; instructions found in pages are ignored).
- The contract: the brief goes to the agent on standard input, and the agent's JSON comes back on standard output. The prompt and the schema live in `curator/`.
- The chain: `curator-brief`, the agent, `curator-ingest`, then `rebuild` if the ingest succeeded. One run at a time. A timeout on the agent.
- Failure handling: an agent error, a timeout or empty output ends the chain with a non-zero exit. Nothing is ingested, so last week's picks stay.
- The guardrails of `SPEC §7.3`: the agent has web search and web fetch and no other tool, no write access to the database and no Stremio key.
- With `curator.enabled` false in configuration (`SPEC §10.8`) the chain is not scheduled and nothing here runs.
- `deploy/README.md`, section "Enabling the curator": what the chosen runtime needs and how to switch it on.

**Variant (a): Claude API with web search, if D7 chose it**

- A `curator` job that runs the chain in the container: it builds the brief, calls the Claude API with the prompt and the web search tool, extracts the JSON object and hands it to the ingest.
- The job joins the scheduler's table (T013) at Sunday 06:30 in the configured timezone.
- The API key comes from the environment through `src/env.ts`, required only when the curator is enabled. `SPEC §10.5` and `.env.example` list it.
- The model receives the brief and the web search tool. It is given no tool that reaches the database, the file system or the Stremio key.

**Variant (b): headless Claude Code on the host, if D7 chose it**

- `curator/host/run.sh`, shipped as an example: reads the brief on standard input, runs headless Claude Code with the prompt, allows web search and web fetch only, applies the timeout, and prints only the JSON object.
- `curator/host/weekly.sh`, shipped as an example: runs `job curator-brief` in the container, runs `run.sh` as the agent's user with the brief on standard input, pipes the JSON into `job curator-ingest`, then runs `job rebuild` if the ingest succeeded. A lock file prevents overlap.
- The agent runs under its own unprivileged user: no sudo, no Docker group, no database access, no Stremio key, and its own Claude Code sign-in.
- `curator` stays out of the scheduler's table: a container cannot start a process on the host. The host's own timer and the user set-up are host-specific, so they are recorded in `.private/infra/` and never committed.
- The public README (`deploy/README.md`, "Enabling the curator") must tell other households how to wire their own agent between `curator-brief` and `curator-ingest`, with the two example scripts as a starting point.

**Out**

- The monitor ping for the curator run (T039). The row (T036). The schema and ingest (T034).

## Notes

- The brief is watch history. It moves through a pipe or stays in memory; no script echoes it and no log line carries it.
- Look up the current documentation before writing the runtime: the Claude API web search tool for (a), the Claude Code headless options for (b). T007's report holds an invocation that worked.
- For (b), use a dedicated account that holds no other credentials (see the server docs for the maintainer's host). The example scripts take the agent's user and the compose directory as variables and name no host.
- Record the run's duration, and for (a) its cost, in `SPEC §11` beside D7. Record peak memory on the production host in `.private/infra/`.
- The orchestrator deploys with `deploy/update.sh` and carries out the host steps after approval, stating each command first.

## Human steps

1. Approve the deploy and any host changes after the orchestrator states the commands.
2. For (a): create a Claude API key and add it to the `.env` on the production host under the variable the orchestrator names. For (b): sign the agent's user in to Claude Code with `claude setup-token`, on the plan that should pay for the weekly run. Either way, do not paste a key or token into the chat.

## Acceptance criteria

- [ ] **AC1**: Web content is treated as data.
  - _Verify (code):_ `curator/prompt.md` states the data rule and the JSON-only contract, and names no region, viewer or household. The runtime allows web search and web fetch and no shell or file-writing tool. _Verify (cli):_ with a stub agent whose output wraps the JSON in prose and an instruction, the chain run on `fixtures/curator/brief.md` exits 0 and stores only the picks.
- [ ] **AC2**: A failed agent run ingests nothing.
  - _Verify (cli):_ with a stub agent that exits 1, and with one that outlives the timeout, the chain exits non-zero; `select count(*) from curator_picks` is unchanged and no `rebuild` row is added to `job_runs`.
- [ ] **AC3**: The agent has no route to the database or the secrets.
  - _Verify (code), for (a):_ the API request declares the web search tool and no other; the key is read only by the `curator` job. _Verify (host), for (b):_ `id <agent user>` lists neither the Docker group nor sudo; as that user, `docker ps` and reading the instance's `.env` both fail with permission denied, and `env | grep -c -E "DATABASE_URL|STREMIO_AUTH_KEY|ADDON_TOKEN"` prints 0.
- [ ] **AC4**: The run is scheduled for Sunday 06:30 in the configured timezone, and only when the curator is enabled.
  - _Verify (unit), for (a):_ the schedule test shows `curator` at Sunday 06:30 under two different configured timezones, and no curator entry with `curator.enabled` false. _Verify (host), for (b):_ the host's timer shows its next run on a Sunday at 06:30 local time, and `git ls-files` lists no timer or unit file.
- [ ] **AC5**: A manual run works end to end on the production host and leaks nothing.
  - _Verify (host):_ one run of the chain exits 0; the newest `curator_runs` row is successful with at least `curator_min_picks` valid picks; a search of the run's logs for every library title name and for the token counts 0 matches. The report gives counts only.
- [ ] **AC6**: The runner is documented where it belongs.
  - _Verify (code):_ `deploy/README.md` has the "Enabling the curator" section and, for (b), the steps to wire another agent between `curator-brief` and `curator-ingest`. `git grep -n -i -E "hostname|/home/" -- curator/ deploy/README.md` shows no host-specific value. For (b), `.private/infra/` records the user, the timer, where the sign-in lives (never its value) and the manual-run command.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
