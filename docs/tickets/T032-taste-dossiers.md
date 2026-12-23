---
id: T032
title: "Taste dossiers: schema, first drafts, Dossier page"
type: feat
milestone: M4
epic: E7
depends_on: [T022]
serial: [host]
migrations: true
own_db: false
requires_human: true
spec: ["SPEC §7.4", "SPEC §8.3", "SPEC §10.3", "SPEC §10.8", "SPEC §5.3"]
skills: []
---

# T032: Taste dossiers: schema, first drafts, Dossier page

## Context

The curator reads a prose dossier for each configured viewer and, in a household of two or more, one for their shared taste (`SPEC §7.4`). This ticket stores them as versions, drafts version 1 of each from the labelled history, and gives the household a page to correct the drafts before any curator run reads them.

## Scope

**In**

- Migration: `taste_dossiers`, one row per version. Columns: subject (a reference to a viewer, or empty for the shared dossier), version number, body text, a one-line note, source (`draft`, `manual`, `curator`), created time. Unique on subject and version.
- Subjects come from configuration (`SPEC §10.8`): one per active viewer, plus the shared subject only when two or more viewers are configured. No slug is hard-coded.
- `dossier-draft` job, run once per environment. For each subject with no version it writes version 1 from the profiles (T022): the heaviest exemplars and anti-exemplars, the genres, keywords, people and countries that recur in each taste cluster, and the early drops. The shared draft uses only titles whose audience is every viewer.
- A pure text builder for the draft, in `src/jobs/`, with the job as its loader.
- Dossier page at `/{token}/admin/dossier` in the admin shell (T020): the current version per subject, then the revision history with source, date and note. An edit form posts a new version with source `manual`.
- A length cap on the body, as a named parameter listed in `SPEC §7.4`.
- `SPEC §7.4` updated with the three sources, the draft job, and the rule that the shared dossier exists only with two or more viewers.

**Out**

- Revisions written by the curator, and the link from a version to its curator run (T034). The brief that reads the dossiers (T033).

## Notes

- Dossier text is personal data. It lives in the database only. Tests use synthetic fixtures (Alex and Sam), and the report gives counts and lengths, never the text.
- The builder sits outside `src/engine/`: the engine never reads a dossier (`SPEC §7.4`).
- The draft is template prose assembled from facts, so it reads flat. The household's correction gives it the things history cannot show.
- The page escapes the body on output. Later versions come from an agent that has read the web (T034).
- The table is append-only (`CLAUDE.md`): an edit inserts a row, and no code path updates or deletes one.
- A viewer added to configuration later has no dossier. Running `dossier-draft` again drafts the missing subjects and leaves the others alone.
- The human steps need the page on the maintainer's production instance. The orchestrator deploys with `deploy/update.sh` and runs `job dossier-draft` on the production host after approval.

## Human steps

1. Approve the deploy and the one-off `dossier-draft` run on the production host.
2. Open the Dossier page and read every draft.
3. Correct each one and save: strike what is wrong, and add what the history cannot know (moods, what the household only watches together, hard noes). If a draft needs no change, say so.
4. Tell the orchestrator when every subject is done.

## Acceptance criteria

- [ ] **AC1**: Versions are append-only.
  - _Verify (db):_ after `pnpm job dossier-draft` and two edits to one subject through the page, a query listing subject, version and source from `taste_dossiers` shows versions 1 to 3 for that subject, and the body of version 1 is unchanged. _Verify (code):_ `grep -rn "update(tasteDossiers\|delete(tasteDossiers" src/` returns nothing.
- [ ] **AC2**: The draft job is idempotent, and its subjects follow configuration.
  - _Verify (cli):_ with the example configuration (Alex and Sam), run `pnpm job dossier-draft` twice on a seeded database; `select count(*) from taste_dossiers` reads 0 before, 3 between and 3 after. With the single-viewer configuration on a fresh database the counts are 0, 1 and 1, and no shared row exists.
- [ ] **AC3**: A draft reflects its viewer's profile.
  - _Verify (unit):_ `src/jobs/dossier-draft.test.ts`: the fixture viewer's draft names the heaviest exemplar and one early drop, the shared draft names only titles whose audience is every viewer, a three-viewer fixture yields four subjects, and every draft is within the length cap.
- [ ] **AC4**: The page shows, saves and escapes.
  - _Verify (api):_ `curl -i http://localhost:5032/<token>/admin/dossier` returns `200` with one section per subject and its history: three with the example configuration, one with a single viewer. A `POST` with a body containing `<script>` adds a version, and the next `GET` shows it escaped. A wrong token returns `404`.
- [ ] **AC5**: The drafts on the production instance have been corrected.
  - _Verify (host):_ `select subject, max(version), bool_or(source = 'manual') from taste_dossiers group by 1` returns one row per configured subject; the report gives the row count and the number of subjects with a `manual` version, with no slug and no text. _Verify (human):_ for any subject with no `manual` version, the user states that the draft needs no change.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
