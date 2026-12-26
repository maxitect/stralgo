---
id: T086
title: "Notification centre: what waits for an answer, in one place"
type: feat
milestone: M6
epic: E10
depends_on: [T067]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §5.4", "SPEC §8.3", "SPEC §10.3"]
skills: [zod4, frontend-design:frontend-design]
---

# T086: Notification centre: what waits for an answer, in one place

## Context

stralgo asks who watched a title and how it was, but only on the home page, three questions a visit. The maintainer wants one place that gathers what is new (26 December 2026). T087 sends it to the phone.

## Scope

**In**

- A bell in the header of every page, with the number not yet read, and a page behind it, newest first.
- What it holds, for the person signed in:
  - a newly watched title: who watched it?
  - a title they watched: how was it?
  - _This Week's Picks_ are new;
  - categories they answered have changed, in place of the sheet that opens by itself on _Tastes_.
- The first two are answered there, by the same buttons and routes as on the home page.
- **A series** is asked about once when it is started (who?), and rated only when it is finished or seems dropped, not while it is being watched. This goes for the home page too.
- Read, and cleared by the person. What was answered anywhere, by anyone, goes from every list.
- `docs/SPEC.md`: the sections above.

**Out**

- Sending anything to a phone (T087), failed jobs, and settings for each kind.

## Notes

- The questions follow from the library and the answers (`src/api/who-questions.ts`). Do not store a second copy of them: store what a person read or cleared, and work out the rest.
- The first visit must not show the whole past. The home page asks about every unanswered title, and the centre only about what was watched since it was switched on.
- _Finished_ and _dropped_ are the engine's own kinds (SPEC §5.1).
- T082 changes the answers for a seen title. Use its list and not a copy.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at the page and the bell on a phone.

## Acceptance criteria

- [ ] **AC1**: What is new is there.
  - _Verify (db):_ after a `sync` with a newly watched film, each viewer has one item for it. A second `sync` adds none.
- [ ] **AC2**: One answer settles it.
  - _Verify (browser):_ answered on the home page or by the other person, it is gone from both lists, and a viewer named as having watched is then asked how it was.
- [ ] **AC3**: A series is not asked about at every episode.
  - _Verify (unit):_ one question at the start, none while it is followed, one rating when it is finished or dropped.
- [ ] **AC4**: Each person has their own.
  - _Verify (api):_ no one can read or clear another's list. _Verify (unit):_ with one viewer, nothing asks who watched.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
