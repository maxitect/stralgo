---
id: T099
title: "Right after we finish, each time"
type: feat
milestone: M6
epic: E10
depends_on: [T087, T091, T096]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §11"]
skills: [zod4]
---

# T099: Right after we finish, each time

## Context

T087 sends each person one phone notification a day at most. For somebody who chose _right after we finish_, a morning notification silences the evening's, day after day if they never open the notification centre. The maintainer wants that choice to do what it says: a notification each time a title is finished (27 December 2026).

## Scope

**In**

- With _right after we finish_, each title that a player event tells of gives a notification, whatever was sent earlier that day.
- The morning notification stays at one a day for each person, and only for what is new. One sent right after a viewing, also after midnight, does not use it up.
- What was told of once is never told of again, in the morning or in the evening.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- The notification centre, which holds everything unanswered already, the default (_the next morning_), the wording, and quiet hours.

## Notes

- Titles finished within the same look at the library (T088 waits and gathers) give one notification together.
- **Notifications stack on the phone too**, so that one does not take the place of another that was not read: all carry the same tag today. Keep them apart without naming a title or a viewer in the tag, and let a tap or a visit to the notification centre clear them.
- An episode that ends no series asks nothing, so it sends nothing, as today.
- `finished_syncs_per_day` and `finished_titles_waiting` (T088) still bound what somebody with the addon's address could cause.
- The claim under a lock before sending, and its release when no device was reached (T087), hold for each notification.

## After the deploy

Nothing here holds up the build or the merge.

1. Two films finished on one evening give two notifications on a phone with _right after we finish_.

## Acceptance criteria

- [ ] **AC1**: It comes each time.
  - _Verify (unit):_ after a morning notification, two titles finished at different times that evening give two notifications, and with _the next morning_ none.
- [ ] **AC2**: Nothing is told twice.
  - _Verify (unit):_ the next morning tells only of what no event told of, a second run sends nothing, and overlapping runs send one.
- [ ] **AC3**: The morning stays at one a day.
  - _Verify (unit):_ two morning runs on one day send one, also after a notification at 00:30 and over a change of the time zone (T091).
- [ ] **AC4**: They stack.
  - _Verify (browser):_ in Chrome, two pushes leave two notifications, and opening the notification centre clears both. _Verify (unit):_ the payload and the tag name no title and no viewer.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
