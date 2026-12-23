---
id: T014
title: Install the addon on the account and place the row
type: chore
milestone: M1
epic: E3
depends_on: [T013]
serial: [host, deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §2.3", "SPEC §8.2", "SPEC §9.4", "SPEC §10.8", "SPEC §11"]
skills: []
---

# T014: Install the addon on the account and place the row

## Context

The last step of the walking skeleton: the production addon installed on the Stremio account, its row where D10 put it, and the daily loop proven from a real watch to a changed row.

## Scope

**In**

- Installing the production addon URL on the account with the Stremio MCP, and ordering it per decision D10.
- A check that the row is present on each client the household uses.
- A sign-out and sign-in on any client that shows the row last. Addon order alone does not move a row on a client that keeps its own saved row order: it adds new rows at the end.
- The end-to-end loop of `SPEC §9.4` check 1, observed across one real day.
- An "Installing the addon" section in `deploy/README.md`, written for any household: how to build the addon URL, how to install it, how to reinstall it after a token rotation, and the note that addon changes reach every device signed in to the account.
- A note in `.private/infra/` of when the addon was installed on the maintainer's account and at which position.

**Out**

- Removing the Trakt addons (T041). More rows (T031, T036).

## Notes

- The addon URL contains `ADDON_TOKEN`. It is passed to the install tool and written nowhere else: not in the report, not in `deploy/README.md`, not in a commit.
- The addon's id is the one in the production configuration (`SPEC §10.8`); the default is in `SPEC §8.2`. Read it from the manifest; do not assume it.
- `stremio_list_addons` returns every addon's `transportUrl`, and a stream addon's URL can contain a debrid key. Report only the addon names and positions.
- Reordering affects the whole household's board. Change only this addon's position.
- The row is the one T011 writes: `for-us` for a household of two or more viewers.
- The title watched for AC4 is part of the watch history. It is checked in the database and never named in the report.

## Human steps

1. Approve the install and the new position.
2. List the Stremio clients the household uses. On each, confirm the row is visible and say roughly where it sits. If it is last, sign out and back in, then look again.
3. Watch something from the row, or anything else, as normal. The next morning, confirm it has gone from the row.

## Acceptance criteria

- [ ] **AC1**: The addon is installed at the agreed position.
  - _Verify (stremio):_ `stremio_list_addons` lists the addon under the id its manifest reports; its position matches D10. Names and positions only in the evidence.
- [ ] **AC2**: Stremio reads the row from production.
  - _Verify (stremio):_ `stremio_get_addon_manifest` succeeds for the production URL and lists the row's catalog. _Verify (api):_ `curl -s https://<host>/<token>/catalog/<type>/<id>.json` returns at least 20 items (`stremio_browse_catalog` covers Cinemeta only). The report gives the count and no title.
- [ ] **AC3**: The row is on every client the household uses.
  - _Verify (human):_ the user names the clients and confirms the row on each.
- [ ] **AC4**: A watched title leaves the row by the next morning with no manual step.
  - _Verify (human):_ the user confirms a title was played today and tells the orchestrator which. _Verify (host):_ after the next scheduled `sync` and `rebuild`, a query on the production database shows the title in `library_items` and absent from the latest run's items. The evidence shows the two row counts, with the id replaced by `<tt>`.
- [ ] **AC5**: No row title is already in the library.
  - _Verify (host):_ a join of the latest run's items to `library_items` on the production database returns no rows.
- [ ] **AC6**: The guide covers installation, and the token is written nowhere it should not be.
  - _Verify (code):_ `deploy/README.md` has the "Installing the addon" section with `<host>` and `<token>` placeholders; `git grep -n -E "[0-9a-f]{64}"` returns nothing; the report shows `<token>` in every URL.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
