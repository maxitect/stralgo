---
id: T017
title: "`embed` job: documents, provider client, vectors, HNSW index"
type: feat
milestone: M2
epic: E4
depends_on: [T006, T015, T016]
serial: [schedule]
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §4.6", "SPEC §10.3", "SPEC §10.4", "SPEC §11"]
skills: ["zod4"]
---

# T017: `embed` job: documents, provider client, vectors, HNSW index

## Context

Taste match, attribution, profiles and diversity all compare title vectors. Spike S4 (T006) chose the model (D8). This ticket gives every title in the catalogue one vector from the document of `SPEC §4.6`.

## Scope

**In**

- Migration for `embedding_models` (model id, dimension) and `title_embeddings` (title, model, vector, a hash of the document text, embedded-at), unique per title and model, with an HNSW cosine index on the vector.
- `buildDocument(title)` in `src/engine/document.ts`: a pure function that renders the `SPEC §4.6` document from a title and its genres, keywords, people, countries and networks. A missing field drops its label; the output never contains `undefined` or an empty `Genres:` line.
- `src/sources/embeddings.ts`: the client for the provider recorded in D8, sending documents in batches and parsing the response with a Zod schema that checks the vector length against the model's dimension.
- `src/jobs/embed.ts`, registered as `embed`: embeds every title with no vector for the current model, and every title whose document hash has changed. It records a `job_runs` row with counts (embedded, re-embedded, unchanged, failed).
- A recorded or synthetic provider response under `fixtures/embeddings/`, and synthetic vectors for the fixture titles, loaded by `pnpm db:seed:fixtures`.
- `embed` added to the schedule definition T013 created, after `enrich` and `expand` (`SPEC §10.4`). The `scheduler` container runs it; this ticket adds no unit file and no host timer.

**Out**

- Nearest-neighbour queries for scoring (T025). Vectors for curator picks at ingest (T034). Any second provider or a local model.

## Notes

- Take the model id, dimension and environment variable name from `SPEC §11` D8 and T006's report. Do not choose a model in this ticket.
- Check the current pgvector documentation for the HNSW index syntax and the cosine operator class, and the Drizzle documentation for its vector column type. Check the provider's documentation for batch size and rate limits.
- Synthetic fixture vectors should form a few clear groups, so T021 to T023 can test against them.
- AC6 is the first PLAN M2 exit criterion. It needs the real embedding key, T016's full pool and T015's `ratings` job to have run on the same local database.

## Acceptance criteria

- [ ] **AC1**: The tables and the index exist.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "\d title_embeddings"` shows a vector column with the D8 dimension, the unique constraint on title and model, and an `hnsw` index using the cosine operator class.
- [ ] **AC2**: The document matches `SPEC §4.6`.
  - _Verify (unit):_ `buildDocument` tests compare a fixture film and a fixture series with their expected text line by line; a title with no tagline, keywords or network yields no empty label and no `undefined`.
- [ ] **AC3**: The job is idempotent and spends nothing on a second run.
  - _Verify (unit):_ `src/jobs/embed.test.ts` runs the job twice on the seeded fixtures with a mocked client: `title_embeddings` counts are equal before the second run and after it, and the second run makes zero client calls.
- [ ] **AC4**: Only a changed document is re-embedded.
  - _Verify (unit):_ after changing one fixture title's overview, the next run calls the client for that title alone and updates its hash; every other row keeps its embedded-at value.
- [ ] **AC5**: A bad provider response is rejected and leaves existing vectors in place.
  - _Verify (unit):_ a fixture response with a wrong-length vector fails to parse, `job_runs` records a failure, and the vectors stored before the run are unchanged.
- [ ] **AC6**: The pool holds at least 20,000 embedded titles with IMDb ratings.
  - _Verify (cli):_ `pnpm job embed` exits 0 with the real key. _Verify (db):_ the count of `titles` that have both a `title_embeddings` row for the D8 model and an `imdb_ratings` row is at least 20,000; the count of `titles` with no vector is 0 or explained in the report.
- [ ] **AC7**: The job is on the schedule.
  - _Verify (code):_ the schedule definition T013 created lists `embed` after `enrich` and after each `expand` entry.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
