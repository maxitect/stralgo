---
id: T151
title: "Several households are off unless the server turns them on"
type: feat
milestone: M7
epic: E11
depends_on: [T150]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T151: Several households are off unless the server turns them on

## Context

stralgo is for one household that runs it for itself. Since T143 to T150 an instance can take in more, with a system admin. An instance with one household sees none of it, but the commands are there for whoever finds them, and the documents speak of both at once.

The maintainer decided on 2 January 2027: the open-source product is for one household, and several are an option of the server, off by default. The code stays in one repository.

## Scope

**In**

- A setting of the server, off by default.
- With it off: no system admin, no invitation and no second household can be made, and their addresses answer as ones that do not exist.
- The documents: the README and the main part of `deploy/README.md` are about one household, and everything about several goes to a page of its own.
- `CLAUDE.md`, as step 6 has it, with the maintainer's leave.

**Out**

- Taking the household's column, the policies or the two roles out of the database, or any change of schema. Every query rests on them, with one household too.
- Moving code to another repository, or leaving the pages out of the build.
- Any change for one household: it already sees nothing of this.
- A change to how several households work where the setting is on.

## How it is built

1. **The setting** is `SEVERAL_HOUSEHOLDS` in the environment, `true` or `false`, read through `src/env.ts`. It is the server's and not a household's, so it is neither in `config.json` nor on a page. Empty or missing means `false`, and any other word is refused. `.env.example` names it in a comment, with the page that explains it.
2. **Off, nothing of it can begin.** `job system-admin` and `job household add` stop with one sentence that names the setting and the page. `household list`, and `system-admin --remove`, go on working, so that somebody can see and clear what is there.
3. **Off, its addresses do not exist.** The rules `system`, `systemSignIn`, `systemLink` and `joining` in `src/auth/access.ts` answer 404 before the database is asked. One place decides this, and no route asks for itself.
4. **Off where several are in use, the server does not start.** With a second household, a system admin, an open link for one or an open invitation, `serve` and `schedule` stop with a sentence that says what was found and to set the variable. Half of it on would leave jobs that nobody can run: with a system admin the first household's admin no longer has them. `migrate` does not check it, since an update runs it while the version before still serves.
5. **The documents.**
   - `docs/several-households.md`, new: what it is for, who can read what, how to turn it on, _A system admin_, _Several households_, what to do again after a restored dump, and how to go back to one. It takes these parts out of `deploy/README.md`, which keeps one line with a link. Each link to the old headings is mended.
   - `README.md`: the opening speaks of one household. One line under _What works today_ says that several are possible and off, with a link.
   - SPEC §8.3, §10.3, §10.4 and §10.8 name the setting where they say who runs the instance, and §11 gets a decision.
6. **`CLAUDE.md`**, in these places alone:
   - _Generic by construction_: one instance serves one household; several are an option that `SEVERAL_HOUSEHOLDS` turns on, in any country (T143 to T145, T149, T150, T151). Code is written for several all the same.
   - _Architecture rules_, _Append-only history_: one exception, the rows of a household that leaves, in the transaction that removes it (SPEC §10.3).
   - _Database_: a household's data is read through `householdDb`, handed down as `db`, and inside a transaction as `tx`. `getDb()` is for shared tables. A film's date at home is read through `homeRelease`, never from `titles.home_release_date`.
7. **Tests.** The harness leaves the setting off, as an instance has it. The tests of several households turn it on by name.

## After the deploy

An instance where somebody wants a system admin sets `SEVERAL_HOUSEHOLDS=true` in its `.env` and restarts, before `job system-admin`. The orchestrator writes this into the steps for T149 and T145 in the maintainer's checklist.

## Acceptance criteria

- [ ] **AC1**: Off is the default, and nothing of several can begin.
  - _Verify (cli, api):_ on a fresh instance with no such variable, `job system-admin` and `job household add` exit 1 with the sentence and write nothing, and each address of the four rules answers as an address that does not exist, with a session of an admin and with none.
- [ ] **AC2**: On, it works as before.
  - _Verify (unit, cli):_ the tests of T143 to T150 pass with the setting on, with no expectation changed. `job system-admin` prints its link, and `/system/sign-in` answers once there is an account.
- [ ] **AC3**: It cannot be half on.
  - _Verify (cli):_ with each of a second household, a system admin, an open link and an open invitation, and the setting off, `serve` and `schedule` exit 1 and say what was found. Set to `true` they start. After `system-admin --remove`, with one household, they start with it off.
- [ ] **AC4**: One household sees no change.
  - _Verify (browser, db):_ the pages of a member and an admin, the manifest and the rows are as on `main`.
- [ ] **AC5**: An update needs nobody.
  - _Verify (cli):_ `deploy/update.sh` from the version before, with one household and no such variable: exit 0, and `/health` is well.
- [ ] **AC6**: Somebody with one household reads about one.
  - _Verify (code):_ the README and `deploy/README.md` name several households only in the lines that link to the page. No link in the repository's documents leads to a heading that is gone.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2). It changes how the app starts, so the pull request has the label `full-ci`.
