---
id: T080
title: "Seen in stralgo, marked as watched in Stremio"
type: feat
milestone: M6
epic: E10
depends_on: [T079, T096]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §5.1", "SPEC §6.1", "SPEC §10.4", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T080: Seen in stralgo, marked as watched in Stremio

## Context

An answer of all-time favourite, liked or didn't like says that the viewer has seen the title. stralgo then keeps it out of that viewer's rows and the shared ones, but Stremio still shows it as unwatched. The maintainer wants the mark made in Stremio too (26 December 2026). It would be stralgo's first write to the account.

## Scope

**In**

- A job sends a watched mark for each title answered as seen and not yet watched in Stremio, also when only one viewer has seen it (the maintainer's decision, 26 December 2026): in Stremio it then shows as watched for everyone. The page only stores the answer: no request handler calls Stremio.
- What was sent is stored. **A mark that stralgo sent is never read back as watching**: until a real play, `sync`'s copy of it changes no profile, no eligibility, no audience and no question: not "Who watched this?", nor how it was, in the bell, on the home page or first on _Rate_ (T096).
- Undoing or changing the answer to an unseen one takes back a mark that stralgo sent, and only that, unless the title was played since.
- Off by default (`config.json`), with a limit per run and a dry run that prints what it would send.
- `docs/SPEC.md`: the sections above, and a decision row in §11, since `sync` is described as never writing.

**Out**

- Marking single episodes, ratings, and removing anything from the Stremio library.

## Notes

- **Why the read-back rule matters.** Stremio has one library for the household. The `library` rule of `src/engine/eligibility.ts` takes a watched title out of every viewer's rows, so without it one viewer's _Liked it_ would remove the title for a viewer who has not seen it. An unlabelled watched title also joins every profile at half weight, dated today.
- stremio-mcp is a tool for an assistant and not part of the app. The app calls the API it uses, `datastorePut` on `libraryItem`, from `src/sources/stremio.ts` with the key it has already.
- The write replaces the whole item. Read the item just before, change only the watched fields, keep unknown fields, and never write an item that has play progress. The current Zod schema drops fields it does not name.
- The marks must look to Stremio like its own (T079 records the fields). Find out whether an item can carry the mark without appearing in the library or in Continue Watching.
- A series needs its bitfield for the episodes to show as watched. If that is not safe, send films only and say so.
- Titles answered before the switch is turned on are hundreds. They are sent only by a command a person runs, after a dry run.

## After the deploy

Nothing here holds up the build or the merge.

1. Switched on, one title shows as watched on each device.
2. The earlier answers are sent by the command, after its dry run.

## Acceptance criteria

- [ ] **AC1**: An answer reaches Stremio.
  - _Verify (unit):_ against a stand-in, a seen answer is sent once, and a second run sends nothing.
- [ ] **AC2**: Nothing in Stremio is lost.
  - _Verify (unit):_ unknown fields survive, an item with progress is not written, and a failed write leaves the answer waiting for the next run.
- [ ] **AC3**: One viewer's answer is not another's.
  - _Verify (db):_ with two viewers, after send and `sync`, the title is still eligible for the viewer who has not seen it, and the other profile is unchanged. Also with one viewer.
- [ ] **AC4**: It can be taken back.
  - _Verify (unit):_ an undone answer removes the mark stralgo made, and never one made in Stremio.
- [ ] **AC5**: Off means off.
  - _Verify (unit):_ by default no write is made, and the key is never logged.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
