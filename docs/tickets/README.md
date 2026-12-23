# Tickets

The execution protocol is in [`INSTRUCTIONS.md`](./INSTRUCTIONS.md) and the ticket format is in [`_TEMPLATE.md`](./_TEMPLATE.md). Reports go in `reports/<id>.md`.

The orchestrator updates the status column below: `todo` → `in-progress` → `review` → `done` (or `blocked`). A ticket can start once everything in its **Depends on** column is `done`. **Mig** marks tickets that create migrations; serialise those (INSTRUCTIONS §1). **Human** marks tickets that need the user to act.

## M0: Foundations and risk spikes

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T001](./T001-tooling-and-local-env.md) | Tooling, scripts, env validation, local Postgres and Dockerfile | — | | | todo |
| [T002](./T002-ci-pipeline.md) | GitHub Actions CI pipeline | T001 | | | todo |
| [T003](./T003-spike-stremio-library.md) | Spike S1: Stremio library from a server | T001 | | ✔ | todo |
| [T004](./T004-spike-row-on-devices.md) | Spike S2: a row on every device from the production host | T001 | | ✔ | todo |
| [T005](./T005-spike-tmdb-imdb.md) | Spike S3: TMDB and IMDb ingestion | T003 | | ✔ | todo |
| [T006](./T006-spike-embedding-model.md) | Spike S4: embedding model choice | T005 | | ✔ | todo |
| [T007](./T007-spike-curator-trial.md) | Spike S5: curator trial run | T003 | | ✔ | todo |

## M1: Walking skeleton

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T008](./T008-core-schema.md) | Core schema: viewers, titles, sources, library, snapshots, job runs | T003, T005 | ✔ | | todo |
| [T009](./T009-sync-job.md) | `sync` job: Stremio library and append-only snapshots | T008 | | | todo |
| [T010](./T010-enrich-job.md) | `enrich` job: TMDB details, genres, keywords and people | T009 | ✔ | | todo |
| [T011](./T011-naive-ranking-and-runs.md) | Recommendation runs and the naive ranking | T010 | ✔ | | todo |
| [T012](./T012-addon-routes.md) | Addon routes: token guard, manifest, catalog, health | T011, T004 | | | todo |
| [T013](./T013-deployment.md) | Deployment: compose project, scheduler, update script, production host | T012 | | ✔ | todo |
| [T014](./T014-install-and-place-row.md) | Install the addon on the account and place the row | T013 | | ✔ | todo |

## M2: Knowledge base and viewers

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T015](./T015-imdb-ratings.md) | `ratings` job: IMDb dataset and weighted rating | T010 | ✔ | | todo |
| [T016](./T016-catalogue-expansion.md) | `expand` job: catalogue growth from TMDB and people | T010 | | | todo |
| [T017](./T017-embedding-pipeline.md) | `embed` job: documents, provider client, vectors, HNSW index | T006, T015, T016 | ✔ | | todo |
| [T018](./T018-series-episodes.md) | Episode data for library series | T010 | ✔ | | todo |
| [T019](./T019-engagement-engine.md) | Engagement engine and recency weight | T008, T018 | | | todo |
| [T020](./T020-audience-schema-and-admin-shell.md) | Audience schema and the admin shell | T012 | ✔ | | todo |
| [T021](./T021-labelling-pass.md) | Labelling pass: guesses, Label page, the user labels the library | T017, T019, T020 | | ✔ | todo |
| [T022](./T022-viewer-profiles.md) | Viewer profiles: exemplars, anti-exemplars, taste clusters | T018, T021 | | | todo |
| [T023](./T023-attribution-engine-and-queue.md) | Attribution engine, `attribute` job and the one-tap queue | T022 | | | todo |

## M3: Engine

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T024](./T024-backtest-and-baselines.md) | Backtest harness and the three baselines | T015, T022 | | | todo |
| [T025](./T025-taste-match.md) | Taste match | T024 | | | todo |
| [T026](./T026-eligibility-and-components.md) | Eligibility, quality, freshness and intent | T024 | ✔ | | todo |
| [T027](./T027-scores-and-row-assembly.md) | Viewer score, shared score and row assembly | T025, T026 | | | todo |
| [T028](./T028-diversity.md) | Diversity: MMR and the hard caps | T027 | | | todo |
| [T029](./T029-impressions-decay-exploration.md) | Impressions, decay, cooldown and exploration | T027 | ✔ | | todo |
| [T030](./T030-because-you-watched.md) | Because You Watched X | T027 | | | todo |
| [T031](./T031-rebuild-on-engine-and-tuning.md) | `rebuild` on the real engine, reasons, and tuning to the exit criterion | T023, T028, T029, T030 | | ✔ | todo |

## M4: AI curator

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T032](./T032-taste-dossiers.md) | Taste dossiers: schema, first drafts, Dossier page | T022 | ✔ | ✔ | todo |
| [T033](./T033-curator-brief.md) | Curator brief generator | T032 | | | todo |
| [T034](./T034-curator-validation-and-ingest.md) | Curator output schema, validation and ingest | T033, T017 | ✔ | | todo |
| [T035](./T035-curator-runner.md) | Curator reference runner: prompt, runtime, schedule | T007, T034 | | ✔ | todo |
| [T036](./T036-this-weeks-picks-row.md) | This Week's Picks row and curator picks in scoring | T031, T034 | | ✔ | todo |

## M5: Feedback and polish

| ID | Title | Depends on | Mig | Human | Status |
|---|---|---|---|---|---|
| [T037](./T037-dismiss-and-seen-elsewhere.md) | Dismiss and "seen elsewhere" | T031, T034 | ✔ | | todo |
| [T038](./T038-conversions-and-stats.md) | Conversion tracking and the Stats page | T029 | | | todo |
| [T039](./T039-job-monitoring.md) | Job monitoring: push-monitor pings per scheduled job | T013 | | ✔ | todo |
| [T040](./T040-backups-and-runbook.md) | Backups, restore drill and the runbook | T013 | | ✔ | todo |
| [T041](./T041-tuning-and-trakt-removal.md) | Tuning on four weeks of use, and removing Trakt | T036, T037, T038 | | ✔ | todo |
| [T042](./T042-open-source-readiness.md) | Open-source readiness: README, licence, attributions, history scan | T040, T041 | | ✔ | todo |
