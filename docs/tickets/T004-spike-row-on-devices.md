---
id: T004
title: "Spike S2: a row on every device from the production host"
type: chore
milestone: M0
epic: E2
depends_on: [T001]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §1.6", "SPEC §2.3", "SPEC §8.1", "SPEC §8.2", "SPEC §10.6", "SPEC §11"]
skills: []
---

# T004: Spike S2: a row on every device from the production host

## Context

The product is rows on the home board. Before building anything behind them, this spike proves a catalog served from the production host over HTTPS reaches every device, and answers the three layout questions the spec leaves open: D6 (hostname), D9 (mixed or per-type catalogs) and D10 (position relative to Cinemeta).

## Scope

**In**

- A throwaway Hono app under `spike/s2/` serving, under a random path token:
  - a manifest with three catalogs: `spike-movies` (type `movie`), `spike-series` (type `series`) and `spike-mixed` (type `movie`, containing films and series);
  - each catalog with 30 hard-coded IMDb ids of well-known public titles, a `description` on every meta, and `Cache-Control` headers as in `SPEC §8.1`.
- A temporary compose project for it on the production host. The committed spike compose file is generic: the app listens on `127.0.0.1:8080`. The host's network and ingress settings go in an override file under `deploy/local/`, which is git-ignored. Both are removed when the spike ends unless T013 follows immediately.
- One HTTPS ingress rule for the chosen hostname on the host's tunnel or reverse proxy.
- Installing the spike addon on the account, and trying to move it above Cinemeta with the Stremio MCP's reorder tool.
- A findings table in the report: for each client (TV, phone, desktop, web), whether each catalog shows, where it sits on the board, whether series inside `spike-mixed` open correctly, where `description` is visible, and how long a changed catalog takes to appear.
- `SPEC §11` rows D9 and D10 filled in. Row D6 records only that the hostname is decided and private. `SPEC §2.3` and `§8.2` adjusted if D9 chooses per-type catalogs.
- The hostname, the ingress rule and every other change to the host written into `.private/infra/`.

**Out**

- The real addon routes (T012) and the permanent deployment (T013).

## Notes

- D6 is the production hostname. It is recorded in `.private/infra/` and never in `SPEC.md`, a ticket, a report or a commit. Evidence shows `<host>`.
- The hard-coded ids are chosen without reference to the watch history.
- Cinemeta is a protected addon. If it cannot be moved or outranked, record that and the best position achieved.
- To measure caching, change the first title in a catalog, note the time, and check each client until it shows.
- Uninstall the spike addon at the end so the account is left as it was found, apart from anything T013 will reuse.
- Report evidence must not include any other addon's `transportUrl`.

## Human steps

1. Choose the public hostname (D6), on a domain you control.
2. Approve the orchestrator's commands on the production host: the temporary compose project and the ingress rule. The tunnel's or proxy's dashboard login may be needed.
3. Look at the home board on the TV, the phone, the desktop app and the web client. For each, report what the findings table asks.

## Acceptance criteria

- [ ] **AC1**: The spike manifest is reachable over HTTPS, and only with the token.
  - _Verify (api):_ `curl -i https://<host>/<token>/manifest.json` returns `200` with three catalogs; the same path with a wrong token returns `404`.
- [ ] **AC2**: Stremio accepts the addon and returns its catalogs.
  - _Verify (stremio):_ `stremio_get_addon_manifest` succeeds for the URL; after install, `stremio_browse_catalog` returns 30 items for each catalog.
- [ ] **AC3**: Every client has been observed.
  - _Verify (human):_ the findings table has a filled row for TV, phone, desktop and web.
- [ ] **AC4**: The three decisions are recorded, and the hostname is private.
  - _Verify (code):_ `SPEC §11` rows D9 and D10 read "Decided" with a one-line reason each; D6 reads "Decided" and names no hostname. `git grep -n -F "<host>"`, run with the real hostname, returns nothing; `.private/infra/` holds the hostname and the changes made to the host.
- [ ] **AC5**: The spike is cleaned up.
  - _Verify (stremio):_ `stremio_list_addons` no longer lists the spike addon. _Verify (host):_ `docker ps` shows no spike container, or the report states T013 is reusing it.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
