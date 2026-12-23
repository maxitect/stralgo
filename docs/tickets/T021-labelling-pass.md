---
id: T021
title: "Labelling pass: guesses, Label page, the user labels the library"
type: feat
milestone: M2
epic: E5
depends_on: [T017, T019, T020, T044]
serial: [host]
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §4.5", "SPEC §8.1", "SPEC §8.2", "SPEC §8.3", "SPEC §10.5", "SPEC §10.6", "SPEC §10.8"]
skills: ["zod4"]
---

# T021: Labelling pass: guesses, Label page, the user labels the library

## Context

Each viewer's profile is only as good as the audience labels under it (`PLAN §7`, second risk). This is the one-off bootstrap of `SPEC §4.5`: the system proposes an audience for each library title and the household corrects it on a phone. It sits on the critical path, so it starts as soon as vectors exist. A single-viewer household skips it entirely.

## Scope

**In**

- `guessAudience` in `src/engine/attribution.ts`: pure. With no manual labels the guess is every viewer; otherwise it is the most common manual audience among the title's nearest labelled neighbours by cosine similarity. A tie goes to the larger audience, then to configuration order. The neighbour count is a named parameter in `src/engine/params.ts`.
- The Label page at `GET /{token}/admin/label`: every library title with no manual audience (removed items included, non-`tt` ids excluded), each with its Metahub poster, name, year, type, engagement kind from T019 and last-watched date. The controls are rendered from the configured viewers: one button per viewer, labelled with the viewer's display name, and an "Everyone" button. With three or more viewers, a checkbox per viewer and a Save button cover the other combinations. The guess is highlighted. A counter shows how many remain.
- `POST /{token}/admin/label`: body parsed with a Zod schema (IMDb id, a non-empty list of viewer slugs, each an active configured viewer, and the "Seen before" flag). One tap writes a manual audience and returns to the same place in the list. Guesses for the remaining titles are recomputed on the next page load and never stored over a manual audience.
- **Seen before.** Each entry has a "Seen before" checkbox, for a title someone had already watched outside Stremio, such as an old favourite being rewatched. Submitting the entry with it ticked also writes one `external_watches` row per viewer in the chosen audience (`SPEC §8.3`); the same transaction replaces the title's earlier rows, so submitting with it unticked removes them.
- A view of already-labelled titles on the same page, showing the audience, the engagement kind and the "Seen before" mark, so a mistaken tap can be changed.
- With one viewer configured, the page and its `POST` route return 404 and the navigation has no Label link: there is nothing to label (`SPEC §4.5`).
- `pnpm labels:export` and `pnpm labels:import` (`SPEC §4.5`): a CSV of IMDb id, viewer slug and the "Seen before" flag, one line per title per viewer, for manual audiences. Exports are written under `.private/labels/` only. An import rejects a slug that is not in the configuration. T023 and T024 load production labels into a local database with these.

**Out**

- The attribution rules, confidence and the ongoing queue (T023). Profiles (T022). The `title_audiences`, `title_audience_viewers` and `external_watches` tables and the admin layout (T020, T044). The effect of "Seen before" on a profile (T022). Marking a title that is not in the library, and any mark in a single-viewer household (T037).

## Notes

- `SPEC §4.5` says the system pre-fills a guess and does not say how. The neighbour vote above is this ticket's answer; record it, with its parameter, in `SPEC §4.5`.
- No template, route or test names a viewer in code. Button labels come from `src/config.ts`; fixtures use Alex and Sam.
- Order the list so the titles with the strongest engagement come first: they teach the guesser most.
- The labels are entered on production, so this ticket ends with a deploy. The orchestrator asks for approval, runs `deploy/update.sh` on the production host (`SPEC §10.6`), and gives the user the page address outside the report.
- Reports are public. They give counts per audience size and per `viewer-1`, `viewer-2`, never which title belongs to whom, never a real name and never the page address.

## Human steps

1. Approve the deploy when the orchestrator asks.
2. Open the Label page address the orchestrator gives you, on your phone. Do it with the rest of the household if you can.
3. For each title, tap who it belongs to: a viewer's name if only that person watched it or wanted it, **Everyone** if you watched it together. Use Everyone only for titles you really shared; the engine learns to tell the viewers apart from the titles one of them watched alone.
4. If you had already seen a title before watching it on Stremio, tick **Seen before** first. It matters most for a favourite you only partly rewatched: without it, the engine reads the unfinished rewatch as losing interest.
5. For a title someone added and never played, tap whoever added it.
6. Carry on until the counter reads 0. Every tap is saved at once, so you can stop and come back.
7. If you mis-tap, open the labelled list on the same page and tap the right answer.
8. Tell the orchestrator when you have finished.

## Acceptance criteria

- [ ] **AC1**: The page lists every unlabelled library title with a guess.
  - _Verify (api):_ `curl -s http://localhost:5021/<token>/admin/label` on the seeded fixtures contains one entry per library title with no manual audience, and the counter equals `select count(*)` of those titles. _Verify (db):_ the two numbers match.
- [ ] **AC2**: The controls follow the configuration.
  - _Verify (api):_ with Alex and Sam configured, each entry has the buttons Alex, Sam and Everyone. With a third viewer added to the test configuration, each entry gains that viewer's button and the checkbox form. With Alex alone, `GET` and `POST` on `/admin/label` return `404`. _Verify (code):_ `grep -rni -E "alex|sam\b" src --include=*.ts --include=*.tsx --exclude=*.test.*` returns nothing.
- [ ] **AC3**: One tap stores a manual audience; a bad request stores nothing.
  - _Verify (api):_ a `POST` with a fixture IMDb id and `sam` returns a redirect, and `title_audiences` shows one row for that title, with source `manual`, and `title_audience_viewers` one row, for Sam. A `POST` with `alex` and `sam` stores two `title_audience_viewers` rows. A `POST` with slug `nobody` or with an empty list returns `400`, and a `POST` under a wrong token returns `404`; none of the three changes either table. A `POST` for both viewers with "Seen before" ticked also gives two `external_watches` rows; repeating it with the box unticked leaves none.
- [ ] **AC4**: Guesses follow the labels already given.
  - _Verify (unit):_ `src/engine/attribution.test.ts`, on synthetic vectors in two groups with two viewers: with no labels every guess is the full set of viewers; after labelling three titles in each group, an unlabelled title takes its group's audience; the function is deterministic.
- [ ] **AC5**: Labels round-trip between databases.
  - _Verify (cli):_ `pnpm labels:export` then `pnpm labels:import` into an empty database reproduces the same manual rows and `external_watches` rows (equal counts per viewer). An import file holding an unknown slug exits non-zero and writes nothing. _Verify (code):_ `git status --short` shows nothing under `.private/`.
- [ ] **AC6**: Every library title has an audience in production.
  - _Verify (host):_ a count on the production database of library titles with a `tt` id and no manual `title_audiences` row returns 0. _Verify (human):_ the user confirms the counter read 0 and reports no title they could not label.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
