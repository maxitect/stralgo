---
id: T118
title: "The name at the top opens a menu, and switches between people"
type: feat
milestone: M6
epic: E10
depends_on: [T103]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T118: The name at the top opens a menu, and switches between people

## Context

The name and the initial at the top of every page look like a button and do nothing. The maintainer expects a menu there, with the settings and the way out, and wants to switch between themselves and the other viewer, who does not care for answering questions (28 December 2026). Today the admin can answer for a viewer only while that viewer has no account: once they have one, their pages are theirs alone.

## Scope

**In**

- **A tap on the name opens a menu**: who is signed in, _Your dossier_, _Settings_ for the admin, _Accounts_ for the admin, _Sign out_. Everything in it stays under _More_ as well.
- **Switching**: the menu lists the viewers that this account may answer for. A tap goes to the same page for them, or to _Rate_ where the page has no other. The colour, the name and the line "You are answering for Sam", with _Back to yours_, are as they are today.
- **An account may let the admin answer for it.** Each person says so for themselves, in their own menu: _Let the admin answer for me_, off by default, and off again at any time. Without it, a viewer with an account cannot be switched to, as today. A viewer with no account can, as today.
- **What the admin may do then**: _Rate_, _Tastes_, _Would you watch these?_, the questions of Home, and _Watch_ as that person. **What stays theirs**: their notifications, password, devices and sign-ins, and the switch itself.
- **An answer that was given for somebody says so.** It is stored with who gave it, their list of answers shows it, and an answer of their own takes its place.
- `docs/SPEC.md`: §8.3 (_Navigation_, _Who sees what_), §10.3, and a decision row in §11.

**Out**

- Signing in as somebody else, members who answer for each other, and more than one admin.

## Notes

- **The rule is on the server**, in `src/auth/access.ts` ("for the admin those of a viewer who has no account") and its test. The menu shows only what the rule allows. Taken back, the right ends with the next request, and a deck that is open says so and loses nothing of the person's own.
- The person sees that the admin may answer, and what was answered for them. The admin cannot turn it on for them: they would have to ask, which is one tap on the other's phone.
- **Two people's tastes must not blend.** It is easy to answer for the wrong one: the colour of the page, the initial and the line at the top change, and stay changed on every page until _Back to yours_. `currentViewer` in `web/src/components/session.ts` keeps it for the tab of the browser.
- Offline answers wait in a queue for each viewer (`web/src/deck/outbox.ts`): one that was begun for somebody must arrive for them, also after switching back, and be refused if the right was taken back meanwhile.
- An answer by somebody else is a guess. It counts as any answer does. T112 compares the two viewers: let it say how many answers of a pair were given by the other, and nothing more.
- Rows from before have no giver: they read as the person's own, except where the viewer had no account.
- The menu is a sheet on a phone and a small menu in a wide window, with shadcn's parts, a target of 44 px, the keyboard and _Escape_. The header stays as high as it is, with the bell and the search (T106).
- With one viewer the menu has no one to switch to.

## After the deploy

Nothing here holds up the build or the merge.

1. The other viewer switches _Let the admin answer for me_ on, on their phone. The maintainer switches to them from the menu and answers a few questions.

## Acceptance criteria

- [ ] **AC1**: The menu opens and leads where it says.
  - _Verify (browser):_ at 390×844, 320×568 and 1280×800, in Chromium and WebKit, light and dark, by tap and by keyboard, as admin and as member.
- [ ] **AC2**: Only with leave.
  - _Verify (api):_ the admin is refused on every page and route of a viewer with an account until that person allows it, and again once they take it back. A member never can. The admin cannot switch it on.
- [ ] **AC3**: What is private stays so.
  - _Verify (api):_ with leave given, notifications, password, devices and the switch of the other are still refused.
- [ ] **AC4**: It says who answered.
  - _Verify (db):_ answers given for somebody hold the giver. _Verify (unit):_ their own answer takes the place of one that was given for them.
- [ ] **AC5**: Nothing goes to the wrong person.
  - _Verify (browser):_ answers given offline for one, then a switch, then a connection: each arrives where it belongs.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
