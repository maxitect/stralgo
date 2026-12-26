---
id: T091
title: "The household's settings, changed in the app"
type: feat
milestone: M6
epic: E10
depends_on: [T089]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §10.4", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T091: The household's settings, changed in the app

## Context

Every setting is in `config.json` on the server: a change takes an edit there and a restart. T089 moves those of the AI features into the app. The maintainer wants the rest there too (26 December 2026).

## Scope

**In**

- The admin's settings page gains: the viewers' names, the names of the rows, the region and release regions, the language, the time zone, the times of the jobs, and the spending limits if T089 left any out.
- Stored in the database as in T089: `config.json` gives a new instance its values, and what is saved in the app wins from then on. The app and the scheduler take a change without a restart.
- Each setting says what a change does and when it shows: at once, after the next rebuild, or after the addon is installed again (names of rows, which clients cache).
- One place in the code gives the settings that hold now. No job or page reads the file by itself.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `CLAUDE.md`, which says that these come from `config.json`. `deploy/README.md`.

**Out**

- Keys, passwords, the token and the database's address, which stay in the environment (all but the Stremio key, T095), and the scoring parameters, which are code.
- Adding or removing a viewer, a viewer's slug and the addon's id: addresses, rows and answers hang on them.

## Notes

- The checks of `src/config.ts` hold for what the app saves. A bad value is refused at the field, and can never stop the server from starting.
- A new time zone moves the day that impressions and answers are counted under, and a job time may fall twice or not at all on the day of the change. A paid job must not run twice for it.
- After a new region, the home release dates have to be asked for again (`enrich --recheck-home-release`, SPEC §6.1). Offer it, and say how long it takes.
- Say in the page or the guide which values of `config.json` no longer act, or somebody will edit the file and wonder.

## After the deploy

Nothing here holds up the build or the merge.

1. One setting is changed in the app and acts.

## Acceptance criteria

- [ ] **AC1**: A change acts without the server.
  - _Verify (browser):_ each setting changed at 390×844, and its effect seen where the page said, with no restart. _Verify (api):_ a member who is not the admin is refused.
- [ ] **AC2**: Nothing can be broken from the page.
  - _Verify (unit):_ every value that `config.json` refuses is refused, with the field named, and the last good settings stand.
- [ ] **AC3**: Paid jobs keep to once.
  - _Verify (unit):_ a new time or time zone on the day of a paid job leads to no second run.
- [ ] **AC4**: An update changes nothing by itself.
  - _Verify (db):_ an instance with its present `config.json` has the same settings after the migration, with one viewer and with two.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
