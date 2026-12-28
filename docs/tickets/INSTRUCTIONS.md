# Ticket instructions for this repository

The build runs through the `/orchestrate` skill: an orchestrator, a `ticket-implementer` per ticket and a `ticket-reviewer` per pull request. The skill's own protocol covers worktrees, branches, gates, reports and merging. This file holds only what is specific to this repository, and it outranks the skill's protocol wherever they disagree.

What to build is defined by:

- `docs/SPEC.md`: the signal model, engine, curator, addon and data model. Tickets cite sections as `SPEC §x.y`.
- `docs/PLAN.md`: milestones, principles and the definition of done (`PLAN §5.3`).
- `CLAUDE.md`: coding rules. It loads automatically.
- The **server docs** (`.private/infra/`, git-ignored, in the main checkout): everything about the maintainer's production host.

Do not restate those documents in reports, pull requests or code comments. Follow them.

---

## 1. Orchestrator

1. **Run config** is `orchestrate.env`, in this folder. The mode is solo: cleared pull requests are squash-merged into `main`.
2. **Human tickets.** For `requires_human: true`, the implementer does every repo-side step and hands back. Ask the user to perform the ticket's **Human steps**, all at once, before verification continues.
3. **Deploys.** Only the orchestrator touches the production host, only when a ticket's scope says so, and only after the user has approved that deploy in the current session.
   - Read the server docs first. State the exact commands before running them.
   - Tickets that deploy carry the `host` serial tag, so two never deploy at once.
   - Record every change to the host in the server docs, never in a committed file.
4. **Verification only you can do.** The `stremio` and `host` methods (section 2.3) are yours. Run them when the implementer hands back, and give the reviewer the evidence.
5. **Shared documents.** Tickets edit `docs/SPEC.md` in their own branch (decision records in §11, new parameter names). The same goes for shared code files: `src/engine/params.ts`, `src/schedule.ts` and `deploy/README.md` carry no serial tag, so that tickets can run in parallel. Expect conflicts there: when a merge reports one, send it to the reviewer to rebase, keeping what each side added. Only `host` stays serial. **Tickets with a migration may be built side by side and are merged one at a time**: the later one rebases, drops its generated migration files and generates them again on top of `main`, and takes the next free number.
6. **After T001 merges**, delete the `ORCH_PREFLIGHT_GATES=0` line from `orchestrate.env`.
7. **Paid calls** to Claude, Gemini and TypeSafe that a ticket needs are made without asking: the maintainer has limits set on the accounts. Prove with a stand-in that the run stops at its own limit first, never pay twice for the same result, and give the cost in the report.
8. **Mock-ups and looks** are the orchestrator's to choose, by the ticket's criteria. Steps under _After the deploy_ in a ticket, and any other check that needs a person, a device or the production host, hold up neither its merge nor the tickets after it. When a ticket merges, the orchestrator updates its part of `.private/checks-after-deploy.md`: what to check, what was chosen in the maintainer's place, and what could not be verified. The maintainer goes through it when it suits, and a problem found there becomes a new ticket.
9. **Escalate** to the user, rather than guess, when a ticket is `BLOCKED`, contradicts `SPEC.md`, or needs a decision that isn't in the docs.

---

## 2. Implementer and reviewer

### 2.1 Before coding

- Read the whole ticket, then every `SPEC §` it cites.
- Look up current documentation for any library API you use (Context7). Do not rely on memory for Hono, Drizzle, Zod 4, pgvector or TMDB.
- Read 2–3 existing files of the same kind before creating a new one, and match their patterns.
- Stay strictly within the ticket's **In** scope. If something out of scope is needed, stop and report it.
- Keep the repository generic (`CLAUDE.md`, Generic by construction). Viewers in fixtures, tests and examples are Alex and Sam.
- Never SSH to the production host. Never call the Stremio API with the real auth key unless the ticket's scope says to.

### 2.2 Gates

The skill's `gates.sh` runs the repository's `build`, `typecheck`, `lint` and `test` scripts. It must print `GATES PASS` before AC verification and before every push. Also run `pnpm backtest` once that script exists, if anything under `src/engine/` changed.

`pnpm test` is the whole suite: the local gates run everything, always, so a run of CI without the label leaves nothing untested. It gives the same result with and without a `config.json` and an `.env`: the harness takes `DATABASE_URL` from the environment or `.env` and nothing else. Run one file with `pnpm test <path>`. A second run in the same worktree waits for the first.

**What CI runs** (`.github/workflows/ci.yml`; what a change needs is decided by `scripts/ci-changes.ts`, and the check to read is `ci`):

| When | What |
|---|---|
| Every pull request and push to `main` | Essentials: types, lint and build, each where its files changed. Nothing for documents alone |
| With the label `full-ci` | The migrations and the tests too: those the changed modules can reach and those that read files, or all of them where anything else changed |
| A fork, an author who is no member | As with the label, without it |
| Nightly on `main`, or started by hand | Everything |

**Set `full-ci`** on a pull request that changes how the app starts, the configuration, the environment, `Dockerfile`, `deploy/` or the workflow itself, or that changes the test harness. The orchestrator sets it (`gh pr edit <n> --add-label full-ci`); adding it starts a run of its own. Wait for `ci` again after setting it.

### 2.3 Verification methods

The skill's protocol defines `db`, `api`, `unit`, `cli` and `code`. This repository adds four:

| Method | How to verify | Who | Evidence to capture |
|---|---|---|---|
| `backtest` | `pnpm backtest --anonymise` against a local database that holds the real labelled, embedded pool | implementer, reviewer | The report table: engine and all three baselines, per viewer |
| `stremio` | The Stremio MCP tools against the real account: `stremio_get_addon_manifest`, `stremio_list_addons`, `stremio_get_library`. `stremio_browse_catalog` covers Cinemeta only: check this addon's catalogs with `curl` | orchestrator only | The tool output, trimmed. Never another addon's `transportUrl`; names and positions only |
| `host` | Commands on the production host over SSH | orchestrator only, after user approval | The command and its output, with hostnames, addresses and the token replaced by placeholders |
| `human` | The user does something and reports what they saw (a row on the TV, a label, a judgement of picks) | orchestrator relays | The user's answer, as counts or a quoted sentence |

An implementer reports an AC that needs `stremio`, `host` or `human` as `HANDED BACK`, with the exact step the orchestrator must run.

General rules:

- **Negative ACs** ("X must fail") need proof that the failure happens _and_ that the valid path still succeeds.
- **Idempotency ACs** need the job run twice, with row counts before, between and after.
- **Viewer logic** is verified with one viewer configured and with two.

---

## 3. Local environment

The skill gives each ticket a worktree and a port (`5000 + <numeric id>`). It starts the repository's local compose stack, which is one Postgres container with pgvector, shared by every ticket. This repository adds:

| Item | Value |
|---|---|
| Database | Each ticket creates its own: `stralgo_<id>`, e.g. `stralgo_t019`, with `createdb` against the shared container. Never use another ticket's database. Drop it when the ticket is done |
| `DATABASE_URL` | `postgres://stralgo:stralgo@localhost:<port>/stralgo_<id>`, set in the worktree's `.env`. `<port>` is `POSTGRES_PORT` in the main checkout's `.env` |
| Test databases | `stralgo_<id>_test` and, while tests run, `stralgo_<id>_test_<n>`, one for each worker. The harness makes, empties and drops them, and never connects to `stralgo_<id>`. Drop them with the ticket's database, by the prefix |
| `ADDON_TOKEN` | Any 64 hex characters, generated per worktree. Never the production token |
| `config.json` | A copy of `config.example.json` (viewers Alex and Sam). Tickets that need the single-viewer case use a second file with Alex alone, through `CONFIG_PATH` |

- Set up a fresh database with `pnpm db:migrate`, then `pnpm db:seed:fixtures` once that script exists.
- Upstream calls in tests are forbidden. Tests use recorded or synthetic responses under `fixtures/`.
- Tickets that need real data (spikes, the backtest, tuning) say so in their scope. They read `STREMIO_AUTH_KEY`, `TMDB_API_KEY` and the embedding key from the main checkout's `.env`, and write captures only to `.private/` in the main checkout, by absolute path.
- A ticket that needs the real labelled pool creates its database as a copy (`createdb -T`) of the one the orchestrator names.
- Never stop or recreate the shared Postgres container. Never point a local process at the production database.

---

## 4. Reports, pull requests and privacy

Reports are written where the skill says, outside the repository. Pull request titles, descriptions, comments and commit messages are public. The same rules apply to all of them:

- **No viewing history.** Evidence may name titles from synthetic fixtures. For runs against the real account, give counts and shapes, never a title that was watched.
- **No real names.** Viewers are Alex and Sam in examples, and `viewer-1`, `viewer-2` in results from the real account.
- **Nothing about the production host.** No name, address, topology, installed software, schedule or account. Write "the production host" and "see the server docs". Replace the hostname with `<host>` and the token with `<token>` in every URL.
- **No secrets.** Never the auth key, the addon token, an API key or another addon's URL.

A report also records, under "Deviations and follow-ups", any `SPEC §11` row the ticket filled in, with its one line of evidence, and any edit made to `docs/SPEC.md` or `deploy/README.md`.
