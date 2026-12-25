---
id: T067
title: "Who watched this? One tap on the home page"
type: feat
milestone: M6
epic: E10
depends_on: [T062]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.5", "SPEC §5.3", "SPEC §5.4", "SPEC §8.3", "SPEC §9.4", "SPEC §10.4"]
skills: []
---

# T067: Who watched this? One tap on the home page

## Context

A shared account does not record who watched. T023 tried to work it out from taste and is closed: on 141 labelled titles it was right for 58.9%, while always answering "everyone" is right for 60.3%. Time of day, weekend and genre do no better: on the 101 labelled titles that were played, leave-one-out, 64% at best against 62%. A household starts one or two new titles a week, so asking costs little and is right. This ticket asks, at the moment it matters.

## Scope

**In**

- The home page asks about each title in the library that was played and has no confirmed audience, the latest first: who watched it? One button for each viewer, one for everyone, and any other combination with three or more viewers. Any signed-in person can answer for the household.
- In the same visit it asks the person who answered, if they were watching, how they liked it, with the answers of the Rate page. Another viewer who watched is asked that on their own home page.
- **What is already known is used.** A viewer who rated a title as seen has watched it, wherever that was, so the question names them and asks about the others only. A rating never settles the audience alone: it may be from before Stremio.
- **The likeliest answer is highlighted, and nothing more.** It comes from the household's own labels: how often each audience watched at that time of the week (weekday daytime, weekday evening, weekend), with everyone as the answer until there are enough. It never writes a label.
- `SPEC §5.4` is replaced by this rule, and §4.5, §9.4 (check 2) and §10.4 follow: no automatic label, no `attribute` job, no confidence threshold. Code, parameters and columns that serve only automatic labels go, unless a merged migration holds them, in which case the report says what a later migration can drop. T041's AC4 follows the new check 2.
- **"I didn't watch this."** The Rate page's library list offers only _seen_ answers and a skip for a title that was played, so a viewer whose label is wrong is pushed into a false one. A new answer there takes that viewer out of the title's audience, leaves no rating, and does not ask them again. If nobody would be left, it asks who did watch it.
- The Label page stays, for corrections and for the first pass over a library.

**Out**

- Any label set without a person. Reading Stremio's own profiles: the household shares one library.

## Notes

- Until someone answers, the title counts at half weight for every viewer (`SPEC §5.3`), as today.
- Only the latest play of a title is known, so a series asks once, not for each episode. The time of a title marked as watched without playing says nothing: leave it out of the highlight.
- The hours are those of the configured timezone. No viewer is named in the code, and what one household says about its habits is no rule for another.
- With one viewer nothing is asked but the rating.
- A question can be put off and comes back later. The home page never fills with questions: say how many are shown at once.

## Acceptance criteria

- [ ] **AC1**: A new title is asked about, and one tap settles it.
  - _Verify (browser):_ at 390 px, with two viewers: a played title without an audience appears on both home pages, one tap labels it and it leaves both, and the rating follows for those who watched. With one viewer only the rating is asked, and with three any combination can be given.
- [ ] **AC2**: What is known is used.
  - _Verify (unit):_ a title one viewer rated as seen asks about the other alone; a skip, or a rating of a title never seen, changes nothing.
- [ ] **AC3**: The highlight is honest.
  - _Verify (unit):_ it follows seeded labels by time of the week, falls back to everyone with few labels, and stores nothing.
  - _Verify (db):_ on a copy of the real library, how often it is right, leave-one-out, beside always answering everyone, as ratios.
- [ ] **AC4**: Nothing labels by itself.
  - _Verify (code):_ no path writes an audience without a person's answer. _Verify (db):_ the daily chain on seeded data leaves an unlabelled title unlabelled.
- [ ] **AC5**: Nobody has to claim a watch that did not happen.
  - _Verify (browser):_ on the library list, "I didn't watch this" removes the viewer from the audience and any rating of theirs, can be undone, and leaves the other viewer's label and rating alone. With one viewer it marks nothing as watched by them and stores no empty audience.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
