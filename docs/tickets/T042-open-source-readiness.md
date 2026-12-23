---
id: T042
title: "Open-source readiness: README, licence, attributions, history scan"
type: docs
milestone: M5
epic: E9
depends_on: [T040, T041]
serial: [deploy-docs]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §2.1", "SPEC §10.5", "SPEC §10.6", "SPEC §10.8", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T042: Open-source readiness: README, licence, attributions, history scan

## Context

The repository has been generic by rule since the first commit (`PLAN §2`, principle 9). This ticket proves it, writes what a stranger needs to run their own instance, and leaves the repository ready to be made public.

## Scope

**In**

- `README.md`: what the project does, a screenshot of the rows with synthetic titles, requirements (Docker, a Stremio account, a TMDB key, an embedding key, an HTTPS hostname), a quick start, how the engine works in one screen with links into `docs/SPEC.md`, what it sends to which upstream service, and the limits: one household per instance, no hosted version, an unofficial Stremio API.
- `LICENSE`, per decision D14, and the licence field in `package.json`.
- Attribution and terms per `SPEC §10.9`: the TMDB notice in the README and the admin footer; the IMDb dataset terms and the statement that no dataset is redistributed; the non-affiliation notes for Stremio and TMDB.
- `deploy/README.md` completed as a stand-alone guide: configuration, environment, first run, installing the addon, labelling, enabling the curator, updating, backups and restore.
- A clean-machine test: a fresh clone on a machine or VM that has never seen the project, following only the two READMEs with the synthetic fixtures, to a working manifest and a non-empty row.
- A scan of the whole git history, not only the working tree, for: secrets (a secret scanner), the production token pattern, the maintainer's and household's real names, the production hostname and addresses, real titles from the watch history in reports, and any file that belongs in `.private/`.
- `SPEC §11` D14 filled in.

**Out**

- Making the repository public. That is the maintainer's action after this ticket.
- A contribution guide, issue templates or a release process; they wait for a first outside user.
- Rewriting history. If the scan finds something, stop and report: the fix is the maintainer's decision.

## Notes

- The words to scan for are private themselves. They live in `.private/scan-terms.txt`, one per line; the scan script reads that file and prints file and line, never the matched term's list.
- Ticket reports live outside the repository (INSTRUCTIONS §4), so they are not in the history. Pull request titles, descriptions and comments are public and are not covered by a history scan: check them with `gh pr list --state all` and the same term list.
- The clean-machine test uses fixtures, so it needs no Stremio key. Say in the README which steps need real keys.

## Human steps

1. Choose the licence (D14).
2. Write `.private/scan-terms.txt`: real names, the hostname, the server's names and addresses, and a dozen titles from the watch history.
3. Read the README as a stranger would and say what is unclear.
4. Decide what to do about anything the history scan finds.

## Acceptance criteria

- [ ] **AC1**: A fresh clone reaches a working row from the documentation alone.
  - _Verify (cli):_ on a clean machine: clone, copy `config.example.json` and `.env.example`, `docker compose up -d`, load fixtures and run `rebuild` as the README says; `curl` of the manifest and of one catalog returns `200` with metas. The report lists every command typed, and none is absent from the READMEs.
- [ ] **AC2**: The history holds no secret.
  - _Verify (cli):_ the secret scanner over the full history exits clean; `git log -p | grep -c -E "[0-9a-f]{64}"` prints `0`.
- [ ] **AC3**: The history holds no personal or server detail.
  - _Verify (cli):_ `scripts/scan-private-terms.sh` over the full history reports zero matches.
- [ ] **AC4**: Nothing private is tracked.
  - _Verify (code):_ `git ls-files | grep -E "^(\.private/|\.env$|config\.json$|deploy/local/)"` returns nothing.
- [ ] **AC5**: Licence and attributions are in place.
  - _Verify (code):_ `LICENSE` exists and matches D14; the README and the admin footer carry the TMDB notice; the README states the IMDb terms.
- [ ] **AC6**: The maintainer has read the README cold.
  - _Verify (human):_ the user's comments are quoted and each is resolved or listed as a follow-up.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
