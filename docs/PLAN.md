# stralgo: Implementation Plan

Status: draft · 2026-12-23 · Companion to [`SPEC.md`](./SPEC.md)

This document sets the build strategy: the order of work, how it is sliced, what "done" means, and where the risks are. `SPEC.md` is the source of truth for _what_ we build. If the two disagree, the spec wins, and this plan gets updated. Tickets are written from the epics in section 6.

---

## 1. Strategy in one paragraph

Prove the five unknowns first: reading the Stremio library from a server, getting a row onto every device from a self-hosted instance, joining TMDB to IMDb, choosing an embedding model, and getting useful picks out of an agent. Then build a **walking skeleton**: real history in, a crude ranking, a real row in Stremio, deployed for real. From that point every improvement is visible on the television the next morning. The knowledge base and the viewers come next, because the engine is only as good as its inputs. The engine itself is built **pure and backtest-first**: the harness and its baselines exist before the scoring does, so each scoring change is judged by a number. The curator and the feedback loop come last; both need a working engine to plug into.

---

## 2. Principles

1. **The engine is pure and tested first.** `src/engine/` has no database, network or Hono imports. Functions take rows and a date. They are written against Vitest fixtures, then against the backtest.
2. **A number decides.** No scoring change merges without the backtest report in the PR, beside the three baselines (`SPEC §9.2`). A change that feels better and scores worse does not merge.
3. **Parameters are data.** Every tunable in `SPEC §5` and `§6` lives in `src/engine/params.ts`. Nothing is tuned by editing a formula.
4. **Jobs write, the addon reads.** A catalog request reads the latest recommendation run and nothing else. No upstream call happens on a request path.
5. **Parse at the boundary.** Every response from Stremio, TMDB, IMDb, the embedding API and the curator passes a Zod schema before any other code sees it. Types are inferred from those schemas and from Drizzle tables.
6. **The history is append-only.** Snapshots, impressions, curator runs and dossier versions are never updated or deleted. The knowledge base only grows. The one exception is a household that leaves (SPEC §10.3).
7. **Vertical slices.** A ticket that adds a signal carries it from the database to a visible effect on a row or a test. Pure engine tickets are the exception and ship with their tests.
8. **Private by default.** Real watch history stays in `.private/` and the database. Secrets stay in the environment. Other addons' URLs are never read (`SPEC §10.5`).
9. **Generic in the repository, specific in the overlay.** Nothing committed names a viewer, an account, a hostname or a server (`SPEC §11` D12). An instance's particulars are `config.json`, `.env` and `deploy/local/`, all git-ignored; those of a household it invited are in its database. The maintainer's server notes are in `.private/infra/`; anything that changes that server is written there in the same ticket.
10. **Built for N viewers, tested for one and two.** No code branches on a viewer's name or assumes exactly two. Every engine test that involves viewers runs with one viewer and with two; a three-viewer case covers the shared score and attribution. From T143 on, a test that reads or writes a household's data also runs beside a second household, and finds nothing of it.
11. **No speculative abstraction.** One embedding provider, one metadata source, one default curator runtime (the headless alternative of `SPEC §7.2` ships as example scripts). An interface appears when a second implementation does.

---

## 3. Phases

Each phase lists its goal, deliverables and exit criteria.

### M0: Foundations and risk spikes

**Goal.** A repository that builds and tests, and every open decision in `SPEC §11` answered with evidence.

**Spikes.** Each is time-boxed and ends by writing its decision into `SPEC §11`.

- **S1: Stremio library from a server.**
  - Call `datastoreGet` with the auth key from a script. Capture the raw payload to `.private/`.
  - Record the exact item shape, how `state.watched` encodes episodes, how long an auth key lasts, and whether a second session disturbs the user's devices.
  - **Fallback if the key expires often:** a login step on the host that stores a refreshed key, run by hand when the sync job alerts.
- **S2: a row on every device.**
  - Serve a hard-coded catalog from the production host over HTTPS, install it on the account, and look at it on the TV, phone, desktop and web clients.
  - Decide D6 (hostname), D9 (mixed or per-type catalogs) and D10 (position relative to Cinemeta). Record where `description` is shown, and how long each client caches a catalog.
- **S3: TMDB and IMDb.**
  - Map every library id to TMDB. Report coverage and the misses.
  - Download the IMDb ratings dataset; measure size, time and memory within the container limits of `SPEC §10.6`.
  - Confirm that TMDB release dates can answer "watchable at home" (`SPEC §6.1`).
- **S4: embedding model.**
  - Embed about 2,000 titles with two hosted models and one local CPU model.
  - Judge by the nearest neighbours of ten known favourites, read by the user, and by a small leave-one-out retrieval score.
  - Decide D8.
- **S5: curator trial.**
  - Run the curator prompt once by hand with a hand-written brief. The user reads the picks.
  - Decide D7. Measure run time, and cost if an API key is used.

**Deliverables:**

- Tooling: pnpm, TypeScript strict, ESLint (including the engine import rule), Vitest, Zod-validated `src/env.ts` and `src/config.ts`, `config.example.json`, `compose.yaml` for local Postgres with pgvector, a Dockerfile with `serve`, `job` and `schedule` modes.
- CI: GitHub Actions for typecheck, lint and test. What runs where since T119: `docs/tickets/INSTRUCTIONS.md` §2.2.

**Exit criteria:**

- CI is green.
- D6 to D10 are decided in `SPEC §11`, each with a line of evidence.

### M1: Walking skeleton

**Goal.** A real row in Stremio, computed from the real history, served from the production host, refreshed daily.

**Deliverables:**

- **Core schema:** `viewers`, `titles`, `title_sources`, `library_items`, `library_snapshots`, `job_runs`.
- **`sync` job:** imports the whole library including removed items, idempotent, appending snapshots.
- **`enrich` job:** TMDB details for library titles.
- **Naive ranking:** TMDB recommendations of watched titles, minus anything in the library, ordered by how many watched titles recommend each one. This is deliberately crude; it becomes a backtest baseline in M3.
- **Addon routes:** manifest and catalog under the token, reading the latest run.
- **Deployment:** the generic compose project (`app`, `scheduler`, `db`) with `sync`, `enrich`, `expand` and `rebuild` on the schedule, `deploy/update.sh`, and the maintainer's overlay for the production host.
- **Installation:** the addon installed on the account with its row placed per D10.

**Exit criteria:**

- The row is visible on the TV with at least 20 titles, none of them already watched.
- A title watched today is gone from the row tomorrow, with no manual step (`SPEC §9.4`, check 1).
- A second person could deploy from `deploy/README.md` alone: it is followed start to finish on a clean machine or VM.

### M2: Knowledge base and viewers

**Goal.** A catalogue large enough to recommend from, a vector for every title, and every library title given an audience by the household.

**Order:**

1. **IMDb ratings** ingest and the weighted rating.
2. **Catalogue expansion** from the sources in `SPEC §4.2`.
3. **Embedding pipeline:** document builder, provider client, `title_embeddings`, HNSW index.
4. **Episode data** for library series, which the series engagement rules need.
5. **Engagement engine** (`SPEC §5.1`, `§5.2`), pure, with a fixture per kind.
6. **Audience schema and the admin shell.**
7. **Labelling pass:** pre-filled guesses, the Label page, and the user labelling the library.
8. **Profiles** (`SPEC §5.3`).
9. **Who watched a new title:** the home page asks (`SPEC §5.4`).

**Exit criteria:**

- The pool holds at least 20,000 embedded titles with IMDb ratings.
- Every library title has an audience.
- With one viewer configured, the fixture database goes from sync to profiles with no labelling step and no error.
- Nothing labels a title by itself: the home page asks (`SPEC §5.4`).

### M3: Engine

**Goal.** The rows of `SPEC §2.3`, minus the curator's, built by the real engine and beating the baselines.

**Order:**

1. **Backtest harness and baselines.** First, so everything after it is measured.
2. **Taste match** (`SPEC §6.2`).
3. **Eligibility, quality, freshness and intent** (`SPEC §6.1`, `§6.3`).
4. **Viewer score, shared score and row assembly** (`SPEC §6.4`, `§6.5`, `§6.8`).
5. **Diversity** (`SPEC §6.7`).
6. **Impressions, decay, cooldown and exploration** (`SPEC §6.6`).
7. **Because You Watched X.**
8. **`rebuild` job on the real engine,** with reasons in the catalog, and parameter tuning to the exit criterion.

**Exit criteria:**

- The backtest criterion in `SPEC §9.2` is met for every viewer, and the numbers are in `SPEC §11` (D11).
- With one viewer configured, `rebuild` on the fixture database produces _For You_ and _Because You Watched_ and no shared row.
- `SPEC §9.4` checks 1, 2 and 3 pass. Check 3 is verified by simulating dates, then confirmed live in M5.
- The user reads the rows in the app for three consecutive days and reports no row that looks stuck.

### M4: AI curator

**Goal.** _This Week's Picks_ appears every Sunday with reasons, and the picks feed the other rows as candidates.

**Order:**

1. **Taste dossiers:** schema, first drafts from the labelled history, the Dossier page.
2. **Brief generator** (`SPEC §7.2` step 1).
3. **Reference runner** per D7: prompt, output schema, and its place in the schedule.
4. **Validation and ingest** (`SPEC §7.2` steps 4 and 5, `§7.3`).
5. **The row,** and curator picks as a candidate source and score component.

**Exit criteria:**

- Two consecutive scheduled runs succeed unattended.
- `SPEC §9.4` check 4 passes.
- The user rates each pick of one run as "would watch", "maybe" or "no": at least half are "would watch".

### M5: Feedback and polish

**Deliverables:**

- **Dismiss and "seen elsewhere"** on the admin page.
- **Conversion tracking** and the Stats page.
- **Job monitoring:** an optional push-monitor ping per scheduled job.
- **Backups:** the weekly `pg_dump`, and one local restore rehearsal (T040).
- **Runbook** in `deploy/README.md`: update, restart, rotate the token, refresh the Stremio key, restore.
- **Open-source readiness:** README, licence, attributions, example configuration, a scan proving no personal data or secret is in the history.
- **Tuning** on four weeks of real impressions.
- **Remove the maintainer's old recommendation addons** (Trakt) from their own account. This is housekeeping for one instance, and no part of the product.

**Exit criteria:** `SPEC §9.3` and all of `SPEC §9.4` pass in production. The repository is ready to be made public.

### M6: Interface and setup

Decided by the maintainer on 25 December 2026. It replaces the plain admin pages.

**Deliverables:**

- **A design** approved before it is built, then **one front end** (React, Vite, Tailwind and shadcn/ui) served by the same app (T061 to T063).
- **Accounts:** people sign in to the pages, registration is off, and the token opens the addon only (T066).
- **Guided setup** for a new household, with dossiers drafted from its answers (T064).
- **Who watched this?** One tap on the home page, in place of automatic labels (T067).
- **Dossiers that keep up:** a weekly job rewrites them from the answers (T068).
- **Verdicts on the rows:** each viewer says whether they would watch what is shown (T065).

**Exit criteria:** someone who has not seen the app gets from `docker compose up` to a filled row by following the pages.

### M7: More than one household

Decided by the maintainer on 31 December 2026 (`SPEC §11` D83), as a trial of what several households would take. The reasons and the audit are in `research/households.md`.

**Goal.** A second household on the same instance has its own people, Stremio account, answers and rows, and neither sees anything of the other. An instance with one household notices nothing.

**Order:**

1. **The model** (T142): what is shared, how the rest is kept apart, who sees what, and what it costs. Confirmed by the maintainer on 1 January 2027, with two changes.
2. **Households in the database, with one in it** (T143): the column, the composite keys, the policies, and the household handed down in code.
3. **A second household that works** (T144): its token, its jobs, its limit, made by a command.
4. **The system admin** (T149): an account in no household, with the jobs, costs, limits, backups and keys of the instance, and how well each strategy did for each household.
5. **An invitation** (T145): a household sets itself up, runs itself, and can leave.
6. **Another country** (T150): release dates by country. It comes after T145 and T147, and holds up nothing above.
7. **Off unless the server turns it on** (T151): the product is for one household, and several are an option of the server (`SPEC §11` D89).

**Exit criteria:**

- The first household's rows are the same, title by title, before and after T143, and its addon is not installed again.
- With two households, every route and job run for one returns and writes nothing of the other.
- The system admin runs the instance without seeing a title, an answer or a viewer's name.
- The invited household gets from a link to filled rows with no command. After two weeks its people say whether their rows are worth having.

### M8: Beyond films and Stremio

Asked for by the maintainer on 2 January 2027, and decided the same day after both spikes: novels and comics, off unless the server turns them on (D93), and a household without Stremio, with Jellyfin first (D94).

**Goal.** The maintainer can decide, on evidence, whether stralgo also recommends things to read and hear, and whether it works with services other than Stremio.

1. **Spike S6** (T155): books, comics and podcasts. Where the facts come from, whether taste carries from one kind to another, and where it would stand without cluttering the app.
2. **Spike S7** (T156): Plex, Jellyfin, Kobo and others. What each lets in and out, and what in the code assumes Stremio.

**Exit criteria:** each spike has its decision in `SPEC §11`, and a _no_ counts as much as a _yes_.

---

## 4. Dependency graph

```mermaid
graph LR
  S1[S1 Stremio sync] --> M1
  S2[S2 Row on devices] --> M1
  S3[S3 TMDB + IMDb] --> M1
  S4[S4 Embeddings] --> KB
  S5[S5 Curator trial] --> M4
  M1[M1 Walking skeleton] --> KB[M2 Knowledge base]
  KB --> VW[M2 Viewers]
  KB --> BT[M3 Backtest + baselines]
  VW --> BT
  BT --> ENG[M3 Engine]
  ENG --> M4[M4 Curator]
  ENG --> M5[M5 Feedback + polish]
  M4 --> M5
  M5 --> M6[M6 Interface + setup]
  M6 --> M7[M7 More than one household]
  M6 --> M8[M8 Beyond films and Stremio]
```

**Parallelism.** S1 to S5 are independent. In M2, ratings, expansion and episode data are independent of each other; the engagement engine depends only on the library schema and can be built beside them. The labelling pass needs the user, so it should start as early in M2 as the embeddings allow. M4's dossier and brief work can start once the profiles exist, alongside M3.

**Critical path:** S1 → M1 sync → embeddings → labelling → backtest → engine → curator row.

---

## 5. Cross-cutting practices

### 5.1 Branching and environments

- Trunk-based: short-lived branches off `main`, one ticket per PR, squash merge, Conventional Commit titles.
- Two environments: local (Docker Postgres) and the maintainer's production instance. There is no staging; the rows in the app and the backtest are how a change is judged before it reaches the home board.
- Migrations are generated in the PR that needs them and never edited after merge. Each must apply cleanly over the production schema, because production is the only long-lived database.
- A deploy is `deploy/update.sh`: pull, build, migrate, restart, health check. Only the orchestrator deploys to the production host, and only after the user approves (`tickets/INSTRUCTIONS.md §1`).

### 5.2 Testing by layer

| Layer | Tool | Expectation |
|---|---|---|
| Engine | Vitest | Test-first. A fixture per engagement kind and per eligibility rule. Property tests for scoring invariants |
| Engine quality | Backtest (`pnpm backtest`) | Reported in every scoring PR beside the baselines |
| Source clients | Vitest with recorded responses | Every schema parses a real captured response; a malformed one fails loudly |
| Jobs and data access | Vitest against local Postgres | Idempotency, append-only history, failure leaves old data in place |
| Addon routes | Vitest (Hono test client) and `curl` | Token guard, headers, empty-run behaviour |
| Devices | The Stremio MCP and the user's TV | Rows present, ordered, with reasons |

### 5.3 Definition of done (every ticket)

- Every acceptance criterion is verified by its stated method, with evidence in the report.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` are green.
- No `any`. Types come from Zod schemas (`z.infer`) or Drizzle tables.
- `src/engine/` still imports nothing outside itself, except row types from `src/db/` through `import type`.
- New tunables are in `src/engine/params.ts` and listed in `SPEC.md`.
- Scoring changes include the backtest report.
- No secret, token, auth key or real watch history is committed or logged.
- Nothing committed names a real viewer, account, hostname or server. Examples use Alex and Sam.
- Viewer logic is tested with one viewer and with two.
- Anything that changed the production host is written into `.private/infra/`.
- `SPEC.md` is updated if behaviour diverged from it.

### 5.4 Working with the user

Several steps cannot be automated: choosing the hostname, creating API keys, installing the addon on the TV, labelling the library, reading curator picks. Tickets mark these `requires_human: true` and list the exact steps. They are grouped so the user is asked once per milestone where possible.

---

## 6. Epics (for ticket breakdown)

| Epic | Milestone | Candidate tickets |
|---|---|---|
| **E1 Platform** | M0 | Tooling and local environment. CI |
| **E2 Spikes** | M0 | S1 to S5, one ticket each |
| **E3 Skeleton** | M1 | Core schema. Sync job. Enrich job. Naive ranking and runs. Addon routes. Deployment. Install and place the row |
| **E4 Catalogue** | M2 | IMDb ratings. Catalogue expansion. Embedding pipeline. Episode data |
| **E5 Viewers** | M2 | Engagement engine. Audience schema and admin shell. Labelling pass. Profiles. Attribution engine and queue |
| **E6 Engine** | M3 | Backtest and baselines. Taste match. Eligibility and components. Scores and row assembly. Diversity. Impressions and decay. Because You Watched. Rebuild on the real engine and tuning |
| **E7 Curator** | M4 | Dossiers. Brief generator. Reference runner. Validation and ingest. The row and the candidate source |
| **E8 Feedback** | M5 | Dismiss and seen elsewhere. Conversions and stats. Tuning on real use |
| **E9 Operations** | M5 | Job monitoring. Backups and a restore rehearsal. Runbook. Open-source readiness |
| **E10 Interface** | M6 | Design. Front end. Guided setup |
| **E11 Households** | M7 | The model. Households in the database. A second household. The system admin. Invitations. Another country |
| **E12 Other media and services** | M8 | S6 and S7, one ticket each; then books (T159 to T163, T168) and other services (T164, T165) |

**Ticket template:** context (with a link to the spec section), scope (in and out), notes, acceptance criteria (each with a verification method). See `tickets/_TEMPLATE.md`.

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A short history, split across several viewers, is too little for a stable profile | Medium | High | Exemplar-based scoring works from few examples. "Seen elsewhere" lets the user add known favourites quickly. The backtest shows per viewer whether the signal is there |
| Attribution is wrong, so the two profiles blur into one | Medium | High | Every label is a person's answer: a first pass over the library, then the home page asks. An unlabelled title counts at half weight |
| The Stremio auth key expires or the unofficial API changes | Medium | High | Spike S1 measures key lifetime. The sync job alerts on failure. The addon keeps serving the last run. Schemas fail loudly on a shape change |
| Our rows cannot sit above Cinemeta's, so they are below the fold on the TV | Medium | Medium | Spike S2 answers it before anything is built. If they cannot, the plan still holds; the row position is recorded and accepted |
| Embedding similarity tracks genre and plot, and misses tone | Medium | Medium | Spike S4 judges models on known favourites. Keywords, people and network are in the document. The curator covers tone through reviews |
| Implicit signals misread: a film finished and disliked counts as liked | High | Low–Medium | "Not for me" on the admin page turns it into an anti-exemplar. Weights are conservative for single watches and high for rewatches and long commitments |
| The curator returns titles that do not exist, are not watchable, or are off-taste | Medium | Medium | Every pick is resolved through TMDB, passes eligibility, and must score above the pool median for its audience |
| The chosen curator runtime does not suit another household (no plan, or no API budget) | Medium | Low | The curator is optional, and its contract is a brief in and JSON out, so another runtime is a script between two jobs |
| The host runs short of memory or disk | Medium | Medium | Container memory caps. Hosted embeddings. The IMDb dataset is streamed, not loaded. The weekly dump keeps 8 files |
| The instance is down in the evening | Low | Low | Rows vanish and Stremio otherwise works. The health monitor alerts. Accepted for a home project |
| One household sees another's history, by a query that forgot whose it reads | Medium | High | Row-level security holds for every statement, composite keys for every reference, and a test over the schema for every new table (`SPEC §10.3`). T143 builds it while there is one household, so a mistake shows nobody anything |
| An invited household did not know what whoever runs the server can read | Medium | High | A page says so in plain words before anything is connected, and leaving deletes all of it (`SPEC §8.3`) |
| The addon URL leaks | Low | Low–Medium | It exposes recommendations and the admin pages, not streams or the Stremio account. The runbook covers rotating the token |
| Personal data or a server detail reaches the public repository | Medium | High | Principle 9. `.private/`, `config.json`, `.env` and `deploy/local/` are git-ignored from the first commit. T042 scans the full history before the repository is made public |
| Generalising to N viewers adds complexity the maintainer's household never exercises | Medium | Low–Medium | Principle 10 limits it: tests for one and two viewers, one three-viewer case, no UI for configuration |
| IMDb's or TMDB's terms, or the unofficial Stremio API, make the project unwelcome | Low | Medium | No data is redistributed; each instance downloads its own. Households are few, invited and pay nothing. What the terms leave open is in `research/households.md` §9. The README states both dependencies and their terms plainly (`SPEC §10.9`) |
