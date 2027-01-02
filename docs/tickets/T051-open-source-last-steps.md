---
id: T051
title: "Open-source readiness, last steps"
type: docs
milestone: M5
epic: E9
depends_on: [T041, T042]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §10.9", "SPEC §11"]
skills: []
---

# T051: Open-source readiness, last steps

## Context

T042 landed the READMEs, the attributions and the scan script, and T056 the screenshot and TMDB's logo. The licence (D88, AGPL-3.0-only) is in place. What is left needs the maintainer, or has to wait until every feature is built.

## Scope

**In**

- The scan of the history and of the pull requests with the maintainer's own terms: `./scripts/scan-private-terms.sh`, the same with `--prs`, and once inside a mirror clone.
- The maintainer's reading of the README.
- The README's "What works today": the last-steps row goes once these are done.
- The clean-machine test of T042's AC1 on a machine that has never held the project.

**Out**

- Rewriting history: the maintainer decides what to do about anything the scan finds.

## Human steps

1. Write `.private/scan-terms.txt`: full names, the hostname, the server's names and addresses, and a dozen titles from the watch history. Use full names, since a short one can match a code word.
2. Read the README as a stranger would and say what is unclear.
3. Decide what to do about anything the scan finds.

## Acceptance criteria

- [x] **AC1**: The licence is in place and matches D88.
  - _Verify (code):_ `LICENSE` exists; `package.json` and `SPEC §11` agree with it.
- [ ] **AC2**: The history and the pull requests hold none of the maintainer's terms.
  - _Verify (cli):_ the three scans report zero matches, or each match is listed with the maintainer's decision.
- [ ] **AC3**: A clean machine reaches a working row from the documentation alone.
  - _Verify (cli):_ as in T042's AC1.
- [ ] **AC4**: The maintainer has read the README cold.
  - _Verify (human):_ the comments are quoted, and each is resolved or listed as a follow-up.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
