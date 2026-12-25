---
id: T064
title: "Guided setup for a new household"
type: feat
milestone: M6
epic: E10
depends_on: [T063]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §2.1", "SPEC §4.5", "SPEC §7.4", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8"]
skills: []
---

# T064: Guided setup for a new household

## Context

The pages that teach the engine a household's taste exist, but a newcomer must read a long guide, run commands and know which page comes next. The maintainer's own dossiers were rewritten by hand from the ratings. This ticket makes that one guided flow.

## Scope

**In**

- A flow, opened from the home page until it is finished or put away: the admin account and the other people (T066); the household as configured; who watched what (Label, two or more viewers); rate some titles; set tastes; read the dossiers; see the first rows.
- Every step can be skipped and picked up later, by each viewer on their own phone. The home page shows what is left for each viewer, and why it helps.
- The state of the first jobs, from `job_runs`: what is running, what is done, what failed and what to do about it. The flow starts with whatever the library already allows.
- **Apply now.** A request for a `rebuild`, stored in the database and picked up by the scheduler, so that a new household sees its rows without a command or a wait until morning. One request at a time, never beside another job.
- **Answers reach the rows by themselves.** Once a viewer has stopped answering for a while (ratings, tastes, who watched, _Not for me_), a `rebuild` is requested the same way, so that nobody waits for the next morning. The wait is a parameter, a run of answers gives one rebuild, and none runs inside the hours of the daily chain.
- **Dossiers drafted from the answers.** The draft uses ratings and tastes as well as the history, in plain prose, without raw keywords, and says how much it rests on. A dossier still at its first draft can be drafted again from the page; one that a person or the curator wrote is never replaced.
- `deploy/README.md` and the README become shorter: install, open the page, follow it.

**Out**

- Editing `config.json` or `.env` in the browser. Viewers, region and row names stay in the file, and API keys never reach a page. Installing the addon in Stremio, beyond a clear explanation and a link.

## Notes

- The engine must work with no answer at all (`SPEC §2.2`): no step may block the rows.
- Request handlers do not run jobs or call upstream services. The stored request is the way through.
- The draft calls no model, as today: it is what a household without a Claude key has. T068 rewrites it for the others.
- Progress is read from the data, not stored, except that the flow was put away.
- Say how many ratings are enough to notice, from the figures of T060. Do not promise more than they show.

## Human steps

1. Find someone who has not seen the app, and watch them go through the setup without helping.

## Acceptance criteria

- [ ] **AC1**: A new household gets from an empty database to rows without a command after `docker compose up`.
  - _Verify (browser):_ on synthetic data with stand-ins for the upstream services, with one viewer and with two, from the first page to a filled row.
- [ ] **AC2**: Skipping is safe.
  - _Verify (browser):_ with every step skipped the rows are served, and each step can be opened again later.
- [ ] **AC3**: Apply now is safe.
  - _Verify (unit):_ two requests give one run; a request during another job waits; a failed run is shown, and the last good rows stay. A run of answers gives one rebuild after the wait, and no answer gives none.
- [ ] **AC4**: Drafts use the answers and respect edits.
  - _Verify (unit):_ a loved, a less and a never answer and a disliked title appear in the draft; no raw keyword does; a `manual` or `curator` version is never replaced.
- [ ] **AC5**: A stranger can do it.
  - _Verify (human):_ someone who has not seen the app follows it on a phone. Their remarks are resolved or listed.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
