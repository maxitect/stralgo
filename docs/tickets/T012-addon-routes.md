---
id: T012
title: "Addon routes: token guard, manifest, catalog, health"
type: feat
milestone: M1
epic: E3
depends_on: [T011, T004]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §1.6", "SPEC §2.3", "SPEC §8.1", "SPEC §8.2", "SPEC §10.5", "SPEC §10.8"]
skills: ["zod4"]
---

# T012: Addon routes: token guard, manifest, catalog, health

## Context

The HTTP surface Stremio talks to. It reads the latest recommendation run and does nothing else, so it stays fast and keeps working when every upstream service is down.

## Scope

**In**

- `src/addon/`: Hono routes for `SPEC §8.1`:
  - a middleware comparing the first path segment with `ADDON_TOKEN` in constant time, answering `404` with an empty body on a mismatch;
  - `manifest.json`, with `id` and `name` from configuration, built from a single row definition list (`src/addon/rows.ts`) so later tickets add a row in one place. Each definition has a fixed row id, a display name taken from the configured `rows`, and a rule saying whether the row applies to the household. A row that does not apply is absent from the manifest (`SPEC §2.3`). Catalog types follow decision D9;
  - the catalog route, with and without `skip`, mapping `recommendation_items` to meta previews per `SPEC §8.2`;
  - the cache and CORS headers of `SPEC §8.1`.
- `GET /health` extended to report the age of the latest successful run and the last outcome of each job, read from `job_runs`. No token, and no title or viewer data.
- Request logging with the token replaced by `<token>`.
- Zod schemas for the manifest and the meta preview, used to build the responses and in tests.

**Out**

- Admin pages (T020). Impression logging in the catalog route (T029). Rows beyond the one T011 writes (T031, T036).

## Notes

- Read the manifest and catalog response format in the current `stremio-addon-sdk` documentation. The SDK is a reference; it is not a dependency (`SPEC §11` D5).
- `SPEC §8.2` names the Metahub poster URL for an IMDb id (`images.metahub.space/poster/medium/{tt}/img`). Confirm the pattern in current documentation and that it resolves for a well-known public title.
- The row list holds two definitions here: the shared row `for-us`, which applies with two or more active viewers and is named by `rows.shared`; and the viewer row `for-<slug>`, one per active viewer, named by `rows.viewer`, or by `rows.single` when there is one viewer. In this ticket a viewer row is listed only when it is the row T011 writes, so a two-viewer household sees one catalog.
- No source file under `src/addon/` contains a manifest id, an addon name or a row title. The defaults live in the configuration schema (T001).
- An unknown catalog id returns `200` with `{ "metas": [] }`, which is what Stremio clients expect.

## Acceptance criteria

- [ ] **AC1**: The token guards every addon route.
  - _Verify (api):_ `curl -i localhost:5012/<token>/manifest.json` returns `200`; with a wrong token, and with no token, `404` and an empty body; `/health` returns `200` without one.
- [ ] **AC2**: The manifest is valid, takes its identity from configuration, and lists only rows that apply.
  - _Verify (unit):_ `src/addon/manifest.test.ts` parses the response with the manifest schema and finds `resources: ["catalog"]`. With Alex and Sam it finds the `for-us` catalog named "For Us" and no other. With Alex alone it finds `for-alex` named "For You" and no `for-us`. With `addon.id`, `addon.name` and `rows.shared` overridden, the manifest carries the overridden values.
- [ ] **AC3**: The catalog serves the latest run in rank order with reasons.
  - _Verify (api):_ after `pnpm db:seed:fixtures && pnpm job rebuild`, `curl localhost:5012/<token>/catalog/<type>/for-us.json`, with `config.example.json`, returns metas whose ids match `recommendation_items` ordered by rank, each with `poster` and `description`.
- [ ] **AC4**: With no run, the catalog is empty and still `200`.
  - _Verify (unit):_ against an empty database the route returns `{ "metas": [] }`.
- [ ] **AC5**: Headers match the spec.
  - _Verify (api):_ the catalog response carries the `Cache-Control` value from `SPEC §8.1` and `Access-Control-Allow-Origin: *`.
- [ ] **AC6**: The token is absent from logs, and handlers make no upstream call.
  - _Verify (cli):_ the dev server's output after three catalog requests contains `<token>` and not the token value. _Verify (code):_ `grep -rn "sources/" src/addon` returns nothing.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
