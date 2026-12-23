---
id: T002
title: GitHub Actions CI pipeline
type: ci
milestone: M0
epic: E1
depends_on: [T001]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §10.1"]
skills: []
---

# T002: GitHub Actions CI pipeline

## Context

`PLAN §5.3` makes the four gates part of every ticket's definition of done. CI runs them on each PR so a merge never depends on an implementer's word.

## Scope

**In**

- `.github/workflows/ci.yml`: on pull requests and pushes to `main`, run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`.
- A Postgres service container using the `pgvector/pgvector:pg19` image, with `pnpm db:migrate` run before the tests.
- `runs-on: ubuntu-latest`.
- pnpm store caching.

**Out**

- Self-hosted runners.
- Docker image builds and deploys (T013). The backtest: it needs real data and never runs in CI.

## Notes

- CI has no secrets. A test that needs `STREMIO_AUTH_KEY`, `TMDB_API_KEY` or an embedding key is a bug in the test (`INSTRUCTIONS §3`).
- CI has no `config.json`, because the file is git-ignored. A test that needs one on disk is a bug in the test; tests build configuration objects through the schema (T001).

## Acceptance criteria

- [ ] **AC1**: A PR runs all five steps and passes.
  - _Verify (cli):_ `gh pr checks <n>` on this ticket's PR shows the CI job green; `gh run view --log` shows each of the five commands.
- [ ] **AC2**: A failing test fails CI.
  - _Verify (cli):_ push a commit with a deliberately failing test to a scratch branch; the run fails at `pnpm test`. Delete the branch.
- [ ] **AC3**: The workflow uses no secrets and a hosted runner.
  - _Verify (code):_ `grep -n "secrets\." .github/workflows/ci.yml` returns nothing; `grep -n "runs-on" .github/workflows/ci.yml` shows only `ubuntu-latest`.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
