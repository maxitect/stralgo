---
id: T005
title: "Spike S3: TMDB and IMDb ingestion"
type: chore
milestone: M0
epic: E2
depends_on: [T003]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §4.1", "SPEC §4.2", "SPEC §4.3", "SPEC §6.1", "SPEC §10.6", "SPEC §10.8", "SPEC §10.9"]
skills: ["zod4"]
---

# T005: Spike S3: TMDB and IMDb ingestion

## Context

Stremio speaks IMDb ids, TMDB holds the metadata, and IMDb's datasets hold the ratings. This spike proves the three join cleanly for the real library, and that the data the eligibility rules need actually exists, before the schema (T008) is designed around it.

## Scope

**In**

- `src/sources/tmdb.ts`: a client with Zod schemas for find-by-IMDb-id, film details, series details (with keywords, credits, release dates and external ids appended in one request where the API allows), recommendations and similar. The language and region of a request are parameters, filled from configuration by the caller.
- `src/sources/imdb.ts`: a streaming reader for the ratings dataset that never holds the whole file in memory.
- `TMDB_API_KEY` added to `src/env.ts` as optional.
- A throwaway script `scripts/spike-s3.ts` that, for every `tt` id in the S1 capture:
  - resolves it to a TMDB id and fetches details;
  - looks up its IMDb rating and votes;
  - works out the "watchable at home" date per `SPEC §6.1`, using the configured `releaseRegions`;
  - writes the responses to `.private/tmdb/` and prints a coverage summary only.
- Recorded, trimmed responses for five well-known public titles under `fixtures/tmdb/`, and a 200-line sample of the ratings file under `fixtures/imdb/`, for later unit tests.
- Findings in the report: mapping coverage and the misses by kind; share of titles with keywords; share of films with a usable home-release date and what the fallback does for the rest; the ratings file's size, row count, and the time and peak memory to stream it under the `scheduler` memory size of `SPEC §10.6`; TMDB's rate limit as observed.
- `SPEC §4.1`, `§4.3` and `§6.1` corrected where the real data disagrees with them.

**Out**

- Tables and jobs (T008, T010, T015). Catalogue expansion beyond the library (T016).

## Notes

- Check TMDB's current documentation for endpoint names, the `append_to_response` limit and attribution requirements. Check IMDb's current dataset page for the URL and licence terms; the datasets are for personal, non-commercial use (`SPEC §10.9`).
- Nothing in the client or the script names a country or a language. The script reads both from `config.json`.
- The five fixture titles are chosen without reference to the watch history.
- Some library items are very new releases. A TMDB miss for one of those is a finding, to be reported with the title's age and without its name.
- Run the memory measurement inside a container whose `--memory` is the `scheduler` size in `SPEC §10.6`, since jobs run in that container.

## Human steps

1. Create a free TMDB account and API key; put it in the local `.env` as `TMDB_API_KEY`.

## Acceptance criteria

- [ ] **AC1**: Mapping coverage is measured, and at least 95% of `tt` ids resolve.
  - _Verify (cli):_ `pnpm tsx scripts/spike-s3.ts` prints resolved and unresolved counts; the report lists the unresolved by kind.
- [ ] **AC2**: Every schema parses its real responses.
  - _Verify (cli):_ the script reports zero parse failures. _Verify (unit):_ `src/sources/tmdb.test.ts` parses each file under `fixtures/tmdb/`.
- [ ] **AC3**: The ratings file streams within the memory size.
  - _Verify (cli):_ `docker run --rm --memory=<scheduler size from SPEC §10.6> … job spike-imdb` completes and prints row count, seconds and peak RSS.
- [ ] **AC4**: The home-release rule is answerable.
  - _Verify (cli):_ the script prints, for films, the share with a type 4, 5 or 6 release date in the configured release regions and the share relying on the `film_home_window_days` fallback. A run with a different `releaseRegions` in the configuration prints different shares.
- [ ] **AC5**: The spec matches the data.
  - _Verify (code):_ the report's "Decisions recorded" lists each `SPEC` section edited, or states none needed editing.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
