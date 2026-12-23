---
id: T000
title: Short imperative title
type: feat
milestone: M0
epic: E1
depends_on: []
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §x.y"]
skills: []
---

# T000: Short imperative title

## Context

One or two sentences on why this ticket exists and where it sits in the plan. Link to the spec sections; don't copy them.

## Scope

**In**

- Concrete deliverables (files, routes, tables, jobs, functions).

**Out**

- Things a reader might expect here that belong to another ticket (name the ticket).

## Notes

Only what isn't already in SPEC, PLAN or CLAUDE.md: gotchas, decisions taken for this ticket, docs to read.

## Human steps

Only when `requires_human: true`. Numbered, exact, and grouped so the user is interrupted once.

## Acceptance criteria

- [ ] **AC1**: Observable outcome stated as a fact.
  - _Verify (db):_ `psql "$DATABASE_URL" -c "…"` returns …
- [ ] **AC2**: …
  - _Verify (api):_ `curl -i http://localhost:<port>/…` returns …
- [ ] **ACn**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).

<!--
Frontmatter, as the /orchestrate skill reads it:
- type: conventional-commit type; the branch is <type>/<id>-<slug>.
- serial: tags no two in-flight tickets may share. In use: params (src/engine/params.ts),
  schedule (src/schedule.ts), deploy-docs (deploy/README.md), host (a production deploy).
- migrations: true adds the implicit `migrations` tag.
- milestone, epic and spec are for readers; the skill ignores them.
-->
