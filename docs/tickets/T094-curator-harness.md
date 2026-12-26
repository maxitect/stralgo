---
id: T094
title: "The curator hears what was wrong with its picks, and leaves a trace"
type: feat
milestone: M5
epic: E7
depends_on: [T036]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §7.2", "SPEC §7.3", "SPEC §9", "SPEC §10.3", "SPEC §10.5", "SPEC §11"]
skills: [claude-api, zod4, pg-trigger]
---

# T094: The curator hears what was wrong with its picks, and leaves a trace

## Context

The curator is a small agent harness: a fixed line of steps with an agent and one tool, web search, in the middle. Its limits and its checks are sound, and three parts are missing (26 December 2026). The checks tell the agent nothing, so a pick already seen is lost and a malformed reply loses the whole paid run. What it searched is not kept. Nothing shows whether a new prompt is better. T093 changes the prompt, so this comes first.

## Scope

**In**

- **One correction round.** The reply is checked before it is taken in, by the validation that is there. When picks are rejected or the reply does not fit the schema, the agent is told which and why, once, and replaces those alone. The picks that passed stand whatever comes back, and the second reply is checked in the same way.
- **A trace of each run**: the brief, each search with the addresses and titles it returned, each reply, what was sent back, the version of the prompt, the model, the tokens, the cost, and how the run ended. Also of a run that failed.
- **A scorer** in code that reads a trace: the share of valid picks, the reasons for the others, the share of new titles, titles already known, and searches used. It needs no model and no payment.
- **A comparison of two prompts**: a command that runs each on the same saved briefs and prints both scores, with its highest cost first and a limit.
- Both runtimes, the Claude API and Claude Code.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- LangGraph or another framework: the steps are a line with one agent in it, and the correction is one condition. Look again if the curator gains several tools of its own or works in parallel.
- A model that judges the picks, a trace service outside the instance, more than one correction, and the prompt's wish for new titles (T093).

## Notes

- The real runs need no permission: about $1.10 each by the trial. The report gives what they cost.
- The local copy of the library holds no dossiers, and the brief needs one for each viewer: load those of `.private/curator/dossiers/` into the ticket's own database.
- The correction keeps to the limits of the run: the searches, the time and the requests that are left, and never a fresh allowance. With none left, the first picks stand.
- Validation asks TMDB and reads the database, and today it is part of the ingest. Split the check from the writing, and keep the writing in one transaction.
- Enough valid picks (`curator_min_picks`) with a few rejected: decide whether the round is worth its cost, and write the rule down. A malformed reply always gets it.
- The reasons sent back are the harness's own sentences. Text from a web page never goes back as an instruction.
- **A trace holds the household's tastes and history**, through the brief. It stays in the database, is append-only, is for the admin alone, and never reaches a log, a report or a fixture. Decide how long traces are kept.
- A brief that is run again searches the web of today, so newness is judged by the day of the trial and not by that of the brief. Two prompts are compared on the same day, several times each, since runs differ.
- Claude Code prints only its final text today. Its streamed output can carry the searches: check its documentation.

## After the deploy

Nothing here holds up the build or the merge.

1. The first Sunday run leaves a trace that the admin can read.

## Acceptance criteria

- [ ] **AC1**: A bad pick is replaced.
  - _Verify (unit):_ with a stand-in, a title already seen is named to the agent with the reason, and its replacement is taken in. The picks that passed are the same before and after.
- [ ] **AC2**: A malformed reply does not lose the run.
  - _Verify (unit):_ it is sent back once. A second malformed one ends the run as failed, and last week's picks stay.
- [ ] **AC3**: It always ends, within its limits.
  - _Verify (unit):_ one correction at most, no more searches, requests or time than one run has today, and no correction when nothing is left.
- [ ] **AC4**: Every run can be read afterwards.
  - _Verify (db):_ a run that succeeded, one that was corrected and one that failed each have a trace, and an update or a delete of one is refused. _Verify (api):_ a member who is not the admin is refused.
- [ ] **AC5**: A prompt can be measured.
  - _Verify (unit):_ the scorer on synthetic traces worked out by hand. _Verify (cli):_ the comparison states its highest cost, stops at its limit, and writes to no row and no served run.
- [ ] **AC6**: It works for real.
  - _Verify (cli):_ one real run through the Claude API and one through Claude Code, on a copy of the real library, each with its trace scored.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
