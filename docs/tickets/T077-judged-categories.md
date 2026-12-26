---
id: T077
title: "Every title judged once: categories that hold, now and for new titles"
type: feat
milestone: M5
epic: E9
depends_on: [T074]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §4.1", "SPEC §6.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §11"]
skills: [claude-api, zod4, pg-trigger]
---

# T077: Every title judged once: categories that hold, now and for new titles

## Context

See T074. The maintainer chose this design on 26 December 2026, in place of better rules over tags.

## Scope

**In**

- **Judge once, store it.** The model that T074 recommends reads each title once, for all concepts and universes, with T074's definitions. Stored: the title, the category, the reason, the model, the version of the definitions, and that the title was judged. Pages and `rebuild` read what is stored and never call the API.
- **New titles** are judged by a daily job, before the rebuild. A title is judged again when its overview, its genres or a definition changes.
- **Order of authority:** a person's correction, then the stored judgement, then today's rules for a title not judged yet.
- **"This does not belong here"** on the titles of a Tastes card, and a way to put a title into a category from the search. A correction is a fact for the household and not a taste, survives each new judgement, and can be undone.
- **Checked over time:** each run records titles that joined and left per category and warns when one changes by more than a fifth. Named cases and corrections are a test that lists every failure by name, never an average alone.
- **Off by default** (`config.json`), since it is paid, with a limit per run and per month.
- The changes to the list that the maintainer picks under Human steps.
- `docs/SPEC.md`: the sections above.

**Out**

- New categories beyond the maintainer's choice, learning from ratings, and the weights of T058.

## Notes

- **Money.** The run over the whole catalogue is not approved yet. Build and test with stand-ins, state the cost from T074's real figures, and hand back for the approval. Judge the titles that can reach a row first: a little over half of the catalogue.
- The Sunday curator run, the daily chain and a failed or refused request: none may leave the rows worse than before. A title without a judgement keeps the rules.
- An answer to a category that is merged, split or dropped is not applied to something else without the viewer being told.
- The audit also found that dozens of regional channels carry almost the same series and get near identical cards. A short list chosen by hand is its advice for studios and channels.

## Human steps

1. Approve the cost of the full run.
2. Choose the changes to the list. The audit's advice: merge _Life stories_ with _Based on a true story_, _School_ with _Coming of age_, and _Magic_ into _Fantasy_; split _Survival and disaster_; drop _Slapstick_ and _Black and white_; decide on _News_; a short list for studios and channels.
3. Say who may correct a category: each member, or the admin alone.
4. Look over 50 of the labels.

## Acceptance criteria

- [ ] **AC1**: Titles are where a person expects them.
  - _Verify (db):_ on the audit's sealed labels, read once: at least 90% of members belong and at least 85% of the right titles are found, for genres and themes apart, and no category with 20 labels or more is under 80%. Every miss is listed by name.
- [ ] **AC2**: The named cases pass.
  - _Verify (unit):_ _Sherlock_ under whodunnits and not under doctors; _Snatch_ under crime and gangsters and not under sport. One failure fails the test.
- [ ] **AC3**: New titles are sorted without help.
  - _Verify (db):_ a title added today has its categories before the next rebuild, with a stand-in for the API, also after an outage the day before.
- [ ] **AC4**: A person's word wins.
  - _Verify (browser):_ a wrong title taken out on a phone leaves the card at once, stays out after a new judgement, and can be put back.
- [ ] **AC5**: Nothing is paid by accident.
  - _Verify (unit):_ off by default, the limits hold, and a second run over judged titles makes no call.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
