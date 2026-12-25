---
id: T058
title: "Tastes in the score: love, less and the odd surprise"
type: feat
milestone: M5
epic: E6
depends_on: [T057, T060]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.3", "SPEC §6.3", "SPEC §6.4", "SPEC §6.9", "SPEC §9.2"]
skills: []
---

# T058: Tastes in the score: love, less and the odd surprise

## Context

T057 stores what each viewer says about people and concepts, and only `never` and a loved person act on the rows. This ticket lets a loved concept lift titles, and `less` for a person or a concept hold them back. The maintainer adds (25 December 2026) that `less` should leave room for an exception: a viewer who avoids horror can still love one horror series, and the rows may now and then say so. `never` stays a promise.

## Scope

**In**

- A `less` person counts against a title in the `people` component, by their role weight, and the component may fall below 0.
- A component for concepts in the viewer score, from −1 to 1, with a weight of its own. A title that matches several concepts does not outweigh taste: say how matches combine.
- **Surprise.** A title held back by `less` may still take a place when it fits that viewer exceptionally well: very close to titles they liked or loved, best of all to one that has the same concept, and well rated. At most one in a viewer's rows and one in the shared rows at a time, not every week, and never one that a `never` removes. The thresholds are parameters.
- The reason says it openly, such as "Not your usual, but close to _{title}_".
- The page's wording: `less` reads as "rarely, surprise me", and `never` as a firm no.
- Both weights are parameters, chosen on the backtest and on how many titles of the first 20 in each row an answer moves.
- The reason (`SPEC §6.9`) names a loved concept when it is what puts the title in the row.
- The breakdown on the Rows page shows the new part. `docs/SPEC.md`: the sections above.

**Out**

- Concepts learned from the ratings: the taste match already carries them. `never`, which T057 settles.

## Notes

- Answers are a stated wish. The backtest guards against harm: no weight merges that lowers recall@100 for a viewer with answers a viewer could plausibly give.
- T060 sets the other weights first, and its comparison is the one to use here.
- If the breakdown needs a column, say so in the report and hand the ticket back: it is planned without a migration.

## Acceptance criteria

- [ ] **AC1**: Love lifts and less lowers, for that viewer only.
  - _Verify (unit):_ otherwise equal titles order as love, no answer, less; the other viewer's scores do not change; the components stay in their ranges for generated input.
- [ ] **AC2**: The effect can be seen and does not take over.
  - _Verify (db):_ on a copy of the real pool, one answer at a time over a sample of concepts and people: how many of a row's first 20 titles match before and after. No single `love` fills a row.
- [ ] **AC3**: The weights rest on evidence.
  - _Verify (backtest):_ the figures per `viewer-<n>` with no answers equal those before, and with sampled answers recall@100 is no lower. `params.ts` and the spec agree.
- [ ] **AC4**: The reason names the concept when that is why.
  - _Verify (unit):_ one test where it does, and one where taste explains the title and the usual reason stands.
- [ ] **AC5**: A surprise is rare, fits and says what it is.
  - _Verify (unit):_ with a concept on `less`, only a title over the thresholds gets through, never two at once in the same rows, and its reason names the title it is close to. With the same concept on `never`, none does. In a shared row it needs the other viewers' scores as any title does.
  - _Verify (db):_ over a simulated 45 days on a copy of the real pool, the number of surprises per viewer and how they rank by taste, as counts.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
