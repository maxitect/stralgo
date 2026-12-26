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

- **Judge once, store it.** Claude Sonnet 5.6, the maintainer's choice (26 December 2026), reads each title once, for all concepts and universes, with T074's definitions. Stored: the title, the category, the reason, the model, the version of the definitions, and that the title was judged. Pages and `rebuild` read what is stored and never call the API.
- **New titles** are judged by a daily job, before the rebuild. A title is judged again when its overview, its genres or a definition changes.
- **Order of authority:** a person's correction, then the stored judgement, then today's rules for a title not judged yet.
- **"This does not belong here"** on the titles of a Tastes card, and a way to put a title into a category from the search. A correction is a fact for the household and not a taste, survives each new judgement, and can be undone.
- **Checked over time:** each run records titles that joined and left per category and warns when one changes by more than a fifth. Named cases and corrections are a test that lists every failure by name, never an average alone.
- **Off by default** (`config.json`), since it is paid, with a limit per run and per month.
- **The list:** merge _Life stories_ with _Based on a true story_, _School_ with _Coming of age_, and _Magic_ into _Fantasy_; split _Survival and disaster_; drop _Slapstick_ and _Black and white_; keep _News_. Studios and channels are asked about from a short list of ones that people know, in place of every regional channel.
- **Any household can run it.** It goes through the Claude API with the instance's own key, from a job that can run again at any time: a first run over the catalogue in batches, then the new titles each day. Without a key or with the feature off, the rules sort as they do today.
- `docs/SPEC.md`: the sections above.

**Out**

- New categories beyond the maintainer's choice, learning from ratings, and the weights of T058.

## Notes

- **Money.** The maintainer approved Sonnet for the titles that can reach a row, about $40 as T074 measured it (26 December 2026). Everything paid for this ticket, the check on the sealed labels and that run included, stops at $90 (raised by the maintainer the same day); more needs a new approval, and so does the rest of the catalogue (about $32). Build and test with stand-ins, and make no paid call before the review has cleared the code. Nothing is judged and paid for twice.
- The changed categories need new definitions, which T074 did not test: try them on the audit's building titles before the sealed labels are opened.
- The Sunday curator run, the daily chain and a failed or refused request: none may leave the rows worse than before. A title without a judgement keeps the rules.
- An answer to a category that is merged, split or dropped is not applied to something else without the viewer being told.
- The audit also found that dozens of regional channels carry almost the same series and get near identical cards. A short list chosen by hand is its advice for studios and channels.

## Human steps

1. After the deploy, switch it on in `config.json` and start the first run.
2. Look over 50 of the labels, the disputed ones first.

Each member may correct a category, by the maintainer's decision of 26 December 2026, and the admin can undo any correction. The changes to the list are the orchestrator's recommendation, and stand unless the maintainer says otherwise before the paid run.

The 50 labels are looked over on a private page made for the purpose, outside the app: one title and one category at a time, without the model's answer.

## Acceptance criteria

- [ ] **AC1**: Titles are where a person expects them.
  - _Verify (db):_ on the audit's sealed labels, read once: at least 90% of members belong and at least 85% of the right titles are found, for genres and themes apart, and no category with 20 labels or more is under 80%. Disputed labels are judged again without knowing which side is which, the maintainer's own 50 among them, and both figures are given: T074 found that many disputed labels are themselves wrong. Every miss is listed by name.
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
