---
id: T033
title: Curator brief generator
type: feat
milestone: M4
epic: E7
depends_on: [T032]
serial: [params]
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §7.2", "SPEC §7.4", "SPEC §5.1", "SPEC §5.3", "SPEC §10.4", "SPEC §10.8"]
skills: []
---

# T033: Curator brief generator

## Context

Step 1 of the weekly run (`SPEC §7.2`) is a brief: everything the agent needs to know about the household's viewers, in one text. The `curator-brief` job prints it on standard output, and the runner (T035) feeds it to the agent. The brief is one half of the curator contract, so any agent a household chooses can read it.

## Scope

**In**

- `src/jobs/curator-brief.ts`: a loader, and a pure `buildBrief(input, today)` that returns Markdown.
- A header: the date, the configured region and language (`SPEC §10.8`), and the audience values a pick may use: each viewer slug, plus `us` when two or more viewers are configured.
- Sections, in the order of `SPEC §7.2` step 1: the current dossier for each viewer in configuration order, then the shared dossier when one exists; the last 30 days of watches and drops with audience and engagement kind; the top 20 exemplars per viewer by weight; the titles in the latest successful recommendation run, by row; the titles picked or dismissed in the last 12 weeks.
- Every title printed as name, year, type and IMDb id.
- The brief goes to standard output and nothing else does. Log lines go to standard error. The `job_runs` row records a count per section.
- A `--date` flag, so tests and replays fix the date.
- The three sizes (30 days, 20 exemplars, 12 weeks) as named parameters in `src/engine/params.ts`, listed in `SPEC §7.2`. Step 1 of `SPEC §7.2` also gains the header.
- Two synthetic golden files: `fixtures/curator/brief.md` (Alex and Sam) and `fixtures/curator/brief-single.md` (Alex alone).

**Out**

- The picked-titles query (T034 creates `curator_picks`) and the dismissed-titles query (T037 creates `dismissals`). `buildBrief` accepts both lists now; the loader passes them empty until those tickets supply the queries.
- The prompt and the agent run (T035).

## Notes

- The brief is the household's watch history in prose. It never reaches a log line, `job_runs` or a committed file. A local run against real data redirects to `.private/`.
- Same database state, configuration and date, same bytes. Sort every list with a stable tie-break.
- Region and language are printed as configured. The brief never names a country in its own prose, so the prompt (T035) can say "the region in the brief".
- Engagement kinds and exemplar weights come from the engine (T019, T022). A job may call the engine; the engine stays unaware of the brief.
- T007 recorded a brief size that worked. Stay within it, trimming the rows section first.
- A subject with no dossier is an error. The job exits non-zero and names the subject.
- The job reads only. Its single write is the `job_runs` row.

## Acceptance criteria

- [ ] **AC1**: The brief has the header and every section of `SPEC §7.2` step 1, in order, for two viewers and for one.
  - _Verify (unit):_ `src/jobs/curator-brief.test.ts` compares `buildBrief` on the two-viewer fixtures with `fixtures/curator/brief.md` and on the single-viewer fixtures with `fixtures/curator/brief-single.md`. The single-viewer brief has no shared dossier and does not list `us` as an audience value.
- [ ] **AC2**: Each window cuts where its parameter says.
  - _Verify (unit):_ a watch 31 days old is absent and one 30 days old is present; the 21st exemplar is absent; a pick 13 weeks old is absent and one 11 weeks old is present.
- [ ] **AC3**: Region and language come from configuration.
  - _Verify (unit):_ the same fixtures with region `GB` and with region `DE` give briefs that differ only in the header. _Verify (code):_ `grep -n -E "\"GB\"|United Kingdom|Europe/" src/jobs/curator-brief.ts` returns nothing.
- [ ] **AC4**: Standard output carries the brief alone.
  - _Verify (cli):_ `pnpm job curator-brief --date 2027-01-03 > .verification/T033/brief.md 2> .verification/T033/log.txt` exits 0; the first line of `brief.md` is the brief's heading; `grep -c` for any fixture title name in `log.txt` prints 0.
- [ ] **AC5**: The job is deterministic and writes one row.
  - _Verify (cli):_ two runs with the same `--date` produce files that `diff` reports identical. _Verify (db):_ row counts for every table except `job_runs` are equal before and after; `job_runs` gains one row per run.
- [ ] **AC6**: A missing dossier fails the job; the valid path still works.
  - _Verify (cli):_ on a migrated database with no `taste_dossiers` rows, the job exits non-zero, names `alex`, and writes a failed `job_runs` row. After `pnpm job dossier-draft` it exits 0.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
