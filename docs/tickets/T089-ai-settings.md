---
id: T089
title: "AI features: on or off, and by whom, chosen in the app"
type: feat
milestone: M6
epic: E10
depends_on: [T077]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §7.2", "SPEC §7.4", "SPEC §8.3", "SPEC §10.4", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [claude-api, zod4]
---

# T089: AI features: on or off, and by whom, chosen in the app

## Context

Three features use a language model: the weekly curator, the dossier refresh and the categories. Each is switched on in `config.json`, which takes an edit on the server and a restart, and only the curator can run on Claude Code in place of the Claude API. The maintainer wants to switch each on or off and choose its provider in the app (26 December 2026). T090 adds Jev as a third provider.

## Scope

**In**

- A page for the admin under _More_: for each feature, on or off, its provider, what it is for, what it cost this month, its limits, and when it last ran and how that ended.

| Feature | Claude API | Claude Code on the host |
|---|---|---|
| Curator | today | today |
| Dossier refresh | today | new |
| Categories | today | new |

- The choice is stored in the database and acts from the next run, with no restart. `config.json` gives the values of a new instance; a choice made in the app wins from then on.
- A provider that cannot run is shown and cannot be chosen, with what is missing: a key, or a host script that has not reported.
- Claude Code runs on the host as the curator does today (`curator/host/`): the host's script asks the app what is due, and does nothing for a feature that is off or set to another provider.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `deploy/README.md`.

**Out**

- Jev (T090), the embeddings (every vector must come from one model), and the ranking of titles, which is the engine's own arithmetic and calls no model.

## Notes

- **Keys stay in the environment.** The page says whether a key is set, and never shows or takes one.
- **Switching on can cost money.** The page says what the next run may cost at most, and asks once. The limits per run and per month hold for every provider that bills. Changing a provider starts no run and judges nothing again.
- Off means that nothing new is sent. What is stored goes on counting, as `deploy/README.md` says of the categories today.
- Categories on Claude Code: new titles only. The first run over a catalogue stays with an API.
- A feature is run by one provider at a time. A change while a run is under way acts on the next, or a run is paid for twice.
- The container has no Claude Code and no access to the host, and stays so: the host calls the app, never the other way round.

## After the deploy

Nothing here holds up the build or the merge.

1. The new host scripts are installed, if Claude Code is to be used.

## Acceptance criteria

- [ ] **AC1**: The admin decides, in the app.
  - _Verify (browser):_ each feature switched off, on and to its other provider at 390×844, and the next run follows with no restart. _Verify (api):_ a member who is not the admin is refused.
- [ ] **AC2**: Off means off.
  - _Verify (unit):_ for each feature and provider, no call is made while it is off, and the host's script is told that nothing is due.
- [ ] **AC3**: Nothing is paid by accident.
  - _Verify (unit):_ a switch starts no run, the limits hold for each provider, and a change during a run leads to no second one.
- [ ] **AC4**: Claude Code does the same work.
  - _Verify (cli):_ with a stand-in for `claude`, a dossier and a day's categories are taken in through the same checks as from the API, and a malformed reply writes nothing.
- [ ] **AC5**: An update changes nothing by itself.
  - _Verify (db):_ an instance with its present `config.json` has the same features, providers and limits after the migration.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
