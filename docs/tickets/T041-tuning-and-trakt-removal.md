---
id: T041
title: Tuning on four weeks of use, and removing Trakt
type: chore
milestone: M5
epic: E8
depends_on: [T036, T037, T038]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §9.2", "SPEC §9.3", "SPEC §9.4", "SPEC §6.4", "SPEC §6.6", "SPEC §1.5", "SPEC §10.5"]
skills: []
---

# T041: Tuning on four weeks of use, and removing Trakt

## Context

Every parameter so far was tuned against the backtest alone. Four weeks of real impressions on the maintainer's production instance show which rows get opened. This ticket tunes on that evidence and proves `SPEC §9.3` and `SPEC §9.4` on that instance. Its last step is housekeeping on the maintainer's own Stremio account: removing the old rating-based recommendation addons (Trakt, `SPEC §1.5`). That step is no part of the product: another household has nothing to remove.

## Scope

**In**

- A wait until `impressions` covers 28 consecutive days of production use with the picks row and the Dismiss page live.
- A baseline: conversion per row per week and the `SPEC §9.3` measure, read from the Stats page (T038), and a backtest report on the current parameters.
- Tuning by editing values in `src/engine/params.ts` only: the weights of `SPEC §6.4`, `shared_bonus`, the decay, cooldown and exploration values of `SPEC §6.6`, `mmr_lambda`, `watchlist_cap`, and the two values T037 added. `SPEC.md` is updated to match.
- After the tuned parameters deploy: one full week of conversion figures, beside the baseline.
- `SPEC §9.3` and the five checks of `SPEC §9.4`, verified on the maintainer's production instance.
- A new row in `SPEC §11` with the before and after numbers, as ratios.
- Last, and outside the product: the maintainer removes the Trakt addons from their own account.

**Out**

- New signals or changed formulas: escalate, and a new ticket follows. Repairing Trakt (`SPEC §2.2`).

## Notes

- Four weeks from one household is a small sample, and the tuned values ship as defaults to every instance. Make few changes and give a reason for each. A change that lowers recall@100 for any viewer does not merge, whatever the conversions suggest (`PLAN §2`, principle 2).
- If the `SPEC §9.3` measure is under one in three, report the ticket `BLOCKED` with the per-row figures. The old addons stay installed.
- Check 3's return bound needs 55 days from a title's first impression, more than this ticket's four weeks. Verify it over the whole impression history since T029 deployed, beside T029's simulated-date test.
- Check 5 is run by failing an upstream on purpose: one job with an invalid key. The catalog must serve the same rows afterwards.
- The report is public. It gives counts and ratios, never a title, a viewer's name or a hostname. It names addons by name and id and never prints another addon's `transportUrl`: stream addons commonly carry a debrid key in their URL (`SPEC §10.5`).
- The orchestrator deploys the tuned parameters with `deploy/update.sh` on the production host after approval.

## Human steps

1. Use Stremio as usual for four weeks. Use the Dismiss page whenever a row shows something wrong.
2. Approve the deploy of the tuned parameters.
3. For check 1: play any title from one of our rows for a few minutes, and tell the orchestrator which one. The report will not name it.
4. For check 4: confirm on the TV that _This Week's Picks_ shows a pick with its reason.
5. When the orchestrator reports every other criterion passed: uninstall the Trakt addons from your own Stremio account, then confirm on the TV that their rows are gone and ours remain.

## Acceptance criteria

- [ ] **AC1**: Four weeks of real impressions exist.
  - _Verify (host):_ a query on `impressions` counts 28 distinct days within the last 28.
- [ ] **AC2**: The tuned parameters are justified by numbers.
  - _Verify (backtest):_ `pnpm backtest` before and after: both report tables (engine and three baselines, per viewer, with viewers shown as `viewer 1`, `viewer 2`); after tuning `SPEC §9.2` is met and recall@100 is no lower for any viewer. The report also gives conversion per row for the four weeks before and the first full week after. _Verify (code):_ `git diff --stat main` shows changes in `src/engine/params.ts` and `docs/SPEC.md` only, and the two files agree.
- [ ] **AC3**: `SPEC §9.3` holds in production.
  - _Verify (host):_ the Stats page's trailing four-week measure is at least one in three; the report quotes the two counts.
- [ ] **AC4**: `SPEC §9.4` checks 1, 2 and 3 pass in production.
  - _Verify (host):_ after the next `sync` and `rebuild`, a query for the title from human step 3 in the latest run's rows returns 0. Every library title first played in the last 28 days either has an audience a person gave or is asked about on the home page: none has any other. At least one title has entered cooldown, and no title in the impression history was shown again inside `cooldown_days`, apart from a pick of the curator run then current (`SPEC §6.6`). Each result is reported as a count.
- [ ] **AC5**: `SPEC §9.4` checks 4 and 5 pass in production.
  - _Verify (human):_ the user confirms step 4. _Verify (host):_ `docker compose run --rm -e TMDB_API_KEY=invalid app job enrich` exits non-zero and writes a failed `job_runs` row; the first row's catalog returns the same ids before and after, shown as two equal checksums.
- [ ] **AC6**: On the maintainer's account, the Trakt addons are gone and ours remains.
  - _Verify (stremio):_ `stremio_list_addons` lists no addon whose name contains "Trakt" and still lists the configured addon id (`community.stralgo` by default); the evidence shows names and ids only, and no `transportUrl`. _Verify (human):_ the user confirms step 5.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
