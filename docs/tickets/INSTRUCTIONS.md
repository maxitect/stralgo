# Ticket Execution Instructions

This file is for the agentic build system: an **orchestrator** and **implementers**. It defines only the execution protocol. Everything about _what_ to build and _how the code should look_ lives in:

- `docs/SPEC.md`: the signal model, engine, curator, addon and data model. Tickets cite sections as `SPEC §x.y`.
- `docs/PLAN.md`: milestones, principles and the definition of done (`PLAN §5.3`).
- `CLAUDE.md`: coding rules. It loads automatically.
- The **server docs** (`.private/infra/`, git-ignored): everything about the maintainer's production host. Committed files, tickets and reports reveal nothing about it: no name, address, topology, software, schedule or account. They say "the production host" and "see the server docs".

Do not restate those documents in reports or code comments. Follow them.

The ticket index and dependency order are in `README.md`, in this folder.

---

## 1. Orchestrator

1. **Pick work.** Choose tickets whose `depends_on` are all `done` in `README.md`.
   - Tickets in the same milestone with no dependency between them may run in parallel, each in its own git worktree.
   - Don't run two tickets in parallel if both create migrations (`migrations: true`). Migration order must stay linear.
2. **Brief the implementer.** Give each one the ticket path, its isolated environment (section 3), and an instruction to follow section 2 of this file.
3. **Human tickets.** For `requires_human: true`, have the implementer do every repo-side step. Then pause and ask the user to perform the ticket's **Human steps**, all at once, before verification continues.
4. **Review the report** (section 4):
   - Reject any report where an AC lacks reproducible evidence, or where an AC is marked PASS on unit tests alone when it names another method.
   - **Spot-check.** Re-run at least one AC verification yourself, plus any you doubt.
   - If anything fails, send the ticket back with the failing evidence.
5. **Merge.** Squash-merge the ticket branch into `main` with a Conventional Commit title that includes the ticket ID. Set the ticket's status in `README.md` to `done`. Run the gates on `main` once after each merge.
6. **Deploy.** Only the orchestrator touches the production host, and only when a ticket's scope says so and the user has approved that deploy in the current session. Read `.private/infra/` first. State the exact commands before running them. Record every change to the host in `.private/infra/`.
7. **Shared doc edits.** Some tickets edit `docs/SPEC.md` (decision records in §11, parameter changes) or `deploy/README.md`. They may edit only the sections they name. Don't run two such tickets in parallel; rebase onto `main` before merging.
8. **Escalate** to the user, rather than guess, when a ticket is `BLOCKED`, contradicts `SPEC.md`, or needs a decision that isn't in the docs.

---

## 2. Implementer

### 2.1 Before coding

- Read the whole ticket, then every `SPEC §` it cites.
- Look up current documentation for any library API you use (Context7). Do not rely on memory for Hono, Drizzle, Zod 4, pgvector or TMDB.
- Invoke the skills listed in the ticket's `skills` frontmatter.
- Read 2–3 existing files of the same kind before creating a new one, and match their patterns.
- Work only on your branch, `ticket/<id>-<slug>`.
- Stay strictly within the ticket's **In** scope. If something out of scope is needed, stop and report it.
- Keep the repository generic (`CLAUDE.md`, Generic by construction). Viewers in fixtures, tests and examples are Alex and Sam.
- Never SSH to the production host. Never call the Stremio API with the real auth key unless the ticket's scope says to.

### 2.2 Implementation loop

```
implement → gates → verify every AC → all PASS? → report
                           ↑                 │ no
                           └── fix ← diagnose┘
```

1. **Implement** the scope.
2. **Gates.** All must be green before AC verification:

   ```bash
   pnpm typecheck && pnpm lint && pnpm test && pnpm build
   ```

   Also run `pnpm backtest` once that script exists, if anything under `src/engine/` changed.
3. **Verify each AC** by the method it states (section 2.3). Capture the evidence as you go.
4. **On any failure:** diagnose the root cause, fix it, re-run the gates, then re-verify **every** AC. A failing test is a failed AC. Never weaken an AC, a test or an assertion to make it pass.
5. **Iteration cap.** After 5 full verify cycles with any AC still failing, stop and report the ticket as `BLOCKED`, with your diagnosis.

### 2.3 Verification methods

| Method | How to verify | Evidence to capture |
|---|---|---|
| `db` | Query the local database: `psql "$DATABASE_URL" -c "…"`. Use `BEGIN; … ; ROLLBACK;` for negative tests | The exact SQL and its output |
| `api` | Run the dev server (section 3) and call it with `curl -i` | The command, status line, relevant headers and body. Replace the token with `<token>` in the report |
| `unit` | Vitest. The named test file must exist and pass | The test names and the pass output |
| `cli` | Run the named script or job | The command, its output and exit code |
| `code` | Static check with `grep` or by reading files, for structural rules such as "the engine imports nothing from `src/db`" | The command and its output |
| `backtest` | `pnpm backtest` | The report table: engine and all three baselines, per viewer |
| `stremio` | The Stremio MCP tools against the real account: `stremio_get_addon_manifest`, `stremio_browse_catalog`, `stremio_list_addons`, `stremio_get_library`. Orchestrator only | The tool output, trimmed. Never include another addon's `transportUrl` |
| `host` | Commands on the production host over SSH. Orchestrator only, after user approval | The command and its output, with hostnames, addresses and the token replaced by placeholders |
| `human` | The user does something and reports what they saw (a row on the TV, a label, a judgement of picks) | The user's answer, quoted |

General rules:

- **Negative ACs** ("X must fail") need proof that the failure happens _and_ that the valid path still succeeds.
- **Idempotency ACs** need the job run twice, with row counts before, between and after.
- **No real data in reports.** Reports are committed and public. Evidence may name titles from synthetic fixtures. For runs against the real account, report counts and shapes: never the viewing history, a viewer's real name, a hostname or an address.
- **Viewer logic** is verified with one viewer configured and with two.

### 2.4 Finish

1. Write the report to `docs/tickets/reports/<id>.md` (section 4) and commit it on the ticket branch.
2. Commit using Conventional Commits, scoped and referencing the ticket, e.g. `feat(engine): taste match (T025)`. Don't merge.
3. Return the report's summary table to the orchestrator.

---

## 3. Local environment

One local Postgres container with pgvector comes from `compose.yaml` (created in T001). Each ticket gets an isolated database and port:

| Item | Value |
|---|---|
| Database | `stralgo_<id>`, e.g. `stralgo_t019`, created with `createdb` against the container. Drop it after the ticket merges |
| `DATABASE_URL` | `postgres://stralgo:stralgo@localhost:5432/stralgo_<id>` in the worktree's `.env` |
| Dev server port | `4000 + <numeric id>`, e.g. T019 uses 4019 |
| `ADDON_TOKEN` | Any 64 hex characters, generated per worktree. Never the production token |
| `config.json` | A copy of `config.example.json` (viewers Alex and Sam). Tickets that need the single-viewer case use a second file with Alex alone |
| Verification artefacts | `.verification/<id>/`, git-ignored |

- Set up a fresh environment with `pnpm db:migrate`, then `pnpm db:seed:fixtures` once that script exists (synthetic library, titles and vectors).
- Upstream calls in tests are forbidden. Tests use recorded responses under `fixtures/`.
- Tickets that need real data (spikes, the backtest, tuning) say so in their scope. They read `STREMIO_AUTH_KEY`, `TMDB_API_KEY` and the embedding key from the developer's own `.env`, and write captures only to `.private/`.
- Never point a local process at the production database.

---

## 4. Report format

`docs/tickets/reports/<id>.md`:

```markdown
# <id> report: <title>

Status: DONE | BLOCKED
Branch: ticket/<id>-<slug>
Verify cycles: <n>

## Summary table

| AC | Result | Method | Evidence |
|---|---|---|---|
| AC1 | PASS | db | see AC1 below |
| AC2 | FAIL→PASS (cycle 2) | api | see AC2 below |

## Gates

typecheck ✔ · lint ✔ · test ✔ (N passed) · build ✔ · backtest ✔/n.a.

## Evidence

### AC1
<command>
<trimmed output>

## Decisions recorded

- Any SPEC §11 row filled in, with the evidence line.

## Deviations and follow-ups

- Anything out of scope noticed, any SPEC ambiguity, and any SPEC.md or deploy/README.md edit made (cite the section).
```

- Evidence must be real output, trimmed to the decisive lines. Never paraphrase it.
- If an AC is `BLOCKED`, say what was tried, the root-cause hypothesis and what is needed to unblock it.

---

## 5. Ticket file format

See `_TEMPLATE.md`. The frontmatter keys are `id`, `title`, `milestone`, `epic`, `depends_on`, `migrations`, `requires_human`, `spec` and `skills`. Acceptance criteria are numbered `AC1…ACn`. Each has a `Verify (<method>)` line that says exactly what to run and what result is expected.
