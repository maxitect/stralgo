---
id: T053
title: "update.sh runs its own new version, and the guides list what is built"
type: fix
milestone: M5
epic: E9
depends_on: [T031, T052]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §10.6"]
skills: []
---

# T053: update.sh runs its own new version, and the guides list what is built

## Context

`git pull` replaces `deploy/update.sh` while the shell is still running the old copy, so a step that a release adds to the script is skipped by the update that brings it. The update to T031's version ends with "/health is ok" and never runs `rebuild`: every row that is new stays empty until the next morning.

## Scope

**In**

- `deploy/update.sh`: after the pull, continue with the script as it now is on disk, once.
- `deploy/README.md`: the section on updates that add or remove a row says what to do after the one update that still runs an older script. The list of admin pages names every page.
- `README.md`: "What works today" matches `main`.

**Out**

- Any other step of the script. The remaining open-source work (T051).

## Notes

- The script is POSIX `sh`. `DOCKER` and any arguments must survive.
- A failed pull stops the update, as today. A second pull must not run, and the script must never loop.
- An update that brings no change behaves as today.

## Acceptance criteria

- [ ] **AC1**: A step that arrives with the pull runs in the same update.
  - _Verify (cli):_ in a throwaway repository with a stand-in for Docker: the checked-out script lacks a step that the new commit adds; one run executes that step once, pulls once, and exits 0.
- [ ] **AC2**: Failures still stop it.
  - _Verify (cli):_ with a pull that fails, and with a build that fails, the exit code is non-zero and no later step runs.
- [ ] **AC3**: The guides match the program.
  - _Verify (code):_ every page of the admin index is named in `deploy/README.md`; `README.md` lists nothing as missing that is on `main`.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
