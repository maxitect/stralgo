---
id: T036
title: "This Week's Picks row and curator picks in scoring"
type: feat
milestone: M4
epic: E7
depends_on: [T031, T034]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §2.3", "SPEC §6.1", "SPEC §6.3", "SPEC §6.8", "SPEC §6.9", "SPEC §7.2", "SPEC §7.3", "SPEC §9.4", "SPEC §10.8"]
skills: []
---

# T036: This Week's Picks row and curator picks in scoring

## Context

Stored picks (T034) reach the home board here: as the _This Week's Picks_ row of `SPEC §2.3`, as candidates for every other row, and as the curator component of the score. The curator is optional (`SPEC §7.2`), so the row exists only when it is enabled. The ticket closes M4, so it carries that milestone's exit criteria, proved on the maintainer's production instance.

## Scope

**In**

- `rebuild` loads the picks of the latest successful curator run and every valid pick of the last 4 weeks, and passes them to the engine.
- Engine: the curator component (`SPEC §6.3`) and the two curator exemptions in eligibility (`SPEC §6.1`) work on real picks. T026 and T027 built against an empty pick list; any part missing there lands here.
- Row assembly step 3 (`SPEC §6.8`): the row is filled from the current run, ordered by the score of each pick's audience (`score_us` for `us`, the viewer score for a viewer slug), after the median rule from T034 has removed off-taste picks. With one viewer every pick is that viewer's.
- A placed pick carries the curator's sentence as its reason in any row (`SPEC §6.9`).
- The manifest gains the catalog (or the two catalogs, per D9) for the row, in the position `SPEC §2.3` gives it: after _For Us_ when that row exists, first otherwise. Its name comes from configuration (`SPEC §10.8`).
- `curator.enabled` false: no picks catalog in the manifest, no picks row in a run, an empty pick list for the engine. Every other row is built as before.
- The admin Rows page shows the row with the curator component in each breakdown, and lists picks removed by the median rule.

**Out**

- Tuning `w_curator` (T041). The monitor ping for the curator run (T039).

## Notes

- Rows fill in the order of `SPEC §2.3`, so _For Us_ can take picks before this row is filled. Report how many it took in the first real run. If the picks row is left thin, escalate; do not change the fill order here.
- The backtest has no historical picks, so the curator component is zero for every hidden title. Expect numbers equal to those T031 recorded in D11.
- T004 and T014 recorded whether clients pick up a changed manifest or need a reinstall. Follow that record.
- When a run fails, the row keeps the last successful run's picks (`SPEC §7.2` step 5).
- This ticket stays in `review` for at least eight days: two Sunday runs must pass first.
- For the rating, the orchestrator shows the user one run's picks from the Rows page during the session, and the user answers one word per pick. The report records the three counts and no title.
- The orchestrator deploys with `deploy/update.sh` on the production host after approval.

## Human steps

1. Approve the deploy. Reinstall the addon if T014's notes say a manifest change needs it.
2. After the first scheduled Sunday run, open Stremio on the TV. Check that _This Week's Picks_ sits where `SPEC §2.3` places it among our rows and that a pick shows its reason.
3. Rate every pick of one run: "would watch", "maybe" or "no".
4. Leave the second Sunday run alone. It must succeed unattended.

## Acceptance criteria

- [ ] **AC1**: The engine orders, exempts and filters picks as specified, for two viewers and for one.
  - _Verify (unit):_ `src/engine/rows.test.ts`, with Alex and Sam: picks are ordered by their audience's score; a title already in _For Us_ is not repeated; a pick below `quality_floor` and `min_votes` is eligible while the same title without a pick is not; a pick 5 weeks old scores a curator component of 0; a pick below the pool median is absent from the row and still a candidate. With Alex alone: the row is ordered by Alex's score and comes first.
- [ ] **AC2**: A failed run leaves last week's row in place.
  - _Verify (cli):_ ingest `fixtures/curator/output-valid.json`, run `pnpm job rebuild`, ingest `fixtures/curator/output-seven-valid.json`, run `pnpm job rebuild` again. _Verify (db):_ the picks row of the two latest recommendation runs holds the same titles.
- [ ] **AC3**: The catalog serves the row with reasons.
  - _Verify (api):_ `curl http://localhost:5036/<token>/manifest.json` lists the picks catalog directly after the shared row, under its configured name; its catalog route returns metas whose `description` equals each pick's reason.
- [ ] **AC4**: With the curator disabled the row is absent and nothing else changes.
  - _Verify (api):_ with `curator.enabled` false and the same database, the manifest has no picks catalog and lists every other row as before. _Verify (cli):_ `pnpm job rebuild` exits 0 and writes no picks row. _Verify (unit):_ the other rows equal those built with the curator enabled and no picks stored, and the schedule holds no curator entry.
- [ ] **AC5**: Ranking quality has not regressed.
  - _Verify (backtest):_ `pnpm backtest`; the report (engine and three baselines, per viewer) shows recall@100 no lower than D11 for any viewer, and `SPEC §9.2` still met.
- [ ] **AC6**: Two consecutive scheduled runs succeeded unattended.
  - _Verify (host):_ `select started_at, status from curator_runs order by started_at desc limit 2` shows two successful runs on consecutive Sundays, each started at the scheduled time; the orchestrator states that neither was started by hand.
- [ ] **AC7**: `SPEC §9.4` check 4 passes and the picks are wanted.
  - _Verify (api):_ `curl -s https://<host>/<token>/catalog/<type>/<id>.json` for the picks catalog returns the current run's titles, each with a reason; the evidence gives the number of metas and the number with a description. _Verify (human):_ the user confirms the row and a reason on the TV, and rates at least half of one run's picks "would watch"; the report quotes the three counts.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
