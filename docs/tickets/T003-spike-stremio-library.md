---
id: T003
title: "Spike S1: Stremio library from a server"
type: chore
milestone: M0
epic: E2
depends_on: [T001]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §1.2", "SPEC §1.3", "SPEC §4.4", "SPEC §10.5", "SPEC §11"]
skills: ["zod4"]
---

# T003: Spike S1: Stremio library from a server

## Context

Everything rests on reading the library, including removed items, with a stored auth key and no interactive login. Stremio's account API is unofficial; this spike pins down its shapes before the schema (T008) and the sync job (T009) depend on them.

## Scope

**In**

- `src/sources/stremio.ts`: `fetchLibrary(authKey)` posting to `https://api.strem.io/api/datastoreGet` with `{ authKey, collection: "libraryItem", all: true }`, and a Zod schema for the library item and its `state`.
- `STREMIO_AUTH_KEY` added to `src/env.ts` as optional (required only by jobs that sync).
- A throwaway script `scripts/spike-s1.ts` that fetches the library, writes the raw payload to `.private/stremio/library-<date>.json`, and prints counts only: total, by type, removed, flagged watched, items whose `_id` is not a `tt` id.
- A decoder for `state.watched` (the watched-episodes bitfield), with a unit test on a synthetic bitfield in the real encoding. The script also decodes one real series, chosen by the user, and prints its episode list for a check by hand against the Stremio app.
- A synthetic fixture `fixtures/stremio/library.json`: about 30 invented items covering every engagement kind in `SPEC §5.1`, in the real shape.
- `SPEC §1.3` rewritten with the confirmed shape, and a new line in `SPEC §11` recording the key's observed lifetime and the fallback chosen.

**Out**

- Database writes (T009). Anything that writes to the Stremio account: this client is read-only and never calls `datastorePut`.

## Notes

- The `stremio-mcp` source (`account.py`, `api.py`) shows the request shape and the state fields it reads. Use it as a reference, not a dependency.
- Record how non-`tt` ids look (YouTube channels, local files) and state the rule for skipping them.
- The auth key grants full account access. It never appears in output, logs, the report or a fixture.
- The capture is a real watch history. The report gives counts and shapes only. No real title goes into the report, a fixture or a test; the series used for the bitfield check is named only in the terminal and in `.private/`.
- T009 uses the counts this spike prints as its reference, so the report states the total and the removed count.

## Human steps

1. Put the Stremio auth key in the local `.env` as `STREMIO_AUTH_KEY` (the same key `stremio-mcp` uses in its `auth.json`).
2. In the Stremio app, open one series you have partly watched and tell the implementer which episodes show as watched, so the bitfield decoder can be checked.
3. After the spike, say whether any device was signed out or behaved oddly while the script ran.

## Acceptance criteria

- [ ] **AC1**: The script fetches the full library, including removed items.
  - _Verify (cli):_ `pnpm tsx scripts/spike-s1.ts` writes one file under `.private/stremio/` and prints a total equal to the number of items in that file (`jq length`), with a removed count above zero.
- [ ] **AC2**: The schema parses every real item, and rejects a broken one.
  - _Verify (unit):_ `src/sources/stremio.test.ts` parses `fixtures/stremio/library.json`; a test with `state.duration` as a string fails to parse. _Verify (cli):_ the spike script reports zero parse failures against the real payload.
- [ ] **AC3**: The bitfield decoder matches the app.
  - _Verify (unit):_ the decoder test passes. _Verify (human):_ the user confirms the decoded episode list for the chosen series; the report records the confirmation and no title.
- [ ] **AC4**: Nothing private is tracked by git.
  - _Verify (code):_ `git status --short` shows nothing under `.private/`; `git grep -n -i "authKey\s*[:=]\s*['\"][a-z0-9]"` returns nothing.
- [ ] **AC5**: The decision is recorded.
  - _Verify (code):_ `SPEC §1.3` lists the confirmed fields, and `SPEC §11` has a row for the auth key's lifetime with the evidence.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
