---
id: T142
title: "Several households on one instance: what is shared, who sees what, and the plan"
type: docs
milestone: M7
epic: E11
depends_on: []
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §2.2", "SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.8", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T142: Several households on one instance: what is shared, who sees what, and the plan

## Context

The maintainer decided on 31 December 2026 to add a second household to the same instance: its own people, Stremio account, answers and rows. It is also a trial of what several households would take, before anything is opened to others.

The whole application is built for one: SPEC §2.2 names multi-tenancy as a non-goal, the README says that none is planned, and about 49 files of `src/` read the active viewers, the settings or the latest run as if there were one set of each. That it is done is settled; this ticket works out how, and writes it down. T143 to T145 build it, and are corrected by this ticket where its answer differs from what they assume.

**Not chosen**: a second copy of the compose project, with its own database, configuration and address. It needs no code and separates the two completely, but doubles the memory, the catalogue, the embeddings and the updates, and teaches nothing about serving several. Record it in SPEC §11 with that reason.

## Scope

**In**

- `docs/research/households.md`: the audit, and the reasons for the model.
- The model, in `docs/SPEC.md` (§2.1, §2.2, §4.5, §8.1, §8.3, §10.3 to §10.5, §10.8, §11), `docs/PLAN.md` (M7, E11) and the rule "one instance serves one household" in `CLAUDE.md` and the README.
- T143 to T145, corrected.

**Out**

- Any code or migration.
- Open registration, payment, a public service.
- Learning from one household's answers for another: see 5.

## What to decide

1. **The audit.** Every table and every module: _shared_ (public facts), _a household's_, _a viewer's_ (a household's through the viewer) or _the instance's_. A start:
   - Shared: titles, people, ratings, embeddings, Wikidata's and Wikipedia's names, the models' category judgements.
   - A household's: the Stremio connection and what is written back, the library and its snapshots, audiences, runs and rows, impressions, the curator's runs, the shared dossier, corrections of categories, settings and row names, TVs, choices of AI features, the learners' tests.
   - The instance's: job runs of the shared catalogue, backups, the keys in the environment.
   - Not plain: `title_sources` and which titles were added tell what a household watches; the learners' record; `description_searches`.
2. **How it is kept apart.** A `household_id` on every table of a household, with composite foreign keys so that a row cannot point into another household's, or row-level security in PostgreSQL besides. Say which, and how a forgotten `where` is caught: this is the fault that matters most.
3. **Who is who.** Today one admin has everything. The proposal: each household has its own admin, and one **operator** runs the instance. The operator sees whether jobs work and what they cost, and no title, answer, dossier or name of a viewer of another household in the app. Whoever has the server can read the database all the same, and an invited household is told so in plain words before it connects anything.
4. **Money.** The embeddings, the curator, the dossiers and the categories are paid with the instance's keys. A limit for each household, who sets it, and what happens when it is reached.
5. **Learning across households.** The proposal is none for now: no answer, watch or weight of one household reaches another's rows, model or curator's brief, and the tuning uses the maintainer's own. What it would take later: consent that can be taken back, for each person, and a rule for what may leave a household. With two households there is little to learn from in any case; say what number would make it worth it.
6. **What stops a public service.** IMDb's datasets are for personal, non-commercial use, and TMDB allows no commercial use without an agreement (§10.9). Stremio's API is not an official one, and keys of other people's accounts would be held. Other people's histories bring duties under data protection law. List what would have to be replaced or agreed, such as another source of ratings, and whether a free instance for a few households is already near a limit. Quote the terms, with links; where they are unclear, say so.
7. **Self-hosted stays the first case.** One household needs no new step, sees no word about households, and upgrades with no action.

## Human steps

1. The maintainer reads the seven answers, and says yes or changes them. Nothing of T143 to T145 starts before.

## Acceptance criteria

- [ ] **AC1**: Every table and module has its place.
  - _Verify (cli):_ a list made from the schema and the audit's list hold the same tables, none missing.
- [ ] **AC2**: What a second household adds is known.
  - _Verify (code):_ memory, disk, time of the jobs and cost a month, measured or marked as estimates.
- [ ] **AC3**: Each of the seven questions has one answer and its reason.
  - _Verify (human):_ the maintainer's word on each. Handed back.
- [ ] **AC4**: The documents agree with each other.
  - _Verify (code):_ no sentence of SPEC, PLAN, README or `CLAUDE.md` still says that an instance serves one household only; T143 to T145 match the model.
