---
id: T164
title: "A household without Stremio has its jobs, its rows and a setup that ends"
type: feat
milestone: M8
epic: E12
depends_on: []
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.4", "SPEC §11"]
skills: [zod4]
---

# T164: A household without Stremio has its jobs, its rows and a setup that ends

## Context

The maintainer decided on 2 January 2027 that stralgo also serves people who do not use Stremio, Jellyfin first (D94). Today the first household's daily chain stops at `sync` where no Stremio is connected, so `enrich`, `expand tmdb_related`, `outside` and the daily `embed` never run on schedule, and Trakt is not read. An invited household has no jobs at all until its Stremio is connected. `docs/research/other-platforms.md` §6 has the whole list. This was read from the code and never run.

## Scope

**In**

- The daily and weekly work for a household with any source, or with answers alone.
- A _Setup_ that asks _Where do you watch?_ and can be finished without Stremio.
- What the library alone feeds today and answers, marks and sources could: the seeds of `expand`, a title leaving the household's row once it is seen, and the words on the pages.

**Out**

- Any new service (T165).
- Anything different for a household that has Stremio.

## How it is built

1. Run an instance without a key first, and write down what really happens, job by job and page by page.
2. `sync` ends without an error where nothing was ever connected. A key that was there and fails is a failure, as now.
3. `chainsSince` holds for a household with any source or any answer. What that means for an invited household that has done nothing yet: it waits.
4. Pages show what there is: _Watch_ with the rows, and no step to install the addon or line about Stremio for who said they do not use it. It can be changed later under _Settings_.
5. Say what remains missing without a library: _Because You Watched_ starts from a title watched elsewhere, if its date is known, or is not there.
6. The migration is for the view `system_households`, and for a setting if one is needed.

## Acceptance criteria

- [ ] **AC1**: A new instance with no Stremio gets to rows by itself.
  - _Verify (cli, browser):_ from an empty database, with answers alone and with a made-up file of another service: three days of the schedule, no job fails, and the rows change after a new answer.
- [ ] **AC2**: An invited household likewise.
  - _Verify (unit, browser)._
- [ ] **AC3**: With Stremio nothing is different.
  - _Verify (unit, db):_ the tests there are pass unchanged; `rebuild` on a copy of the real library gives the same rows; a key that stops working is still a failed `sync`.
- [ ] **AC4**: No page tells a household without Stremio to do something in Stremio.
  - _Verify (browser):_ each page was opened, and the list is in the report.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
