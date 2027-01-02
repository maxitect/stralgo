---
id: T161
title: "Books: a page under More, with answers"
type: feat
milestone: M8
epic: E12
depends_on: [T160]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.8", "SPEC §10.3", "SPEC §11"]
skills: [frontend-design:frontend-design, zod4]
---

# T161: Books: a page under More, with answers

## Context

The mock-ups of `docs/design/other-media.html` put books on a page under _More_ (`docs/research/other-media.md` §7). The five tabs and the question cards stay about films and series.

## Scope

**In**

- A page _Books_: what to read next, novels and comics apart, and a question card about one book at a time.
- The answers: loved, liked, did not like, gave up on it, not read; and _want to read_, which is a list of one's own.
- A search for a book by name, to answer about it.
- The answers in the table of T163, and so in the profile for books (T160) and for films and series (T168), in the household's copy and in what is deleted when it leaves.

**Out**

- Any word of recommending books on another page than _More_, and there only where the server has it on.
- Reading in the app, and where to buy or borrow.

## How it is built

1. Mock-ups first, from those there are, at 390×844 and 1280×800. The orchestrator chooses (`INSTRUCTIONS.md` §1.8).
2. The card uses `web/src/deck/`, offline and in order as elsewhere, and nobody is asked again about what they left out on the same day.
3. The covers come from Open Library: the content security policy gets that one host, only where books are on, and the picture carries `referrerPolicy="no-referrer"`. Check its terms and limits for covers first. If they do not allow it, draw the cover as in the mock-up.
4. An answer is a viewer's own and may be given for somebody else by the rules there are (T118).
5. Off, the address answers 404 and _More_ has no line of it.

## Acceptance criteria

- [ ] **AC1**: A viewer sees picks, answers, and sees the next list follow.
  - _Verify (browser):_ with one viewer and with two, on a phone and at a desk, in Chromium and WebKit, light and dark.
- [ ] **AC2**: Off is silent.
  - _Verify (api, browser):_ 404, and every other page the same in HTML as on `main`.
- [ ] **AC3**: Answers are kept apart and go with their household.
  - _Verify (unit):_ access by role, the copy on leaving, and the deletion.
- [ ] **AC4**: The content security policy is as narrow as before for a server with books off, and no page breaks it.
  - _Verify (browser):_ the console is empty.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
