---
id: T056
title: "README: a screenshot of the rows and TMDB's logo"
type: docs
milestone: M5
epic: E9
depends_on: [T042]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §10.9"]
skills: []
---

# T056: README: a screenshot of the rows and TMDB's logo

## Context

Two parts of T051 need neither the maintainer nor four weeks of use. The README has a placeholder where the screenshot goes, and TMDB asks for its logo beside the notice.

## Scope

**In**

- `docs/images/rows.png`: the rows with the synthetic fixtures, in place of the README's placeholder.
- One of TMDB's approved logos, unmodified, beside the notice in the README, and less prominent than the project's own name.
- The README's quick start, followed as written to make the screenshot, in a fresh clone with its own compose project and ports. Any step that fails is corrected.
- The "What works today" row on the last steps, and the scope of T051, brought up to date.

**Out**

- The history scan, the clean-machine test and the cold read: they stay in T051.
- Logos of any other service, and the admin pages.

## Notes

- Prefer Stremio's web client as a guest with the local addon installed. Never sign in, and never use the real account. If the web client cannot load a local addon, use the admin Rows page and say so in the caption.
- The image shows synthetic titles and the viewers Alex and Sam only: no real poster, account, token or hostname. The token of `.env.example` is public.
- Read TMDB's current logo and attribution rules before choosing the file.

## Acceptance criteria

- [ ] **AC1**: The README shows the rows.
  - _Verify (code):_ the image is in the repository, the README links it with a text alternative, and the placeholder is gone. Looking at the image shows several rows with synthetic titles and nothing private.
- [ ] **AC2**: TMDB's logo is used as its rules ask.
  - _Verify (code):_ the file equals the one TMDB publishes, and the report quotes the rules it was checked against.
- [ ] **AC3**: The quick start works as written.
  - _Verify (cli):_ its commands, run in a fresh clone, end with the two `curl` calls answering `200`.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
