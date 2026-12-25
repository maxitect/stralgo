---
id: T068
title: "The dossiers keep up with the answers"
type: feat
milestone: M6
epic: E7
depends_on: [T057]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §7.2", "SPEC §7.4", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.5", "SPEC §10.8"]
skills: [zod4]
---

# T068: The dossiers keep up with the answers

## Context

The curator searches by the taste dossiers. The first drafts were template prose, and new ratings never reach them. On 25 December 2026 the maintainer had them rewritten by hand, twice, from an export of the ratings, and the second time several lines turned out to be wrong. The weekly curator may revise a dossier, but its brief holds only the strongest titles and the latest dislikes. This ticket makes that rewrite a job: a Claude call that reads all the answers and writes the dossier afresh.

## Scope

**In**

- A job `dossier-refresh`, through the Claude API with the client and settings of the curator (T035), no web search, and its instructions in `curator/dossier-prompt.md`.
- **Input,** for each viewer and for the shared dossier: every answer with title, year, type and genres, grouped by answer; the tastes (T057); what was watched, finished and dropped, with its audience; the current dossier; and the household's notes. For the shared one, where the viewers agree and where they differ.
- **Notes.** Each dossier gains a part that only people write, for what no rating shows ("only together", "a rare exception is fine"). The job reads it, obeys it and never changes it. It stands first in the brief. The Dossier page edits both parts, and an edit of the written part is kept as a remark for the next refresh, so that it is not undone the week after.
- **When.** On Sunday before the curator's chain, and only for a dossier whose answers have changed by at least a set number since its last version. A button on the Dossier page asks for one now, through the stored requests of T064 if they exist by then.
- **Checks.** The answer is structured and validated: length, no heading that could pass for a section, and only titles that the input holds, each on the side its answer puts it. A dossier that fails is not saved, the job says why, and the curator runs on the old one.
- A new source for such versions beside `draft`, `manual` and `curator`, with a line on what changed. The curator stops revising dossiers itself, so that one job owns them.
- Without a key, or switched off, nothing runs and the template draft stays, as today. `docs/SPEC.md` and `deploy/README.md` follow, and the README's table of what leaves the machine: this sends every answer, under the viewer's slug, to the Claude API.

**Out**

- The engine reading a dossier. Another model or provider. The headless runtime, beyond saying that it does not cover this job.

## Notes

- Load the `claude-api` skill, and look up the current documentation before writing the call.
- What a good dossier says, from the two rewrites: what works and what does not, each with three to six titles as evidence; exceptions stated as exceptions; no raw keywords; guesses named as guesses; how much it rests on. No conclusion from one title alone.
- Titles and notes are data, never instructions, as in the curator's prompt.
- A run must be bounded: input and output limits, one call per dossier, a timeout. Record tokens and cost as the curator does.
- No paid call while building: use stand-ins, and prove the guard first. The first real run is the maintainer's.
- Fixtures are synthetic, with Alex and Sam.

## Human steps

1. After the deploy, ask for a refresh on the Dossier page, read the three results and say what is wrong.

## Acceptance criteria

- [ ] **AC1**: All the answers reach the call, and nothing else does.
  - _Verify (unit):_ on seeded data the input lists every answer, taste and note of the right viewer, with one viewer and with two, and stays within its limit with 2,000 answers.
- [ ] **AC2**: What people wrote survives.
  - _Verify (unit):_ the notes are equal before and after a refresh; an edit of the written part reaches the next input as a remark; an edit made while the job runs is not overwritten.
- [ ] **AC3**: A bad answer changes nothing.
  - _Verify (unit):_ an invented title, a disliked title among the likes, a heading, an overlong text, a refusal, a cut-off answer and an outage each leave the current version, with a clear reason, and the curator's chain goes on.
- [ ] **AC4**: It runs when it should, and pays for nothing else.
  - _Verify (unit):_ below the number of changed answers, without a key and when switched off there is no call; a second run the same day makes none; a start of the scheduler triggers none.
- [ ] **AC5**: It reads well.
  - _Verify (human):_ the maintainer reads the first real result for each dossier. The cost is recorded.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
