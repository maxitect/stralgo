---
id: T031
title: "`rebuild` on the real engine, reasons, and tuning to the exit criterion"
type: feat
milestone: M3
epic: E6
depends_on: [T023, T028, T029, T030, T045]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §2.3", "SPEC §6.8", "SPEC §6.9", "SPEC §8.2", "SPEC §8.3", "SPEC §9.2", "SPEC §9.4", "SPEC §10.4", "SPEC §10.6", "SPEC §10.8", "SPEC §11"]
skills: []
---

# T031: `rebuild` on the real engine, reasons, and tuning to the exit criterion

## Context

The engine exists as pure functions and a backtest figure. This ticket puts it on the home board: `rebuild` stops using the naive ranking of T011, the rows carry reasons, the parameters are tuned to `SPEC §9.2`, and the M3 exit criteria in PLAN §3 are checked.

## Scope

**In**

- `src/jobs/rebuild.ts`: loads candidates with vectors and ratings, the library, audiences and impressions; calls `assembleRows` with the configured viewers and today's date in the configured timezone; writes one complete recommendation run. Dismissals and curator picks are passed empty until T037 and T036.
- `recommendation_items`: each row gets its position, the score breakdown and the reason.
- Reason text per `SPEC §6.9`, built in `src/engine/rows.ts` from the breakdown and the exemplars: up to `reason_exemplars = 3` liked titles, and X alone in _Because You Watched_. The curator's sentence is T036.
- Manifest (T012): catalogs built from the configuration, in the order of `SPEC §2.3` and shaped per D9: the _For Us_ film and series rows when two or more viewers are configured, a film row and a series row _For {viewer}_ per viewer in configuration order, and _Because You Watched_. A single-viewer household gets the two _For You_ rows and no shared row. Names come from the `rows` setting, with the defaults of `SPEC §10.8`. Catalog ids use the row's stable id, never a display name. They replace the M1 rows.
- Catalog route: `description` is the stored reason.
- Admin Rows page at `/{token}/admin/rows` (`SPEC §8.3`): the latest run, each row with position, title, total score, every breakdown component and the reason. The page lists whatever rows the run holds, under their configured names.
- Tuning: adjust values in `src/engine/params.ts` against `pnpm backtest` until the `SPEC §9.2` criterion holds for every viewer. Update the values in `SPEC §5` and `§6` and the engine result in D11.
- `src/engine/rows.simulation.test.ts`: the date simulation of T029, rerun on the full assembly with diversity and exploration on.
- A deploy to the production host by the orchestrator, through `deploy/update.sh`, after the user approves.

**Out**

- _This Week's Picks_ (T036). Dismiss (T037). Stats (T038). Tuning on live impressions (T041).

## Notes

- The index marks this ticket as migration-free, so the breakdown and reason columns must exist from T011. If they do not, stop and report.
- Keep the naive ranking function: it is the TMDB baseline in the backtest. Only `rebuild` stops calling it.
- A failed rebuild leaves the previous run as the latest successful one and records the failure in `job_runs`.
- Tuning on 15 hidden titles per viewer overfits easily. One parameter set serves every viewer and ships as code for every household. Keep a change only if it helps at least one viewer and hurts none. List every setting tried, with its recall figure per `viewer-<n>`, in the report (`pnpm backtest --anonymise`).
- If the best baseline's recall@100 is 0 for a viewer, the relative criterion is undefined. Escalate to the user.
- Before deploying, the orchestrator confirms production has what the engine reads: the embedded pool, ratings, audiences, and a schedule entry for every job that precedes `rebuild` in `SPEC §10.4`. A missing entry is added to the schedule definition in this PR. Anything changed on the host is written into `.private/infra/`.
- The deploy is `deploy/update.sh` on the production host (`SPEC §10.6`), followed by one `rebuild` run through the compose project. The orchestrator states the exact commands first.
- No row name, viewer or timezone is written in `src/`. AC2 is the single-viewer exit criterion of PLAN M3.
- Reports are public: evidence from production gives counts and shapes, with no real title, name, hostname or address.
- New catalogs may need the addon reinstalled on each device; check what T004 recorded about manifest caching.

## Human steps

1. Approve the deploy when the orchestrator lists its commands.
2. Open Stremio on the TV. Confirm the rows appear in the order of `SPEC §2.3` and that a title's reason is visible where T004 found `description` shown. If the rows are missing, reinstall the addon from its URL and look again.
3. On each of the next three mornings, after the daily `rebuild` has run, open the Rows page on your phone and read every row. Tell the orchestrator each day: does any row look stuck (the same titles in the same order as yesterday), and is any title plainly wrong for its row?

## Acceptance criteria

- [ ] **AC1**: `rebuild` writes a complete run from the engine, and a watched title leaves every row (`SPEC §9.4` check 1).
  - _Verify (db):_ after `pnpm job rebuild` on the fixture database, with Alex and Sam configured, the latest run has seven rows (the two shared rows, two per viewer, and _Because You Watched_) of at most 40 items, no title in two rows, and no item with a null breakdown or reason. Append a `library_snapshots` row that marks one placed fixture title as watched, rerun, and `select count(*)` for that title in the new run returns 0.
- [ ] **AC2**: With one viewer configured, `rebuild` on the fixture database produces the _For You_ rows and _Because You Watched_ and no shared row.
  - _Verify (cli):_ with the single-viewer `config.json` on a fresh fixture database, `pnpm job rebuild` exits 0. _Verify (db):_ the latest run holds exactly three rows. _Verify (api):_ `curl -s http://localhost:5031/<token>/manifest.json` lists two rows named "For You" (`movie` then `series`) and one "Because You Watched"; with the two-viewer configuration it lists "For Us" twice, "For Alex" twice, "For Sam" twice and "Because You Watched" in that order; with `rows.shared` overridden in the configuration the manifest shows the override.
- [ ] **AC3**: The reason reaches the catalog and the Rows page.
  - _Verify (api):_ `curl -i http://localhost:5031/<token>/catalog/<type>/<id>.json` returns metas whose `description` equals the stored reason, one in a _For Us_ or viewer row starting "Because you liked" and one in _Because You Watched_ starting "Because you watched". A unit test covers a reason with one, two and three titles, and a shared row that names a title from each viewer. `curl -i http://localhost:5031/<token>/admin/rows` returns 200 with each breakdown component named and one section per row of the run; a wrong token returns 404. _Verify (code):_ `grep -rnE "For Us|For You|Europe/" src --include=*.ts --include=*.tsx --exclude=*.test.*` returns no match outside `src/config.ts`.
- [ ] **AC4**: The backtest criterion of `SPEC §9.2` is met for every viewer.
  - _Verify (backtest):_ `pnpm backtest --anonymise`: engine recall@100 is at least 1.5 times the best baseline's for each configured viewer, and is not below the figure in the report of the previous merged ticket. D11 holds the final numbers, and every changed parameter has the same value in `params.ts` and `SPEC.md`.
- [ ] **AC5**: `SPEC §9.4` checks 2 and 3 pass locally.
  - _Verify (cli):_ insert a `library_snapshots` row for an embedded fixture title with no audience, run `pnpm job attribute`, and the title has a `title_audiences` row or a queue entry. _Verify (unit):_ `src/engine/rows.simulation.test.ts` passes: a title shown ten days and never opened disappears and returns no sooner than 45 days later.
- [ ] **AC6**: Production serves the engine's rows.
  - _Verify (host):_ after the approved deploy through `deploy/update.sh`, the `rebuild` run exits 0 inside the 768 MB cap and `job_runs` shows it successful. _Verify (api):_ `curl -s https://<host>/<token>/catalog/<type>/<id>.json` for each new catalog returns at least 20 metas with a non-empty `description`.
- [ ] **AC7**: The user reads the Rows page on three consecutive days and reports no row that looks stuck.
  - _Verify (human):_ the user's three daily answers, quoted with any title or name removed. _Verify (host):_ for each row, the top 20 of each daily run differs from the previous day's run in at least one title or position.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
