---
id: T163
title: "Bring in what was read from Goodreads, StoryGraph and others"
type: feat
milestone: M8
epic: E12
depends_on: [T159]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §4.7", "SPEC §10.5", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T163: Bring in what was read from Goodreads, StoryGraph and others

## Context

Nothing tells stralgo what somebody read, so the answers would have to be typed. The maintainer asked on 2 January 2027 to bring them in from Goodreads, StoryGraph and wherever else people keep them. Films have this already: a file or an account is a source of one viewer (SPEC §4.7).

They also decided that this is for everybody, whether they want books recommended or not: what somebody liked to read is one more thing known of their taste, and serves their films and series first (T168). So it comes before the picks and the page of books.

## Scope

**In**

- Where files of other services are added today, for every household, also where the server does not recommend books.
- The table of what each viewer thinks of a book, and a vector for each book that somebody read.
- Goodreads' export and StoryGraph's export, as files.
- A look at the others, each with a verdict: Hardcover (an API that gives members their own library), LibraryThing, Literal, Bookwyrm, Calibre, and for comics what their readers use, such as League of Comic Geeks or Kitsu. The ones that hold up as a file with little work are built here. A service with an API that a member can open for themselves, without a password, gets a draft ticket of its own, as Trakt has for films; Hardcover is the likely one. The rest are named in the report.
- Shelves and stars as answers: read, did not finish, want to read, and the rating.

**Out**

- A sign-in with a password, and reading pages as the member.
- Writing anything to another service.
- The effect on films and series (T168), and recommending books (T160).
- Reviews and notes: they are not stored.

## How it is built

1. Read the present format of each export at its source or in tools that read it today, and quote it. Goodreads gives no new keys for its API, as far as is known: check.
2. `src/jobs/outside.ts` reads, matches, marks and answers for titles. See how much of it serves books as it is, and share that; no abstraction beyond the two that exist.
3. **Matching** goes by ISBN, then by name and author. A book that the catalogue lacks is added from Open Library's dump, by T159's job and not by asking its API for each member's books. What matches nothing is listed for the viewer, as it is for films.
4. The page says what it is for: that it makes films and series fit better, most of all for somebody new, and names no page of books where there is none. What was brought in can be seen, corrected and taken out by its viewer.
5. A person's word in the app goes before the file, and taking the source away gives back what was there (D72).
6. Three stars are no dislike: say how stars become answers, and take the scale of films unless there is a reason.
7. Large files: the limits of SPEC §4.7 hold, or the report says why not.

## Human steps

1. Export a real library from Goodreads or StoryGraph, if any viewer has one, and upload it after the deploy. Say what was not found.

## Acceptance criteria

- [ ] **AC1**: Each of the two files brings in its books, with shelves and stars as answers.
  - _Verify (unit):_ made-up files in the quoted format, with an ISBN and without, a series in the title, other scripts, and a file of another service, which is refused whole.
- [ ] **AC2**: Matching is right.
  - _Verify (cli):_ on 200 books of public lists: right, wrong and not found.
- [ ] **AC3**: Twice is once, a later file adds what is new, and removing the source takes its answers away.
  - _Verify (unit, db)._
- [ ] **AC4**: The other services have a verdict.
  - _Verify (code):_ a table in `docs/research/other-media.md`, each with a link and the day, and a draft ticket for each that is worth a connection.
- [ ] **AC5**: It works where the server recommends no books, and a household's books are its own.
  - _Verify (browser, unit):_ the setting off; `two-households.test.ts`, the copy on leaving and the deletion cover the new tables.
- [ ] **AC6**: A real file works.
  - _Verify (human):_ the step above. Handed back.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
