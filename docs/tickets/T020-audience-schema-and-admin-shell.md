---
id: T020
title: Audience schema and the admin shell
type: feat
milestone: M2
epic: E5
depends_on: [T012]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §1.2", "SPEC §4.5", "SPEC §8.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.8"]
skills: []
---

# T020: Audience schema and the admin shell

## Context

The household shares one Stremio library, so nothing records who watched what (`SPEC §1.2`). This ticket adds the table that holds each title's audience, a non-empty set of the configured viewers (`SPEC §4.5`), and the empty admin area that the Label page (T021) and every later admin page plug into.

## Scope

**In**

- Migration for `title_audiences`: one row per title per viewer, with a foreign key to `viewers`, `source` (`guess`, `auto` or `manual`), `confidence` (nullable) and decided-at. Unique on title and viewer. A title's audience is the set of its rows; every row of one title carries the same source.
- Migration for `external_watches`: one row per title per viewer who saw the title outside Stremio, with created time. Unique on title and viewer, with a foreign key to each. T021 writes it for library titles and T037 for any title.
- Data-access functions in `src/db/`: read a title's audience and its source; write a guess or an automatic audience; write a manual audience. Each write replaces the title's whole set in one transaction and rejects an empty set. The first two never change a title whose source is `manual` (`SPEC §4.5`).
- The single-viewer rule in the read function: with one active viewer, every title's audience is that viewer, and the table is neither read nor written.
- `src/admin/`: a `hono/jsx` layout (title, viewport meta, navigation) and an index page at `GET /{token}/admin/` showing three counts: library titles, titles with a manual audience, titles waiting in the queue (source `guess`, or no row). With one viewer configured the index shows the library count alone.
- The admin routes mounted under the token guard T012 built. A wrong or missing token returns 404 with an empty body, as for the catalog.
- Admin responses send `Cache-Control: no-store` (`SPEC §8.1`).

**Out**

- The Label page, guesses and the labelling itself (T021). The attribution engine and the queue (T023). The Rows page (T031), Dossier (T032), Dismiss (T037) and Stats (T038) pages. The navigation links only to pages that exist.

## Notes

- `source = guess` means a proposed audience awaiting an answer. Until answered, profiles count such a title for every viewer at half weight (`SPEC §4.5`); T022 applies that rule.
- `viewers` already exists (T008) and is filled from `config.json` at start-up (`SPEC §10.8`). An audience shared by several viewers is several rows. There is no enum of audiences and no pseudo-viewer for "everyone".
- Nothing here names a viewer or assumes how many there are. Tests run with the two-viewer example configuration and with the single-viewer one (`INSTRUCTIONS §3`).
- A viewer removed from configuration is deactivated, never deleted (`SPEC §4.5`), so the foreign key does not cascade. The read function returns active viewers only.
- Check the current Hono documentation for `hono/jsx` server rendering and route grouping. Keep the pages free of client-side JavaScript.
- The token never appears in a rendered page's logs or in the report (`SPEC §10.5`). Links inside admin pages are relative.

## Acceptance criteria

- [ ] **AC1**: The table exists and rejects bad values.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "\d title_audiences"` shows the columns, the foreign key and the unique constraint. Inside `BEGIN; … ROLLBACK;`, an insert with source `nobody` fails, an insert for a viewer id that does not exist fails, a second row for the same title and viewer fails, and rows for one title with two different viewers succeed. The foreign keys and the unique constraint hold on `external_watches` too.
- [ ] **AC2**: A manual audience survives the engine.
  - _Verify (unit):_ `src/db/audiences.test.ts` against local Postgres: after a manual write, the automatic write and the guess write leave the title's rows unchanged; on a `guess` title the automatic write replaces the set; a manual write replaces any set; a write with no viewers is rejected and changes nothing.
- [ ] **AC3**: The audience reads correctly for one viewer and for two.
  - _Verify (unit):_ with Alex and Sam configured, a title with rows for the two of them reads as that set, and a title with no rows reads as unlabelled. With Alex alone configured, every title reads as Alex and `title_audiences` stays empty.
- [ ] **AC4**: The admin index answers behind the token.
  - _Verify (api):_ `curl -i http://localhost:5020/<token>/admin/` returns `200`, `Content-Type: text/html` and the three counts for the seeded fixtures. Started with the single-viewer configuration, the same request returns `200` with the library count and no label or queue count.
- [ ] **AC5**: A wrong token gives nothing away.
  - _Verify (api):_ `curl -i http://localhost:5020/<64 wrong hex chars>/admin/` returns `404` with `Content-Length: 0`; the valid path still returns `200`.
- [ ] **AC6**: Admin pages are uncached and usable on a phone.
  - _Verify (api):_ the AC4 response carries `Cache-Control: no-store` and its body contains a `viewport` meta tag; `curl -i http://localhost:5020/<token>/manifest.json` still carries the `SPEC §8.1` cache header.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
